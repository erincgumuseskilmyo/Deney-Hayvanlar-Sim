import * as THREE from 'three';
import { ModelFactory } from './ModelFactory.js';
import { getRoomType } from '../data/rooms.js';
import { getSpecies } from '../data/species.js';
import { roomDimensions } from '../entities/Room.js';
import { roomDoorSpecs } from '../systems/CorridorSystem.js';
import { BOARD_MEMBERS } from '../data/ethicsBoard.js';
import { MEETING_SEATS } from './RoomEquipment.js';
import { FacilityActors } from './FacilityActors.js';
import {
  oppositeSide, rackCountForDoor, rackPlacementsForDoor, slotPlacementOnRack,
  usesRacks, cageSlot, SLOT_W, SLOT_D, SLOT_H, RACK_ANIMAL_SCALE, RACK_ANIMALS_PER_CAGE
} from './rackLayout.js';

/** Rafın zeminden yükselişi (oda zemin üst yüzeyi = 0.12) */
const RACK_BASE_Y = 0.12;

/**
 * Oyun durumunu (GameState) 3B sahneye yansıtır.
 * Fark tabanlı senkronizasyon: yalnızca değişen nesneler eklenir/çıkarılır.
 */
export class WorldRenderer {
  constructor(scene, state, bus, quality = null) {
    this.sceneMgr = scene;
    this.state = state;
    this.bus = bus;
    this.quality = quality ?? scene.quality ?? null;
    this.factory = new ModelFactory(this.quality);
    this.actors = new FacilityActors(scene, state, this.factory, this.quality);

    this.roomMeshes = new Map();   // roomId -> Object3D
    this.corridorMeshes = new Map(); // "x,z" -> Object3D
    this.rackMeshes = new Map();   // roomId -> Object3D[]
    this.rackModes = new Map();    // roomId -> 'open:<wall>'
    this.doorSides = new Map();    // roomId -> 'north'|'south'|'east'|'west'
    this.cageMeshes = new Map();   // cageId -> Object3D
    this.animalMeshes = new Map(); // animalId -> Object3D
    this.meetingMemberMeshes = new Map(); // roomId -> Group
    this._meetingOpen = false;
    this.selectionMesh = null;
    this.ghost = null;
    this.time = 0;
    this._indicatorTimer = 0;
    this._indicatorsDirty = true;
    this._signsDirty = true;
    this._lastSignAzimuth = NaN;
    this._mixerAcc = 0;

    bus.on('facility:changed', () => { this._indicatorsDirty = true; this.sync(); });
    bus.on('room:built', () => { this._indicatorsDirty = true; this.sync(); });
    bus.on('room:rotated', () => { this._indicatorsDirty = true; this.actors.onLayoutChanged(); this.sync(); });
    bus.on('staff:changed', () => this.actors.sync());
    bus.on('certification:opened', () => this.actors.sync());
    bus.on('certification:finished', () => this.actors.sync());
    bus.on('research:completed', () => this.actors.sync());
    bus.on('time:day', () => { this.syncMeetingMembers(); this.actors.sync(); this._indicatorsDirty = true; });
    bus.on('ethics:hadyekEstablished', () => { this.syncMeetingMembers(); this._indicatorsDirty = true; });
    bus.on('ethics:meetingStarted', () => { this._meetingOpen = true; this.syncMeetingMembers(); this._indicatorsDirty = true; });
    bus.on('ethics:meetingClosed', () => { this._meetingOpen = false; this.syncMeetingMembers(); this._indicatorsDirty = true; });

    if (this.quality) {
      this.quality.onChange((preset, prev) => {
        if (prev && (prev.useExternalModels !== preset.useExternalModels
          || prev.signWidth !== preset.signWidth
          || prev.anisotropy !== preset.anisotropy)) {
          this.reloadModels();
          return;
        }
        this._applyQualityToExisting();
        this.actors.applyQuality();
        this.syncAnimals();
      });
    }
  }

  /** Mevcut sahne nesnelerine güncel gölge politikasını uygular (yeniden kurmadan). */
  _applyQualityToExisting() {
    for (const mesh of this.roomMeshes.values()) this.factory.applyShadowPolicy(mesh, 'room');
    for (const mesh of this.corridorMeshes.values()) this.factory.applyShadowPolicy(mesh, 'room');
    for (const racks of this.rackMeshes.values()) {
      for (const r of racks) this.factory.applyShadowPolicy(r, 'rack');
    }
    for (const mesh of this.cageMeshes.values()) {
      if (!mesh.userData?.rackSlot) this.factory.applyShadowPolicy(mesh, 'cage');
    }
    for (const mesh of this.animalMeshes.values()) this.factory.applyShadowPolicy(mesh, 'animal');
  }

  /**
   * Harici modeller sonradan yüklendiğinde mevcut mesh'leri atıp yeniden kurar.
   * (Manifest asenkron yüklendiği için sahne çoktan çizilmiş olabilir.)
   */
  reloadModels() {
    for (const racks of this.rackMeshes.values()) {
      for (const m of racks) { m.parent?.remove(m); disposeTree(m); }
    }
    this.rackMeshes.clear();
    this.rackModes.clear();
    this.doorSides.clear();
    for (const g of this.meetingMemberMeshes.values()) {
      g.parent?.remove(g); disposeTree(g);
    }
    this.meetingMemberMeshes.clear();
    for (const map of [this.animalMeshes, this.cageMeshes, this.roomMeshes, this.corridorMeshes]) {
      for (const mesh of map.values()) {
        mesh.parent?.remove(mesh);
        disposeTree(mesh);
      }
      map.clear();
    }
    this.actors.reload();
    this.sync();
  }

  sync() {
    this.syncRooms();
    this.syncCorridors();
    this.syncDoors();
    this.syncRacks();
    this.syncCages();
    this.syncAnimals();
    this.syncMeetingMembers();
    this.actors.onLayoutChanged();
    this.actors.sync();
  }

  _isGatheringActive() {
    const st = this.state;
    if (!st.hadyekEstablished) return false;
    if (this._meetingOpen) return true;
    return st.day > 0 && (st.day % 30 >= 28 || st.day % 30 === 0);
  }

  /** HADYEK kuruluysa ay sonu toplantı günlerinde üyeleri Toplantı Salonuna oturtur. */
  syncMeetingMembers() {
    const st = this.state;
    const active = this._isGatheringActive();
    const alive = new Set(st.rooms.filter((r) => r.type === 'meeting_room').map((r) => r.id));

    for (const [id, grp] of this.meetingMemberMeshes) {
      if (!active || !alive.has(id)) {
        grp.parent?.remove(grp);
        disposeTree(grp);
        this.meetingMemberMeshes.delete(id);
      }
    }
    if (!active) return;

    for (const room of st.rooms) {
      if (room.type !== 'meeting_room' || this.meetingMemberMeshes.has(room.id)) continue;
      const roomMesh = this.roomMeshes.get(room.id);
      if (!roomMesh) continue;
      const parent = roomMesh.userData.interior ?? roomMesh;
      const grp = new THREE.Group();
      grp.name = `meeting_members:${room.id}`;
      BOARD_MEMBERS.forEach((def, i) => {
        const seat = MEETING_SEATS[i];
        if (!seat) return;
        const member = this.factory.buildBoardMember(def);
        member.scale.setScalar(0.65);
        member.position.set(seat.x, 0.12, seat.z);
        member.rotation.y = seat.rot;
        member.userData.meetingPhase = i * 1.1;
        grp.add(member);
      });
      parent.add(grp);
      this.meetingMemberMeshes.set(room.id, grp);
    }
  }

  syncRooms() {
    const st = this.state;
    const alive = new Set(st.rooms.map((r) => r.id));
    let changed = false;
    for (const [id, mesh] of this.roomMeshes) {
      if (!alive.has(id)) {
        this.sceneMgr.roomsGroup.remove(mesh);
        disposeTree(mesh);
        this.roomMeshes.delete(id);
        this.doorSides.delete(id);
        changed = true;
      }
    }
    for (const room of st.rooms) {
      const prev = this.roomMeshes.get(room.id);
      const rot = room.rotation ?? 0;
      if (prev) {
        const same = prev.userData.rotation === rot
          && prev.userData.w === room.w
          && prev.userData.d === room.d
          && prev.userData.x === room.x
          && prev.userData.z === room.z;
        if (same) continue;
        // Oda döndürüldü veya kaydırıldı: içindeki raf/kafesleri sıfırlayıp yeniden kur
        this.dropRoomCages(room.id);
        const oldRacks = this.rackMeshes.get(room.id) ?? [];
        for (const rm of oldRacks) { rm.parent?.remove(rm); disposeTree(rm); }
        this.rackMeshes.delete(room.id);
        this.rackModes.delete(room.id);
        this.doorSides.delete(room.id);
        const oldMembers = this.meetingMemberMeshes.get(room.id);
        if (oldMembers) {
          oldMembers.parent?.remove(oldMembers);
          disposeTree(oldMembers);
          this.meetingMemberMeshes.delete(room.id);
        }
        this.sceneMgr.roomsGroup.remove(prev);
        disposeTree(prev);
        this.roomMeshes.delete(room.id);
      }
      const mesh = this.factory.buildRoom(room, roomDoorSpecs(st, room));
      this.sceneMgr.roomsGroup.add(mesh);
      this.roomMeshes.set(room.id, mesh);
      changed = true;
    }
    if (changed) {
      this.sceneMgr.markWallsDirty?.();
      this._indicatorsDirty = true;
      this._signsDirty = true;
    }
  }

  /** Koridor değişikliklerinde oda kapılarını koridora bakacak şekilde günceller. */
  syncDoors() {
    const st = this.state;
    let changed = false;
    for (const room of st.rooms) {
      const mesh = this.roomMeshes.get(room.id);
      if (!mesh?.userData?.doorsGroup) continue;
      const doors = roomDoorSpecs(st, room);
      const sig = doors
        .map((d) => `${d.side}:${(d.offset ?? 0).toFixed(2)}:${d.toCorridor ? 1 : 0}`)
        .join('|');
      const side = doors[0]?.side ?? 'south';
      const prevSide = this.doorSides.get(room.id);
      if (prevSide !== side) {
        this.doorSides.set(room.id, side);
        if (prevSide !== undefined) this.dropRoomCages(room.id);
      }
      if (mesh.userData.doorSig === sig) continue;
      this.factory.updateRoomDoors(mesh, room, doors);
      changed = true;
    }
    if (changed) this.sceneMgr.markWallsDirty?.();
  }

  syncCorridors() {
    const st = this.state;
    const alive = new Set(st.corridors.map((c) => `${c.x},${c.z}`));
    for (const [key, mesh] of this.corridorMeshes) {
      if (!alive.has(key)) {
        this.sceneMgr.corridorsGroup.remove(mesh);
        disposeTree(mesh);
        this.corridorMeshes.delete(key);
      }
    }
    for (const tile of st.corridors) {
      const key = `${tile.x},${tile.z}`;
      if (this.corridorMeshes.has(key)) continue;
      const mesh = this.factory.buildCorridor(tile);
      this.sceneMgr.corridorsGroup.add(mesh);
      this.corridorMeshes.set(key, mesh);
    }
  }

  /**
   * Kafes rafları: tavşan dışındaki barındırma odalarında arka duvara
   * kafes rafı dizilir (bkz. src/world/rackLayout.js).
   */
  syncRacks() {
    const st = this.state;
    for (const [id, racks] of this.rackMeshes) {
      if (!st.roomById(id)) {
        for (const m of racks) { m.parent?.remove(m); disposeTree(m); }
        this.rackMeshes.delete(id);
        this.rackModes.delete(id);
      }
    }
    for (const room of st.rooms) {
      const roomMesh = this.roomMeshes.get(room.id);
      if (!roomMesh) continue;
      const doorSide = roomDoorSpecs(st, room)[0]?.side ?? 'south';
      const rackWall = oppositeSide(doorSide);
      const rackCages = st.cagesInRoom(room.id).filter((c) => !c.def.standalone);
      // Metabolizma kafesi gibi sehpalı üniteler rafa girmez
      const want = rackCountForDoor(room, rackCages.length, doorSide);
      const mode = `open:${rackWall}`;
      const have = this.rackMeshes.get(room.id) ?? [];
      if (have.length === want && this.rackModes.get(room.id) === mode) continue;
      for (const m of have) { m.parent?.remove(m); disposeTree(m); }
      // Raflar yeniden kurulunca onlara bağlı kafes yuvaları da düşer;
      // bir sonraki syncCages/syncAnimals turunda yeniden üretilirler.
      this.dropRoomCages(room.id);
      const made = rackPlacementsForDoor(room, want, doorSide).map((p) => {
        const mesh = this.factory.buildRailedRack();
        mesh.rotation.y = p.rotY;
        mesh.position.set(p.x, RACK_BASE_Y, p.z);
        roomMesh.add(mesh);
        return mesh;
      });
      if (made.length) {
        this.rackMeshes.set(room.id, made);
        this.rackModes.set(room.id, mode);
      } else {
        this.rackMeshes.delete(room.id);
        this.rackModes.delete(room.id);
      }
    }
  }

  /** Bir odanın kafes yuvalarını ve içindeki hayvanları sahneden düşür */
  dropRoomCages(roomId) {
    for (const cage of this.state.cagesInRoom(roomId)) {
      const mesh = this.cageMeshes.get(cage.id);
      if (!mesh) continue;
      for (const [aid, am] of this.animalMeshes) {
        if (am.parent === mesh) {
          disposeTree(am);
          this.animalMeshes.delete(aid);
        }
      }
      mesh.parent?.remove(mesh);
      disposeTree(mesh);
      this.cageMeshes.delete(cage.id);
    }
  }

  /** Kafesleri oda içinde kapının karşı duvarından başlayarak ızgara halinde diz (tavşan odaları) */
  cageLocalPosition(room, index, doorSide = 'south', step = 0.75) {
    const rackWall = oppositeSide(doorSide);
    const doorClear = 0.85;
    const backClear = 0.52;
    if (rackWall === 'north' || rackWall === 'south') {
      const perRow = Math.max(1, Math.floor((room.w - 0.4) / step));
      const col = index % perRow;
      const row = Math.floor(index / perRow);
      const x = -room.w / 2 + step * 0.65 + col * step;
      const clampedX = THREE.MathUtils.clamp(x, -room.w / 2 + 0.45, room.w / 2 - 0.45);
      const z = rackWall === 'north'
        ? Math.min(room.d / 2 - doorClear, -room.d / 2 + backClear + row * step * 0.9)
        : Math.max(-room.d / 2 + doorClear, room.d / 2 - backClear - row * step * 0.9);
      return new THREE.Vector3(clampedX, 0.12, z);
    }
    const perRow = Math.max(1, Math.floor((room.d - 0.4) / step));
    const col = index % perRow;
    const row = Math.floor(index / perRow);
    const z = -room.d / 2 + step * 0.65 + col * step;
    const clampedZ = THREE.MathUtils.clamp(z, -room.d / 2 + 0.45, room.d / 2 - 0.45);
    const x = rackWall === 'west'
      ? Math.min(room.w / 2 - doorClear, -room.w / 2 + backClear + row * step * 0.9)
      : Math.max(-room.w / 2 + doorClear, room.w / 2 - backClear - row * step * 0.9);
    return new THREE.Vector3(x, 0.12, clampedZ);
  }

  /**
   * Raf gözü: tüm raf kafesleri (shoebox, grid_floor, microisolator, ivc,
   * breeding_cage) raylı raf gözünün içine oturtulur ve hayvanlar bu çapaya
   * bağlanır. Çapa rafın yönüne göre +90 derece döndürülür ki kafes ve hayvanın
   * uzun ekseni raf derinliğine denk gelsin.
   */
  buildSlotAnchor(cage, slot, rackPlacement) {
    const sp = slotPlacementOnRack(rackPlacement, slot.shelf, slot.col);
    const anchor = new THREE.Group();
    anchor.position.set(sp.x, RACK_BASE_Y + sp.y, sp.z);
    anchor.rotation.y = sp.rotY;

    const cageVisual = this.factory.buildCage(cage, new THREE.Vector3(0, 0, 0));
    cageVisual.updateMatrixWorld?.(true);
    const box = new THREE.Box3().setFromObject(cageVisual);
    const sz = box.getSize(new THREE.Vector3());
    const minY = Number.isFinite(box.min.y) ? box.min.y : 0;
    const scale = Math.min(
      (SLOT_D * 0.94) / Math.max(0.01, sz.x),
      (SLOT_W * 0.90) / Math.max(0.01, sz.z),
      0.25 / Math.max(0.01, sz.y)
    );
    cageVisual.scale.setScalar(scale);
    // Kafesin alt tabanı tam ray yüzeyine (y = 0, yani SHELF_Y[kat]) otursun
    cageVisual.position.set(0, -minY * scale, 0);
    anchor.add(cageVisual);

    const rawTop = cageVisual.userData.topY ?? 0.05;
    const topY = (rawTop - minY) * scale;

    anchor.userData = {
      kind: 'cage',
      id: cage.id,
      rackSlot: true,
      topY,
      spread: SLOT_W * 0.45,
      limitX: SLOT_D * 0.16,
      limitZ: SLOT_W * 0.20
    };
    return anchor;
  }

  syncCages() {
    const st = this.state;
    const alive = new Set(st.cages.map((c) => c.id));
    for (const [id, mesh] of this.cageMeshes) {
      if (!alive.has(id)) {
        mesh.parent?.remove(mesh);
        disposeTree(mesh);
        this.cageMeshes.delete(id);
      }
    }
    // Oda bazında indeksle
    const byRoom = new Map();
    for (const cage of st.cages) {
      if (!byRoom.has(cage.roomId)) byRoom.set(cage.roomId, []);
      byRoom.get(cage.roomId).push(cage);
    }
    for (const [roomId, cages] of byRoom) {
      const room = st.roomById(roomId);
      const roomMesh = this.roomMeshes.get(roomId);
      if (!room || !roomMesh) continue;
      const doorSide = roomDoorSpecs(st, room)[0]?.side ?? 'south';

      if (usesRacks(room)) {
        // Sehpalı üniteler (metabolizma kafesi) yan duvarlar boyunca durur;
        // hem raf duvarından hem kapı önünden uzak tutulur.
        cages.filter((c) => c.def.standalone).forEach((cage, i) => {
          if (this.cageMeshes.has(cage.id)) return;
          const mesh = this.factory.buildCage(cage, standalonePosition(room, i, doorSide));
          roomMesh.add(mesh);
          this.cageMeshes.set(cage.id, mesh);
        });
        // Tavşan dışındaki türler kafeslerini rafta bulur: zeminde ayrı kafes
        // kutusu çizilmez, her kafes bir raf gözüne oturur.
        const racks = this.rackMeshes.get(roomId) ?? [];
        if (!racks.length) continue;
        const placements = rackPlacementsForDoor(room, racks.length, doorSide);
        cages.filter((c) => !c.def.standalone).forEach((cage, i) => {
          if (this.cageMeshes.has(cage.id)) return;
          const slot = cageSlot(i, racks.length);
          const anchor = this.buildSlotAnchor(
            cage, slot, placements[Math.min(slot.rack, placements.length - 1)]
          );
          roomMesh.add(anchor);
          this.cageMeshes.set(cage.id, anchor);
        });
        continue;
      }

      // Yerleşim adımı odadaki en büyük kafese göre belirlenir, yoksa
      // geniş kafesler birbirinin içine girer.
      const step = Math.max(0.75, ...cages.map(
        (c) => 0.62 * Math.sqrt((c.def.floorArea ?? 800) / 800) * 1.22
      ));
      cages.forEach((cage, i) => {
        if (this.cageMeshes.has(cage.id)) return;
        const pos = this.cageLocalPosition(room, i, doorSide, step);
        const mesh = this.factory.buildCage(cage, pos);
        roomMesh.add(mesh);
        this.cageMeshes.set(cage.id, mesh);
      });
    }
  }

  syncAnimals() {
    const st = this.state;
    const preset = this.quality?.preset;
    const rackCap = preset?.rackAnimalsPerCage ?? RACK_ANIMALS_PER_CAGE;
    const floorCap = preset?.floorAnimalsPerCage ?? 3;
    const totalCap = preset?.maxVisibleAnimals ?? 90;

    // Görsel performans: kalite kademesine göre kafes ve toplam hayvan sınırı
    const visible = new Set();
    const perCage = new Map();
    for (const a of st.livingAnimals) {
      if (visible.size >= totalCap) break;
      const cageMesh = this.cageMeshes.get(a.cageId);
      // Raf gözü zemin kafesinden dar: orada daha az hayvan çizilir
      const cap = cageMesh?.userData.rackSlot ? rackCap : floorCap;
      const n = perCage.get(a.cageId) ?? 0;
      if (n >= cap) continue;
      perCage.set(a.cageId, n + 1);
      visible.add(a.id);
    }

    for (const [id, mesh] of this.animalMeshes) {
      if (!visible.has(id)) {
        mesh.parent?.remove(mesh);
        disposeTree(mesh);
        this.animalMeshes.delete(id);
      }
    }

    for (const a of st.livingAnimals) {
      if (!visible.has(a.id) || this.animalMeshes.has(a.id)) continue;
      const cageMesh = this.cageMeshes.get(a.cageId);
      if (!cageMesh) continue;
      const mesh = this.factory.buildAnimal(a);
      const idx = (perCageIndex(this.animalMeshes, a.cageId, this.state));
      // Kafesin üst yüzeyine otur: sabit bir yükseklik, harici modellerde
      // hayvanın kapağın içine gömülmesine yol açıyordu.
      const topY = cageMesh.userData.topY ?? 0.33;

      // Hayvanlar kafesin UZUN ekseni (x) boyunca hizalanır ve kısa eksende
      // (z) kaydırılarak dizilir. Kısa eksene çevirmek, sıçan gibi uzun
      // gövdeli türlerde hayvanı kafesin dışına taşırıyordu.
      const spread = (cageMesh.userData.spread ?? 0.19);
      const side = idx === 0 ? 0 : (idx % 2 === 1 ? 1 : -1);
      mesh.position.set(
        (Math.random() - 0.5) * spread * 0.25,
        topY,
        side * spread * 0.42
      );
      // +X ya da -X'e bakar (kafesin uzun ekseni), küçük bir sapmayla
      mesh.rotation.y = (side >= 0 ? 0 : Math.PI) + (Math.random() - 0.5) * 0.45;
      if (cageMesh.userData.rackSlot) mesh.scale.multiplyScalar(rackFit(mesh));
      // Dar hazneli kafesler (metabolizma kafesi) hayvanı haznenin içine sığdırır
      else if (cageMesh.userData.animalScale) mesh.scale.multiplyScalar(cageMesh.userData.animalScale);
      else fitToFloorCage(mesh, cageMesh);
      mesh.userData.wander = {
        phase: Math.random() * Math.PI * 2,
        cageId: a.cageId,
        limitX: cageMesh.userData.limitX ?? 0.2,
        limitZ: cageMesh.userData.limitZ ?? 0.16
      };
      cageMesh.add(mesh);
      this.animalMeshes.set(a.id, mesh);
    }
  }

  /** Refah/hastalık durumuna göre kafes ve oda rengini periyodik güncelle */
  refreshIndicators(dt = 0) {
    this._indicatorTimer += dt;
    if (!this._indicatorsDirty && this._indicatorTimer < 0.4) return;
    this._indicatorTimer = 0;
    this._indicatorsDirty = false;

    const st = this.state;
    for (const cage of st.cages) {
      const mesh = this.cageMeshes.get(cage.id);
      // Raf gözünde veya GLB/özel kafeslerde paylaşılan materyali boyama
      if (!mesh || mesh.userData.rackSlot || mesh.userData.isCustomLike) continue;
      const body = mesh.children[0];
      if (!body?.material || body.material.userData?.shared || body.material.transparent) continue;
      const dirty = cage.cleanliness < 45;
      const target = dirty ? 0xd9c9b6 : 0xdfe6ec;
      body.material.color.setHex(target);
    }
    for (const room of st.rooms) {
      const mesh = this.roomMeshes.get(room.id);
      if (!mesh) continue;
      const floor = mesh.children[0];
      if (!floor?.material) continue;
      // Oda tabelası: tür atanmışsa tür adı, değilse oda adı (Bölüm 3, s. 51)
      const sign = mesh.userData.sign;
      if (sign) {
        const label = room.species ? getSpecies(room.species).name : room.def.name;
        const meetingNow = room.type === 'meeting_room' && this._isGatheringActive();
        const suffix = room.quarantined ? ' · KARANTİNA'
          : !room.operational ? ' · KAPALI'
          : room.diseaseLevel > 20 ? ' · ŞÜPHE'
          : meetingNow ? ' · TOPLANTI' : '';
        this.factory.updateSign(sign, label + suffix);
      }

      if (room.diseaseLevel > 20) floor.material.color.setHex(0xe3c3bd);
      else if (room.quarantined) floor.material.color.setHex(0xe8d9b8);
      else if (!room.operational) floor.material.color.setHex(0xc8c8c8);
      else floor.material.color.setHex(room.def.color);
    }
  }

  /** Küçük hareket animasyonu + harici GLB animasyon kliplerinin güncellenmesi */
  animate(dt, timeScale = 1) {
    this.time += dt;
    this.actors.update(dt, timeScale);
    const farView = this.sceneMgr.zoom > 22;

    // Oda tabelaları kameraya dönük dursun (yalnızca kamera döndüğünde veya oda eklendiğinde)
    const cam = this.sceneMgr.camera;
    const az = this.sceneMgr.azimuth;
    if (this._signsDirty || Math.abs(az - this._lastSignAzimuth) > 1e-4) {
      this._signsDirty = false;
      this._lastSignAzimuth = az;
      for (const mesh of this.roomMeshes.values()) {
        const sign = mesh.userData.sign;
        if (!sign) continue;
        const dx = cam.position.x - (mesh.position.x + sign.position.x);
        const dz = cam.position.z - (mesh.position.z + sign.position.z);
        sign.rotation.y = Math.atan2(dx, dz);
      }
    }

    // Uzak görünümde küçük hayvan salınımı ve iskelet animasyonu fark edilmez
    if (farView) return;

    // Harici modellerden gelen animasyon klipleri (kalite kademesine göre seyreltilir)
    const mixerHz = this.quality?.preset.mixerHz ?? 60;
    const mixerStep = 1 / mixerHz;
    this._mixerAcc += dt;
    if (this._mixerAcc >= mixerStep) {
      const mdt = this._mixerAcc;
      this._mixerAcc = 0;
      for (const map of [this.animalMeshes, this.cageMeshes, this.roomMeshes]) {
        for (const mesh of map.values()) {
          mesh.userData.mixer?.update(mdt);
        }
      }
    }

    for (const mesh of this.animalMeshes.values()) {
      // Kendi modeli animasyonluysa el yapımı salınım uygulanmaz
      if (mesh.userData.mixer) continue;
      const w = mesh.userData.wander;
      if (!w) continue;
      const t = this.time * 1.2 + w.phase;
      mesh.position.x += Math.sin(t) * 0.0009;
      mesh.position.z += Math.cos(t * 0.7) * 0.0009;
      mesh.position.x = THREE.MathUtils.clamp(mesh.position.x, -w.limitX, w.limitX);
      mesh.position.z = THREE.MathUtils.clamp(mesh.position.z, -w.limitZ, w.limitZ);
      mesh.rotation.y += Math.sin(t * 0.5) * 0.006;
    }

    // Toplantı Salonunda oturan kurul üyelerinin hafif canlılık hareketi
    for (const grp of this.meetingMemberMeshes.values()) {
      for (const m of grp.children) {
        const ph = m.userData.meetingPhase ?? 0;
        m.position.y = 0.12 + Math.sin(this.time * 2.0 + ph) * 0.006;
      }
    }
  }

  setSelection(room) {
    if (this.selectionMesh) {
      this.sceneMgr.scene.remove(this.selectionMesh);
      disposeTree(this.selectionMesh);
      this.selectionMesh = null;
    }
    if (room) {
      this.selectionMesh = this.factory.buildSelection(room);
      this.sceneMgr.scene.add(this.selectionMesh);
    }
  }

  setGhost(typeId, gx, gz, valid, rotation = 0) {
    this.clearGhost();
    if (!typeId) return;
    this.ghost = this.factory.buildGhost(typeId, valid, rotation);
    const [w, d] = roomDimensions(typeId, rotation);
    this.ghost.position.set(gx + w / 2, 0, gz + d / 2);
    this.sceneMgr.ghostGroup.add(this.ghost);
  }

  setCorridorGhost(gx, gz, valid) {
    this.clearGhost();
    this.ghost = this.factory.buildCorridorGhost(valid);
    this.ghost.position.set(gx + 0.5, 0, gz + 0.5);
    this.sceneMgr.ghostGroup.add(this.ghost);
  }

  clearGhost() {
    if (!this.ghost) return;
    this.sceneMgr.ghostGroup.remove(this.ghost);
    disposeTree(this.ghost);
    this.ghost = null;
  }

  /** Bir mesh'ten oda/kafes kimliğini bulur */
  resolvePick(object) {
    let o = object;
    while (o) {
      if (o.userData?.kind) return o.userData;
      o = o.parent;
    }
    return null;
  }

  pickableObjects() {
    return [this.sceneMgr.roomsGroup, this.sceneMgr.corridorsGroup, this.sceneMgr.ground];
  }
}

/**
 * Sehpalı ünitelerin oda içi konumu: kapı kenarı ve karşıdaki raf duvarı
 * dışında kalan iki yan duvar boyunca dizilir.
 */
function standalonePosition(room, index, doorSide = 'south', step = 0.78) {
  const sideIdx = index % 2;
  const row = Math.floor(index / 2);
  if (doorSide === 'north' || doorSide === 'south') {
    const x = sideIdx === 0 ? -room.w / 2 + 0.52 : room.w / 2 - 0.52;
    const zMin = -room.d / 2 + 1.05;
    const zMax = room.d / 2 - 0.9;
    const z = THREE.MathUtils.clamp(0.05 + (row - 0.5) * step, Math.min(zMin, zMax), Math.max(zMin, zMax));
    return new THREE.Vector3(x, 0.12, z);
  }
  const z = sideIdx === 0 ? -room.d / 2 + 0.52 : room.d / 2 - 0.52;
  const xMin = -room.w / 2 + 1.05;
  const xMax = room.w / 2 - 0.9;
  const x = THREE.MathUtils.clamp(0.05 + (row - 0.5) * step, Math.min(xMin, xMax), Math.max(xMin, xMax));
  return new THREE.Vector3(x, 0.12, z);
}

function perCageIndex(map, cageId, state) {
  let n = 0;
  for (const [id] of map) {
    const a = state.animalById(id);
    if (a && a.cageId === cageId) n += 1;
  }
  return n;
}

function disposeTree(obj) {
  if (obj.userData?.mixer) {
    obj.userData.mixer.stopAllAction();
    obj.userData.mixer.uncacheRoot(obj);
    obj.userData.mixer = null;
  }
  obj.traverse?.((child) => {
    if (child.geometry && !child.geometry.userData?.shared) {
      child.geometry.dispose?.();
    }
    const disposeMat = (m) => { if (m && !m.userData?.shared) m.dispose?.(); };
    if (Array.isArray(child.material)) child.material.forEach(disposeMat);
    else disposeMat(child.material);
  });
}

/**
 * Raf gözüne giren hayvanın 3 eksenli ölçek çarpanı: göz yüksekliğini,
 * uzunluğunu veya genişliğini aşan türler kafesten taşmasın diye küçültülür.
 */
function rackFit(mesh) {
  const sz = new THREE.Box3().setFromObject(mesh).getSize(new THREE.Vector3());
  const maxH = SLOT_H * 0.46;
  const maxL = SLOT_D * 0.62;
  const maxW = SLOT_W * 0.56;
  let f = RACK_ANIMAL_SCALE;
  if (sz.y > 0) f = Math.min(f, maxH / sz.y);
  if (sz.x > 0) f = Math.min(f, maxL / sz.x);
  if (sz.z > 0) f = Math.min(f, maxW / sz.z);
  return f;
}

/**
 * Zemin kafesine giren hayvanın uzunluğu kafesin en geniş kenarının %70'ini
 * aşmasın diye orantılı küçültür.
 */
function fitToFloorCage(mesh, cageMesh) {
  const aSz = new THREE.Box3().setFromObject(mesh).getSize(new THREE.Vector3());
  const cSz = new THREE.Box3().setFromObject(cageMesh).getSize(new THREE.Vector3());
  const maxDim = Math.max(cSz.x, cSz.z);
  const aLen = Math.max(aSz.x, aSz.z);
  if (maxDim > 0 && aLen > maxDim * 0.7) {
    mesh.scale.multiplyScalar((maxDim * 0.7) / aLen);
  }
}
