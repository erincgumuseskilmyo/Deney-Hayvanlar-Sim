import * as THREE from 'three';
import { getRoomType } from '../data/rooms.js';
import { getCorridorType } from '../data/corridors.js';
import { getSpecies } from '../data/species.js';
import { ROTATION_SIDES, normalizeRotation, roomDimensions } from '../entities/Room.js';
import { buildRoomEquipment } from './RoomEquipment.js';
import { BOARD_MEMBERS } from '../data/ethicsBoard.js';
import {
  effectiveInteriorRotation,
  RACK_W, RACK_D, RACK_H, RACK_COLS, SHELF_Y, SLOT_W, SLOT_D, SLOT_PITCH
} from './rackLayout.js';

/**
 * LOW-POLY MODEL ÜRETİMİ
 *
 * Varsayılan olarak tüm modeller prosedürel üretilir — harici dosya gerekmez.
 * İsteğe bağlı olarak Blender'dan çıkarılmış GLB modelleri devreye girebilir:
 *
 *   public/models/manifest.json  ->  hangi modelin hangi dosyadan geleceği
 *   public/models/*.glb          ->  modellerin kendisi
 *
 * Manifest yoksa ya da bir dosya yüklenemezse oyun sessizce prosedürel modele
 * geri döner; hiçbir şey kırılmaz. Model adları ve ölçü kuralları için
 * docs/MODELLER.md dosyasına bakın.
 */

/** Manifestte tanımlanabilecek model adları */
export const MODEL_SLOTS = {
  rack: () => 'rack',
  room: (typeId) => `room_${typeId}`,
  cage: (typeId) => `cage_${typeId}`,
  animal: (speciesId) => `animal_${speciesId}`
};

const WALL_H = 1.5;

export class ModelFactory {
  constructor(quality = null) {
    this.quality = quality;
    this.overrides = new Map(); // name -> THREE.Object3D (klonlanır)
    this.materials = {
      wall: new THREE.MeshLambertMaterial({ color: 0xf2f4f7 }),
      floor: new THREE.MeshLambertMaterial({ color: 0xdfe4ea }),
      cage: new THREE.MeshLambertMaterial({ color: 0xdfe6ec }),
      cageLid: new THREE.MeshLambertMaterial({ color: 0xa9b6c2 }),
      bedding: new THREE.MeshLambertMaterial({ color: 0xe8dcc0 }),
      rack: new THREE.MeshLambertMaterial({ color: 0xbcc6d0 }),
      corridorStripe: new THREE.MeshBasicMaterial({ color: 0x7fa8cc }),
      doorThreshold: new THREE.MeshLambertMaterial({ color: 0x7f95ab }),
      doorLeaf: new THREE.MeshLambertMaterial({ color: 0xdde5ee }),
      doorFrame: new THREE.MeshLambertMaterial({ color: 0x6f8396 }),
      doorHandle: new THREE.MeshLambertMaterial({ color: 0x3b444f }),
      doorGlass: new THREE.MeshLambertMaterial({ color: 0xa8c4d8, transparent: true, opacity: 0.78 })
    };
    for (const m of Object.values(this.materials)) m.userData.shared = true;

    const corridorFloorGeo = new THREE.BoxGeometry(0.98, 0.08, 0.98);
    corridorFloorGeo.userData.shared = true;
    const corridorStripeGeo = new THREE.BoxGeometry(0.9, 0.02, 0.14);
    corridorStripeGeo.userData.shared = true;
    const doorThresholdGeo = new THREE.BoxGeometry(0.9, 0.06, 0.34);
    doorThresholdGeo.userData.shared = true;
    const doorFrameGeo = new THREE.BoxGeometry(0.86, 1.32, 0.18);
    doorFrameGeo.userData.shared = true;
    const doorLeafGeo = new THREE.BoxGeometry(0.74, 1.24, 0.2);
    doorLeafGeo.userData.shared = true;
    const doorHandleGeo = new THREE.BoxGeometry(0.11, 0.04, 0.24);
    doorHandleGeo.userData.shared = true;
    const doorWindowFrameGeo = new THREE.BoxGeometry(0.46, 0.34, 0.21);
    doorWindowFrameGeo.userData.shared = true;
    const doorWindowGlassGeo = new THREE.BoxGeometry(0.38, 0.26, 0.23);
    doorWindowGlassGeo.userData.shared = true;
    this.geometries = {
      corridorFloorGeo,
      corridorStripeGeo,
      doorThresholdGeo,
      doorFrameGeo,
      doorLeafGeo,
      doorHandleGeo,
      doorWindowFrameGeo,
      doorWindowGlassGeo
    };
  }

  /**
   * Kalite kademesine göre nesne ve alt mesh'lerin gölge ayarlarını uygular.
   * Orta kademede hayvan/kafes/polikarbonat küvetler gölge haritasına çizilmez.
   */
  applyShadowPolicy(obj, kind) {
    const preset = this.quality?.preset;
    const shadowsOn = preset ? preset.shadows : true;
    const animalShadowsOn = preset ? preset.animalShadows : true;
    const isSmall = kind === 'animal' || kind === 'cage'
      || (typeof kind === 'string' && (kind.startsWith('animal_') || kind.startsWith('cage_')));

    obj.traverse((o) => {
      if (!o.isMesh) return;
      if (!shadowsOn) {
        o.castShadow = false;
        o.receiveShadow = false;
        return;
      }
      if (isSmall) {
        o.castShadow = animalShadowsOn;
        o.receiveShadow = animalShadowsOn;
        return;
      }
      if (kind === 'rack') {
        const mats = Array.isArray(o.material) ? o.material : (o.material ? [o.material] : []);
        const isTub = mats.some((m) => /polikarbonat/i.test(m?.name ?? '') || m?.transparent);
        o.castShadow = animalShadowsOn || !isTub;
        o.receiveShadow = animalShadowsOn || !isTub;
        return;
      }
      if (o.userData?.isWindow || o.userData?.isSign) return;
      o.castShadow = o.userData?.baseCastShadow ?? true;
      o.receiveShadow = o.userData?.baseReceiveShadow ?? true;
    });
  }

  /**
   * Tek bir GLB modelini kaydeder.
   * @param {string} name  MODEL_SLOTS ile üretilen model adı (ör. 'animal_mouse')
   * @param {string} url   dosya yolu
   * @param {object} opts  { fitTo?: number, idle?: string }
   *   fitTo:     modelin en uzun kenarı bu değere ölçeklenir.
   *   fitHeight: modelin YÜKSEKLİĞİ bu değere ölçeklenir. Hayvanlarda tercih
   *              edilir: kuyruk uzunluğu türden türe çok değiştiği için en uzun
   *              kenara göre ölçeklemek uzun kuyruklu modelin gövdesini ezer.
   *              İkisi birlikte verilirse fitHeight kazanır.
   *   idle:  sürekli oynatılacak animasyon klibinin adı (yoksa ilk klip).
   */
  async loadGLTF(name, url, opts = {}) {
    const { GLTFLoader } = await import('three/examples/jsm/loaders/GLTFLoader.js');
    const loader = new GLTFLoader();
    const gltf = await loader.loadAsync(url);
    const scene = gltf.scene;

    // Gölge ayarları — Blender'dan gelen modeller bunu taşımaz
    this.applyShadowPolicy(scene, name);

    if (opts.fitHeight) this._fitTo(scene, opts.fitHeight, 'height');
    else if (opts.fitTo) this._fitTo(scene, opts.fitTo);

    this.overrides.set(name, {
      scene,
      animations: gltf.animations ?? [],
      idle: opts.idle ?? null,
      anchor: opts.anchor ?? null
    });
    return scene;
  }

  /**
   * Modeli ölçekler ve tabanını y=0'a oturtur.
   * @param {'longest'|'height'} mode  hangi ölçünün `target` olacağı
   */
  _fitTo(object, target, mode = 'longest') {
    const box = new THREE.Box3().setFromObject(object);
    const size = box.getSize(new THREE.Vector3());
    const ref = mode === 'height' ? size.y : Math.max(size.x, size.y, size.z);
    if (ref > 0 && Number.isFinite(ref)) {
      object.scale.multiplyScalar(target / ref);
    }
    const box2 = new THREE.Box3().setFromObject(object);
    object.position.y -= box2.min.y;
  }

  /**
   * Manifesti okuyup içindeki tüm modelleri yükler.
   * Manifest ya da dosyalar yoksa hata fırlatmaz — prosedürel modeller kullanılır.
   * @returns {{loaded: string[], missing: string[], manifest: boolean}}
   */
  async loadManifest(baseUrl = import.meta.env?.BASE_URL ?? '/') {
    const url = `${baseUrl}models/manifest.json`.replace(/([^:]\/)\/+/g, '$1');
    const result = { loaded: [], missing: [], manifest: false };

    // Dosyadan (file://) açıldığında fetch her hâlükârda başarısız olur ve
    // tarayıcı konsoluna gereksiz bir ağ hatası yazar. Tek dosyalık dağıtımda
    // zaten harici model bulunmaz; aramayı hiç yapmıyoruz.
    if (typeof location !== 'undefined' && location.protocol === 'file:') return result;

    let manifest;
    try {
      const res = await fetch(url);
      if (!res.ok) return result;              // manifest yok: prosedürel devam
      manifest = await res.json();
    } catch {
      return result;                            // ağ/JSON hatası: prosedürel devam
    }
    result.manifest = true;

    const entries = Object.entries(manifest.models ?? {});
    await Promise.all(entries.map(async ([name, def]) => {
      const file = typeof def === 'string' ? def : def.file;
      if (!file) { result.missing.push(name); return; }
      // Mutlak adres ya da gömülü veri (data:) doğrudan kullanılır; göreli ad
      // public/models altından çözülür.
      const fileUrl = /^(https?:|data:|blob:)/.test(file)
        ? file
        : `${baseUrl}models/${file}`.replace(/([^:]\/)\/+/g, '$1');
      try {
        await this.loadGLTF(name, fileUrl, {
          fitTo: typeof def === 'object' ? def.fitTo : undefined,
          fitHeight: typeof def === 'object' ? def.fitHeight : undefined,
          idle: typeof def === 'object' ? def.idle : undefined,
          anchor: typeof def === 'object' ? def.anchor : undefined
        });
        result.loaded.push(name);
      } catch (err) {
        console.warn(`[ModelFactory] "${name}" yüklenemedi (${file}) — prosedürel model kullanılacak.`, err.message);
        result.missing.push(name);
      }
    }));

    return result;
  }

  /** Bu ad için harici model var mı? */
  has(name) { return this.overrides.has(name); }

  /**
   * Kayıtlı modelden bir kopya üretir. Animasyon varsa kopyaya özel bir
   * AnimationMixer kurulur ve `userData.mixer` üzerinden dışarı verilir;
   * WorldRenderer her karede bunu günceller.
   */
  _override(name) {
    if (this.quality && !this.quality.preset.useExternalModels) return null;
    const entry = this.overrides.get(name);
    if (!entry) return null;

    const obj = this._cloneScene(entry.scene);
    this.applyShadowPolicy(obj, name);

    if (entry.animations.length) {
      const mixer = new THREE.AnimationMixer(obj);
      const clip = entry.idle
        ? THREE.AnimationClip.findByName(entry.animations, entry.idle) ?? entry.animations[0]
        : entry.animations[0];
      if (clip) {
        const action = mixer.clipAction(clip);
        action.play();
        // Aynı modelden çok sayıda kopya senkron oynamasın
        action.time = Math.random() * clip.duration;
      }
      obj.userData.mixer = mixer;
    }
    return obj;
  }

  /** İskeletli (skinned) modeller düz clone ile bozulur; SkeletonUtils gerekir. */
  _cloneScene(scene) {
    let skinned = false;
    scene.traverse((o) => { if (o.isSkinnedMesh) skinned = true; });
    if (!skinned) return scene.clone(true);
    if (!this._skeletonClone) {
      console.warn('[ModelFactory] SkeletonUtils yüklenmedi; iskeletli model düz kopyalanıyor.');
      return scene.clone(true);
    }
    return this._skeletonClone(scene);
  }

  /** İskeletli model desteği için SkeletonUtils'i hazırlar (opsiyonel). */
  async enableSkinnedModels() {
    const { clone } = await import('three/examples/jsm/utils/SkeletonUtils.js');
    this._skeletonClone = clone;
  }

  // ---------- ODA ----------

  buildRoom(room, doorSpecs = null) {
    const custom = this._override(`room_${room.type}`);
    if (custom) {
      custom.position.set(room.x + room.w / 2, 0, room.z + room.d / 2);
      custom.rotation.y = -normalizeRotation(room.rotation ?? 0) * (Math.PI / 2);
      return custom;
    }

    const def = getRoomType(room.type);
    const rot = normalizeRotation(room.rotation ?? 0);
    const group = new THREE.Group();
    group.name = `room:${room.id}`;
    group.userData = {
      kind: 'room',
      id: room.id,
      rotation: rot,
      w: room.w,
      d: room.d,
      x: room.x,
      z: room.z
    };

    // Zemin
    const floor = new THREE.Mesh(
      new THREE.BoxGeometry(room.w - 0.08, 0.12, room.d - 0.08),
      new THREE.MeshLambertMaterial({ color: def.color })
    );
    floor.position.set(0, 0.06, 0);
    floor.receiveShadow = true;
    floor.userData = { kind: 'room', id: room.id };
    group.add(floor);

    // Duvarlar (kalın kenar çerçevesi)
    const t = 0.14;
    // Her duvar kendi malzemesini taşır: izometrik kamera yalnızca kameraya
    // bakan duvarları alçaltıp saydamlaştırır (SceneManager.updateWallTransparency).
    const walls = [
      { side: 'north', w: room.w, d: t, x: 0, z: -room.d / 2 + t / 2, n: { x: 0, z: -1 } },
      { side: 'south', w: room.w, d: t, x: 0, z: room.d / 2 - t / 2, n: { x: 0, z: 1 } },
      { side: 'west', w: t, d: room.d, x: -room.w / 2 + t / 2, z: 0, n: { x: -1, z: 0 } },
      { side: 'east', w: t, d: room.d, x: room.w / 2 - t / 2, z: 0, n: { x: 1, z: 0 } }
    ];
    const wallMeshes = [];
    const wallBySide = {};
    for (const w of walls) {
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(w.w, WALL_H, w.d), this.materials.wall.clone());
      mesh.position.set(w.x, WALL_H / 2 + 0.1, w.z);
      mesh.castShadow = this.quality?.preset.shadows ?? true;
      mesh.userData = {
        kind: 'room', id: room.id, isWall: true, side: w.side,
        baseCastShadow: true, baseReceiveShadow: false,
        wallNormal: w.n, wallBaseY: WALL_H / 2 + 0.1, wallHeight: WALL_H, attachments: []
      };
      group.add(mesh);
      wallMeshes.push(mesh);
      wallBySide[w.side] = mesh;
    }

    // Dinamik kapı grubu: koridor bağlantısına göre sürekli güncellenir
    const doorsGroup = new THREE.Group();
    doorsGroup.name = 'doors';
    group.add(doorsGroup);
    group.userData.doorsGroup = doorsGroup;
    group.userData.wallBySide = wallBySide;
    group.userData.walls = wallMeshes;

    const initialDoors = doorSpecs ?? [{ side: ROTATION_SIDES[rot], offset: 0, toCorridor: false }];
    this.updateRoomDoors(group, room, initialDoors);

    // Oda içi yönlü katman: ekipman aktif kapı yönüne göre döner
    const interior = new THREE.Group();
    interior.name = 'interior';
    const effRot = effectiveInteriorRotation(room, initialDoors[0]?.side);
    interior.rotation.y = -effRot * (Math.PI / 2);
    const equip = buildRoomEquipment(room.type, def.size[0], def.size[1]);
    this.applyShadowPolicy(equip, 'cage');
    interior.add(equip);
    group.add(interior);
    group.userData.interior = interior;

    // Oda üstündeki tür/oda tabelası
    // "Farklı odalarda yetiştirilen hayvanların her birinin odasının üzerine
    //  o odada barındırılan tür ile ilgili tabela asılması gerekir." (Bölüm 3, s. 51)
    const sign = this.buildSign(def.name, def.color);
    // Oda döndüğünde dışarı taşmaması için odanın üst merkezinde durur
    sign.position.set(0, WALL_H + 0.52, 0);
    sign.userData.isSign = true;
    group.add(sign);
    group.userData.sign = sign;

    group.position.set(room.x + room.w / 2, 0, room.z + room.d / 2);
    return group;
  }

  /**
   * Odanın kapılarını verilen kenar/kayma listesine göre yeniden kurar.
   * Kapı kanadı ve gözlem penceresi ilgili duvarın `attachments` listesine
   * eklenir; izometrik kesitte o duvar alçaldığında birlikte gizlenir.
   */
  updateRoomDoors(roomGroup, room, doorSpecs) {
    const doorsGroup = roomGroup.userData?.doorsGroup;
    const wallBySide = roomGroup.userData?.wallBySide;
    if (!doorsGroup || !wallBySide) return;

    while (doorsGroup.children.length) {
      doorsGroup.remove(doorsGroup.children[0]);
    }
    for (const wall of Object.values(wallBySide)) {
      wall.userData.attachments = [];
    }

    const t = 0.14;
    const geo = this.geometries;
    const mats = this.materials;

    for (const spec of doorSpecs) {
      const wall = wallBySide[spec.side];
      if (!wall) continue;

      const wrap = new THREE.Group();
      const thresh = new THREE.Mesh(geo.doorThresholdGeo, mats.doorThreshold);
      thresh.position.set(0, 0.13, 0.04);
      wrap.add(thresh);

      // Kapı kanadı, kasa, kol ve açılır kapanır gözlem penceresi (Bölüm 3, s. 51)
      const panelGroup = new THREE.Group();
      const frame = new THREE.Mesh(geo.doorFrameGeo, mats.doorFrame);
      frame.position.set(0, 0.76, 0);
      const leaf = new THREE.Mesh(geo.doorLeafGeo, mats.doorLeaf);
      leaf.position.set(0, 0.74, 0);
      const handle = new THREE.Mesh(geo.doorHandleGeo, mats.doorHandle);
      handle.position.set(0.26, 0.72, 0);
      const winFrame = new THREE.Mesh(geo.doorWindowFrameGeo, mats.doorFrame);
      winFrame.position.set(0, 1.06, 0);
      winFrame.userData.isWindow = true;
      const winGlass = new THREE.Mesh(geo.doorWindowGlassGeo, mats.doorGlass);
      winGlass.position.set(0, 1.06, 0);
      winGlass.userData.isWindow = true;
      panelGroup.add(frame, leaf, handle, winFrame, winGlass);
      wrap.add(panelGroup);

      const off = spec.offset ?? 0;
      if (spec.side === 'south') {
        wrap.position.set(off, 0, room.d / 2 - t / 2);
        wrap.rotation.y = 0;
      } else if (spec.side === 'north') {
        wrap.position.set(off, 0, -room.d / 2 + t / 2);
        wrap.rotation.y = Math.PI;
      } else if (spec.side === 'east') {
        wrap.position.set(room.w / 2 - t / 2, 0, off);
        wrap.rotation.y = Math.PI / 2;
      } else if (spec.side === 'west') {
        wrap.position.set(-room.w / 2 + t / 2, 0, off);
        wrap.rotation.y = -Math.PI / 2;
      }

      doorsGroup.add(wrap);
      wall.userData.attachments.push(panelGroup);
    }

    roomGroup.userData.doorSig = doorSpecs
      .map((d) => `${d.side}:${(d.offset ?? 0).toFixed(2)}:${d.toCorridor ? 1 : 0}`)
      .join('|');
    if (roomGroup.userData.interior) {
      const effRot = effectiveInteriorRotation(room, doorSpecs[0]?.side);
      roomGroup.userData.interior.rotation.y = -effRot * (Math.PI / 2);
    }
  }

  // ---------- KAFES ----------

  buildCage(cage, localPos) {
    const custom = this._override(`cage_${cage.type}`);
    if (custom) {
      // Manifestteki "anchor": hayvanın oturacağı yükseklik ve dolaşma sınırları
      const anchor = this.overrides.get(`cage_${cage.type}`).anchor ?? {};
      custom.userData = { ...custom.userData, kind: 'cage', id: cage.id, isCustomLike: true, ...anchor };
      makeCagesTranslucent(custom);
      custom.position.copy(localPos);
      return custom;
    }
    if (cage.type === 'metabolism') return this.buildMetabolismCage(cage, localPos);
    if (cage.type === 'shoebox') return this.buildShoeboxCage(cage, localPos);
    if (cage.type === 'grid_floor') return this.buildGridFloorCage(cage, localPos);

    const group = new THREE.Group();
    group.userData = { kind: 'cage', id: cage.id };

    // Görsel boyut taban alanından türetilir: 800 cm² -> 0,62 birim.
    // Sabit değer, geniş kafeslerin küçük görünmesine yol açıyordu.
    const scale = 0.62 * Math.sqrt((cage.def.floorArea ?? 800) / 800);
    const h = 0.26 * Math.min(1.6, Math.sqrt((cage.def.height ?? 18) / 18));

    const body = new THREE.Mesh(
      new THREE.BoxGeometry(scale, h, scale * 0.78),
      this.materials.cage.clone()
    );
    body.position.y = h / 2;
    body.castShadow = true;
    body.userData = { kind: 'cage', id: cage.id };
    group.add(body);

    // Altlık
    const bedding = new THREE.Mesh(
      new THREE.BoxGeometry(scale * 0.9, 0.06, scale * 0.68),
      this.materials.bedding.clone()
    );
    bedding.position.y = h * 0.55;
    group.add(bedding);

    // Kapak — tipe göre renk/şekil
    const lidColor = {
      standard: 0xa9b6c2, improved: 0x93b39a, microisolator: 0x9fb4cc,
      ivc: 0x6f93bd, metabolism: 0xc2a98f
    }[cage.type] ?? 0xa9b6c2;
    const lid = new THREE.Mesh(
      new THREE.BoxGeometry(scale * 1.02, 0.07, scale * 0.8),
      new THREE.MeshLambertMaterial({ color: lidColor })
    );
    lid.position.y = h + 0.035;
    lid.castShadow = true;
    lid.userData = { kind: 'cage', id: cage.id };
    group.add(lid);

    // IVC hava bağlantısı
    if (cage.type === 'ivc') {
      const pipe = new THREE.Mesh(
        new THREE.CylinderGeometry(0.035, 0.035, 0.22, 6),
        new THREE.MeshLambertMaterial({ color: 0x8fa7bd })
      );
      pipe.position.set(scale * 0.45, h + 0.14, 0);
      group.add(pipe);
    }

    // Hayvanların yerleştirileceği üst yüzey ve yan yana dizilme aralığı —
    // sabit sayı yerine kafes geometrisinden türetilir.
    group.userData.topY = h + 0.07;
    group.userData.spread = scale * 0.31;

    this.applyShadowPolicy(group, 'cage');
    group.position.copy(localPos);
    return group;
  }

  /**
   * Ayakkabı kutusu kafesin prosedürel yedeği (GLB kapalı/eksikse):
   * şeffaf polikarbonat hazne + talaş altlık + tel çubuk kapak + yemlik + eğik su şişesi.
   */
  buildShoeboxCage(cage, localPos) {
    const g = new THREE.Group();
    const tubMat = new THREE.MeshLambertMaterial({
      color: 0xdce7ef, transparent: true, opacity: 0.48, depthWrite: false
    });
    const steelMat = new THREE.MeshLambertMaterial({ color: 0xaeb6be });
    const darkMat = new THREE.MeshLambertMaterial({ color: 0x69717a });
    const foodMat = new THREE.MeshLambertMaterial({ color: 0xb08a55 });
    const bottleMat = new THREE.MeshLambertMaterial({
      color: 0xcde4f2, transparent: true, opacity: 0.65, depthWrite: false
    });

    const add = (geo, mat, x, y, z) => {
      const m = new THREE.Mesh(geo, mat);
      m.position.set(x, y, z);
      m.userData = { kind: 'cage', id: cage.id };
      g.add(m);
      return m;
    };

    // Taban ve hazne (0.62 x 0.38 x 0.21)
    add(new THREE.BoxGeometry(0.6, 0.2, 0.37), tubMat, 0, 0.1, 0);
    add(new THREE.BoxGeometry(0.55, 0.036, 0.32), this.materials.bedding.clone(), 0, 0.025, 0);
    add(new THREE.BoxGeometry(0.62, 0.018, 0.39), new THREE.MeshLambertMaterial({ color: 0xc3d3de }), 0, 0.2, 0);

    // Üst tel çubuk kapak
    for (let i = -2; i <= 2; i++) {
      add(new THREE.BoxGeometry(0.36, 0.01, 0.008), steelMat, 0.11, 0.216, i * 0.07);
    }
    // Gömülü yemlik + pelet yem (-X, +Z)
    add(new THREE.BoxGeometry(0.14, 0.07, 0.15), steelMat, -0.17, 0.18, 0.08);
    add(new THREE.BoxGeometry(0.1, 0.035, 0.12), foodMat, -0.17, 0.2, 0.08);
    // Eğik su şişesi + emzik (-X, -Z)
    const bottle = add(new THREE.CylinderGeometry(0.045, 0.045, 0.19, 8), bottleMat, -0.18, 0.27, -0.09);
    bottle.rotation.z = 0.9;
    const tip = add(new THREE.CylinderGeometry(0.008, 0.008, 0.08, 6), darkMat, -0.25, 0.21, -0.09);
    tip.rotation.z = 0.9;

    g.userData = {
      kind: 'cage', id: cage.id, isCustomLike: true,
      topY: 0.045, spread: 0.16, limitX: 0.18, limitZ: 0.1
    };
    this.applyShadowPolicy(g, 'cage');
    g.position.copy(localPos);
    return g;
  }

  /**
   * Izgara tabanlı sürgülü tepsi kafesin prosedürel yedeği (GLB kapalı/eksikse):
   * çelik iskelet + yükseltilmiş tel ızgara taban + ön kulplu sürgülü atık tepsisi + yemlik + su şişesi.
   */
  buildGridFloorCage(cage, localPos) {
    const g = new THREE.Group();
    const steelMat = new THREE.MeshLambertMaterial({ color: 0xa3abb3 });
    const darkMat = new THREE.MeshLambertMaterial({ color: 0x636c76 });
    const trayMat = new THREE.MeshLambertMaterial({ color: 0x8e99a6 });
    const padMat = new THREE.MeshLambertMaterial({ color: 0xd8d2c5 });
    const panelMat = new THREE.MeshLambertMaterial({
      color: 0xdde6ee, transparent: true, opacity: 0.35, depthWrite: false
    });
    const bottleMat = new THREE.MeshLambertMaterial({
      color: 0xcde4f2, transparent: true, opacity: 0.65, depthWrite: false
    });

    const add = (geo, mat, x, y, z) => {
      const m = new THREE.Mesh(geo, mat);
      m.position.set(x, y, z);
      m.userData = { kind: 'cage', id: cage.id };
      g.add(m);
      return m;
    };

    // 4 köşe dikme ve yan paneller
    for (const sx of [-0.29, 0.29]) {
      for (const sz of [-0.175, 0.175]) {
        add(new THREE.BoxGeometry(0.025, 0.31, 0.025), steelMat, sx, 0.155, sz);
      }
    }
    add(new THREE.BoxGeometry(0.58, 0.21, 0.01), panelMat, 0, 0.2, -0.175);
    add(new THREE.BoxGeometry(0.58, 0.21, 0.01), panelMat, 0, 0.2, 0.175);

    // Yükseltilmiş tel ızgara taban
    for (let i = -3; i <= 3; i++) {
      add(new THREE.BoxGeometry(0.57, 0.008, 0.009), darkMat, 0, 0.098, i * 0.048);
    }
    // Sürgülü atık tepsisi + ped + ön kulp (-X)
    add(new THREE.BoxGeometry(0.58, 0.036, 0.33), trayMat, -0.03, 0.024, 0);
    add(new THREE.BoxGeometry(0.52, 0.01, 0.28), padMat, -0.03, 0.044, 0);
    add(new THREE.BoxGeometry(0.02, 0.016, 0.16), darkMat, -0.34, 0.035, 0);

    // Üst tel çubuklar, yan yemlik, eğik su şişesi
    for (let i = -2; i <= 2; i++) {
      add(new THREE.BoxGeometry(0.56, 0.008, 0.008), steelMat, 0, 0.31, i * 0.068);
    }
    add(new THREE.BoxGeometry(0.11, 0.1, 0.13), steelMat, -0.23, 0.25, 0.09);
    add(new THREE.BoxGeometry(0.08, 0.035, 0.1), new THREE.MeshLambertMaterial({ color: 0xb08a55 }), -0.23, 0.29, 0.09);
    const bottle = add(new THREE.CylinderGeometry(0.042, 0.042, 0.18, 8), bottleMat, -0.22, 0.37, -0.09);
    bottle.rotation.z = 0.88;

    g.userData = {
      kind: 'cage', id: cage.id, isCustomLike: true,
      topY: 0.105, spread: 0.16, limitX: 0.18, limitZ: 0.1
    };
    this.applyShadowPolicy(g, 'cage');
    g.position.copy(localPos);
    return g;
  }

  /**
   * Metabolizma kafesinin prosedürel yedeği (GLB yüklenemezse):
   * sehpa + huni + silindirik hazne + kubbe kapak + yemlik + su şişesi.
   * Ölçüler Blender modeliyle aynı oranlardadır (tools/metabolizma_kafesi_modeli.py).
   */
  buildMetabolismCage(cage, localPos) {
    const k = 0.85 / 0.7;               // gerçek ölçek → oyun ölçeği
    const g = new THREE.Group();
    const steel = new THREE.MeshLambertMaterial({ color: 0xa3abb3 });
    const psu = new THREE.MeshLambertMaterial({
      color: 0xe0bf78, transparent: true, opacity: 0.45, depthWrite: false
    });
    const add = (geo, mat, x, y, z) => {
      const m = new THREE.Mesh(geo, mat);
      m.position.set(x * k, y * k, z * k);
      m.scale.setScalar(k);
      m.castShadow = true;
      m.userData = { kind: 'cage', id: cage.id };
      g.add(m);
      return m;
    };
    for (const sx of [-0.15, 0.15]) for (const sz of [-0.15, 0.15]) {
      add(new THREE.BoxGeometry(0.02, 0.36, 0.02), steel, sx, 0.18, sz);
    }
    add(new THREE.BoxGeometry(0.32, 0.012, 0.32), steel, 0, 0.36, 0);
    add(new THREE.CylinderGeometry(0.125, 0.022, 0.14, 12, 1, true), psu, 0, 0.36, 0);
    add(new THREE.CylinderGeometry(0.014, 0.014, 0.15, 8), psu, 0, 0.13, 0);
    add(new THREE.CylinderGeometry(0.12, 0.12, 0.21, 16, 1, true), psu, 0, 0.535, 0);
    add(new THREE.CylinderGeometry(0.118, 0.118, 0.006, 16), steel, 0, 0.433, 0);
    const lid = add(new THREE.SphereGeometry(0.13, 14, 6, 0, Math.PI * 2, 0, Math.PI / 2), steel, 0, 0.644, 0);
    lid.scale.set(k, k * 0.32, k);
    add(new THREE.BoxGeometry(0.09, 0.09, 0.08), steel, 0.2, 0.47, 0);
    const bottle = add(new THREE.CylinderGeometry(0.038, 0.038, 0.2, 10),
      new THREE.MeshLambertMaterial({ color: 0xe6c98a }), -0.195, 0.59, 0);
    bottle.rotation.z = -0.75;
    g.userData = {
      kind: 'cage', id: cage.id,
      topY: 0.44 * k, spread: 0.12 * k, limitX: 0.06 * k, limitZ: 0.06 * k,
      animalScale: 0.45
    };
    this.applyShadowPolicy(g, 'cage');
    g.position.copy(localPos);
    return g;
  }

  /**
   * Yazılı tabela (canvas dokusu). Oda üstüne asılır ve odada barındırılan
   * türü gösterir (Bölüm 3, s. 51).
   */
  _drawSign(canvas, text, accent) {
    const w = canvas.width;
    const h = canvas.height;
    const k = w / 512;
    const ctx = canvas.getContext('2d');

    ctx.fillStyle = '#f7f9fb';
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = `#${new THREE.Color(accent).getHexString()}`;
    ctx.fillRect(0, 0, w, Math.round(14 * k));

    ctx.fillStyle = '#23303f';
    ctx.font = `bold ${Math.round(54 * k)}px "Segoe UI", system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    // Uzun adlar tabelaya sığsın
    let label = text;
    const maxW = 470 * k;
    while (ctx.measureText(label).width > maxW && label.length > 4) {
      label = label.slice(0, -2);
    }
    if (label !== text) label += '…';
    ctx.fillText(label, w / 2, Math.round(74 * k));
  }

  buildSign(text, accent = 0x4a7fb5) {
    const canvas = document.createElement('canvas');
    canvas.width = this.quality?.preset.signWidth ?? 512;
    canvas.height = this.quality?.preset.signHeight ?? 128;
    this._drawSign(canvas, text, accent);

    const texture = new THREE.CanvasTexture(canvas);
    texture.anisotropy = this.quality?.preset.anisotropy ?? 4;
    const mesh = new THREE.Mesh(
      new THREE.PlaneGeometry(0.95, 0.24),
      new THREE.MeshBasicMaterial({ map: texture, transparent: true })
    );
    mesh.userData.canvas = canvas;
    mesh.userData.accent = accent;
    return mesh;
  }

  /** Var olan bir tabelanın yazısını değiştirir (oda türü atandığında). */
  updateSign(sign, text) {
    if (!sign?.userData?.canvas) return;
    if (sign.userData.text === text) return;
    sign.userData.text = text;
    this._drawSign(sign.userData.canvas, text, sign.userData.accent);
    sign.material.map.needsUpdate = true;
  }

  /**
   * Kafes rafı: tüm barındırma odaları (tavşan hariç) için 5 katlı ve raylı
   * paslanmaz çelik kafes rafı üretir (bkz. rackLayout.js).
   * (Kitap raf ve kafes taşıyıcılarını tesis ekipmanı sayar — Bölüm 8, s. 175.)
   */
  buildRack() {
    return this.buildRailedRack();
  }

  /**
   * Açık kafes rafı iskeleti (jenerik küvet içermez; içine gerçek
   * cage_shoebox.glb / cage_grid_floor.glb ve diğer kafes modelleri konur).
   */
  buildOpenRack() {
    return this.buildRailedRack();
  }

  _getRailedRackAssets() {
    if (this._railedRackAssets) return this._railedRackAssets;
    const post = 0.036;
    const sharedGeo = (g) => { g.userData.shared = true; return g; };
    const sharedMat = (m) => { m.userData.shared = true; return m; };

    const frameMat = sharedMat(new THREE.MeshLambertMaterial({ color: 0xbac4ce }));
    const railMat = sharedMat(new THREE.MeshLambertMaterial({ color: 0x566270 }));
    const deckMat = sharedMat(new THREE.MeshLambertMaterial({ color: 0x9aa5b0 }));
    const wheelMat = sharedMat(new THREE.MeshLambertMaterial({ color: 0x9e2b2b }));
    const forkMat = sharedMat(new THREE.MeshLambertMaterial({ color: 0x4b5560 }));

    this._railedRackAssets = {
      post,
      frameMat,
      railMat,
      deckMat,
      wheelMat,
      forkMat,
      postGeo: sharedGeo(new THREE.BoxGeometry(post, RACK_H - 0.08, post)),
      centerPostGeo: sharedGeo(new THREE.BoxGeometry(post * 0.8, RACK_H - 0.08, post * 0.8)),
      chassisXGeo: sharedGeo(new THREE.BoxGeometry(RACK_W - 0.04, 0.026, 0.026)),
      chassisZGeo: sharedGeo(new THREE.BoxGeometry(0.026, 0.026, RACK_D - 0.04)),
      beamGeo: sharedGeo(new THREE.BoxGeometry(RACK_W - 0.04, 0.022, 0.024)),
      backStopGeo: sharedGeo(new THREE.BoxGeometry(RACK_W - 0.04, 0.016, 0.012)),
      frontLipGeo: sharedGeo(new THREE.BoxGeometry(RACK_W - 0.04, 0.014, 0.01)),
      deckGeo: sharedGeo(new THREE.BoxGeometry(RACK_W - 0.05, 0.008, RACK_D - 0.09)),
      railGeo: sharedGeo(new THREE.BoxGeometry(0.014, 0.016, RACK_D - 0.06)),
      wheelGeo: sharedGeo(new THREE.CylinderGeometry(0.048, 0.048, 0.028, 8)),
      forkGeo: sharedGeo(new THREE.BoxGeometry(0.048, 0.04, 0.048))
    };
    return this._railedRackAssets;
  }

  /**
   * Raylı ve 5 katlı paslanmaz çelik kafes rafı:
   * - 4 köşe + 2 orta destek dikmesi
   * - Her katta ön/arka yatay kiriş, arka durdurma çubuğu ve ince taşıyıcı tabla
   * - Her katta önden arkaya uzanan (RACK_COLS + 1) koyu çelik sürgü rayı
   *   (ray üst yüzeyi tam SHELF_Y[kat] seviyesindedir; kafesler rayın üstüne oturur)
   */
  buildRailedRack() {
    const a = this._getRailedRackAssets();
    const g = new THREE.Group();
    const halfX = RACK_W / 2 - a.post;
    const halfZ = RACK_D / 2 - a.post;
    const postCenterY = 0.08 + (RACK_H - 0.08) / 2;

    // 4 köşe dikme + 2 orta dikme
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        const leg = new THREE.Mesh(a.postGeo, a.frameMat);
        leg.position.set(sx * halfX, postCenterY, sz * halfZ);
        g.add(leg);
      }
    }
    for (const sz of [-1, 1]) {
      const mid = new THREE.Mesh(a.centerPostGeo, a.frameMat);
      mid.position.set(0, postCenterY, sz * halfZ);
      g.add(mid);
    }

    // Alt şasi çapraz kirişleri
    for (const sz of [-1, 1]) {
      const cx = new THREE.Mesh(a.chassisXGeo, a.frameMat);
      cx.position.set(0, 0.085, sz * halfZ);
      g.add(cx);
    }
    for (const sx of [-1, 1]) {
      const cz = new THREE.Mesh(a.chassisZGeo, a.frameMat);
      cz.position.set(sx * halfX, 0.085, 0);
      g.add(cz);
    }

    // 5 raylı kat
    const railsStartX = -(SLOT_PITCH * RACK_COLS) / 2;
    SHELF_Y.forEach((y) => {
      // Ön ve arka taşıyıcı kirişler
      for (const sz of [-1, 1]) {
        const beam = new THREE.Mesh(a.beamGeo, a.frameMat);
        beam.position.set(0, y - 0.02, sz * halfZ);
        g.add(beam);
      }
      // Arka durdurma çubuğu (raf Math.PI döndürüldüğünde duvara bakan -Z tarafı)
      const backStop = new THREE.Mesh(a.backStopGeo, a.railMat);
      backStop.position.set(0, y + 0.016, -(halfZ - 0.01));
      g.add(backStop);
      // Ön ray kenar çıtası (+Z ön yüz)
      const frontLip = new THREE.Mesh(a.frontLipGeo, a.railMat);
      frontLip.position.set(0, y - 0.01, halfZ + 0.008);
      g.add(frontLip);
      // İnce alt tabla
      const deck = new THREE.Mesh(a.deckGeo, a.deckMat);
      deck.position.set(0, y - 0.014, 0);
      g.add(deck);
      // Önden arkaya sürgü rayları (üst yüzeyi tam y = SHELF_Y[kat])
      for (let i = 0; i <= RACK_COLS; i++) {
        const rail = new THREE.Mesh(a.railGeo, a.railMat);
        rail.position.set(railsStartX + i * SLOT_PITCH, y - 0.008, 0);
        g.add(rail);
      }
    });

    // 4 tekerlek ve maşa plakaları
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        const fork = new THREE.Mesh(a.forkGeo, a.forkMat);
        fork.position.set(sx * halfX, 0.068, sz * halfZ);
        g.add(fork);
        const wheel = new THREE.Mesh(a.wheelGeo, a.wheelMat);
        wheel.rotation.z = Math.PI / 2;
        wheel.position.set(sx * halfX, 0.048, sz * halfZ);
        g.add(wheel);
      }
    }

    this.applyShadowPolicy(g, 'rack');
    return g;
  }

  /** Etik kurul üye GLB modellerini sessizce yükler (opsiyonel). */
  async loadEthicsMembers(baseUrl = import.meta.env?.BASE_URL ?? '/') {
    if (typeof location !== 'undefined' && location.protocol === 'file:') return [];
    const loaded = [];
    await Promise.all(BOARD_MEMBERS.map(async (m) => {
      const key = `ethics_member_${m.id}`;
      if (this.overrides.has(key)) return;
      const url = `${baseUrl}models/${key}.glb`.replace(/([^:]\/)\/+/g, '$1');
      try {
        await this.loadGLTF(key, url, { fitHeight: 1.38 });
        loaded.push(key);
      } catch { /* prosedürel yedeğe düşülür */ }
    }));
    return loaded;
  }

  /** Toplantı Salonunda oturan tek bir HADYEK üyesi üretir. */
  buildBoardMember(def) {
    const custom = this._override(`ethics_member_${def.id}`);
    if (custom) {
      this.applyShadowPolicy(custom, 'animal');
      return custom;
    }
    const g = new THREE.Group();
    const body = new THREE.Mesh(
      new THREE.BoxGeometry(0.42, 0.56, 0.26),
      new THREE.MeshLambertMaterial({ color: def.color })
    );
    body.position.set(0, 0.72, 0.02);
    const head = new THREE.Mesh(
      new THREE.IcosahedronGeometry(0.14, 0),
      new THREE.MeshLambertMaterial({ color: 0xe0b894, flatShading: true })
    );
    head.position.set(0, 1.16, 0.02);
    head.name = `Uye_${def.id}_Bas`;
    g.add(body, head);
    this.applyShadowPolicy(g, 'animal');
    return g;
  }

  // ---------- HAYVAN ----------

  buildAnimal(animal) {
    const custom = this._override(`animal_${animal.species}`);
    if (custom) return custom;

    const sp = getSpecies(animal.species);
    const s = sp.scale;
    const group = new THREE.Group();
    group.userData = { kind: 'animal', id: animal.id };

    const color = new THREE.Color(sp.color);
    if (animal.genetics !== 'wildtype') color.offsetHSL(0.45, 0.15, -0.05);
    const mat = new THREE.MeshLambertMaterial({ color, flatShading: true });

    // Gövde — düşük poligonlu kapsül benzeri
    const body = new THREE.Mesh(new THREE.SphereGeometry(s * 0.5, 7, 5), mat);
    body.scale.set(1.5, 0.85, 0.9);
    body.position.y = s * 0.5;
    body.castShadow = true;
    group.add(body);

    // Baş
    const head = new THREE.Mesh(new THREE.SphereGeometry(s * 0.3, 6, 5), mat);
    head.position.set(s * 0.65, s * 0.55, 0);
    head.castShadow = true;
    group.add(head);

    // Kulaklar
    const earGeo = new THREE.CircleGeometry(s * 0.17, 6);
    const earMat = new THREE.MeshLambertMaterial({
      color: color.clone().offsetHSL(0, 0, -0.08), side: THREE.DoubleSide
    });
    for (const side of [-1, 1]) {
      const ear = new THREE.Mesh(earGeo, earMat);
      ear.position.set(s * 0.6, s * 0.78, side * s * 0.2);
      ear.rotation.y = Math.PI / 2;
      group.add(ear);
    }

    // Bacaklar — siluetin okunabilirliğini artırır
    const legGeo = new THREE.CylinderGeometry(s * 0.07, s * 0.06, s * 0.3, 4);
    const legMat = new THREE.MeshLambertMaterial({
      color: color.clone().offsetHSL(0, 0, -0.12), flatShading: true
    });
    for (const [lx, lz] of [[0.35, 0.28], [0.35, -0.28], [-0.35, 0.28], [-0.35, -0.28]]) {
      const leg = new THREE.Mesh(legGeo, legMat);
      leg.position.set(s * lx, s * 0.15, s * lz);
      leg.castShadow = true;
      group.add(leg);
    }

    // Burun ucu
    const snout = new THREE.Mesh(
      new THREE.SphereGeometry(s * 0.09, 5, 4),
      new THREE.MeshLambertMaterial({ color: 0xd8a8a4 })
    );
    snout.position.set(s * 0.88, s * 0.46, 0);
    group.add(snout);

    // Kuyruk (tavşan hariç uzun)
    const tailLen = animal.species === 'rabbit' ? s * 0.2 : s * 1.1;
    const tail = new THREE.Mesh(
      new THREE.CylinderGeometry(s * 0.05, s * 0.03, tailLen, 4),
      new THREE.MeshLambertMaterial({ color: 0xd8b8b0 })
    );
    tail.rotation.z = Math.PI / 2.2;
    tail.position.set(-s * 0.75, s * 0.45, 0);
    group.add(tail);

    this.applyShadowPolicy(group, 'animal');
    return group;
  }

  /** Yerleştirme önizlemesi (hayalet) */
  buildGhost(typeId, valid, rotation = 0) {
    const rot = normalizeRotation(rotation);
    const [w, d] = roomDimensions(typeId, rot);
    const mat = new THREE.MeshBasicMaterial({
      color: valid ? 0x5da36f : 0xc1564f,
      transparent: true, opacity: 0.38, depthWrite: false
    });
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, 0.6, d), mat);
    mesh.position.y = 0.3;
    const group = new THREE.Group();
    group.add(mesh);

    const edges = new THREE.LineSegments(
      new THREE.EdgesGeometry(new THREE.BoxGeometry(w, 0.6, d)),
      new THREE.LineBasicMaterial({ color: valid ? 0x2f6a44 : 0x8f3c36 })
    );
    edges.position.y = 0.3;
    group.add(edges);

    // Ön yön işareti (oda yönü)
    const side = ROTATION_SIDES[rot];
    const arrowMat = new THREE.MeshBasicMaterial({
      color: valid ? 0x235232 : 0x702622,
      transparent: true, opacity: 0.85, depthWrite: false
    });
    const marker = new THREE.Mesh(new THREE.ConeGeometry(0.28, 0.55, 3), arrowMat);
    if (side === 'south') {
      marker.position.set(0, 0.34, d / 2 + 0.3);
      marker.rotation.x = Math.PI / 2;
    } else if (side === 'north') {
      marker.position.set(0, 0.34, -d / 2 - 0.3);
      marker.rotation.x = -Math.PI / 2;
    } else if (side === 'east') {
      marker.position.set(w / 2 + 0.3, 0.34, 0);
      marker.rotation.z = -Math.PI / 2;
    } else {
      marker.position.set(-w / 2 - 0.3, 0.34, 0);
      marker.rotation.z = Math.PI / 2;
    }
    group.add(marker);
    return group;
  }

  /**
   * Koridor karosu: 1x1 zemin + yön şeridi (Bölüm 3, s. 49-51).
   */
  buildCorridor(tile) {
    const def = getCorridorType();
    const group = new THREE.Group();
    group.name = `corridor:${tile.x},${tile.z}`;
    group.userData = { kind: 'corridor', x: tile.x, z: tile.z };
    group.position.set(tile.x + 0.5, 0, tile.z + 0.5);

    const floor = new THREE.Mesh(
      this.geometries.corridorFloorGeo,
      new THREE.MeshLambertMaterial({ color: def.color })
    );
    floor.position.y = 0.04;
    floor.receiveShadow = this.quality?.preset.shadows ?? true;
    floor.userData = { ...group.userData, baseCastShadow: false, baseReceiveShadow: true };
    group.add(floor);

    // Zemin şeridi: koridorun yönünü belli eden ince bant
    const stripe = new THREE.Mesh(
      this.geometries.corridorStripeGeo,
      this.materials.corridorStripe
    );
    stripe.position.y = 0.085;
    group.add(stripe);
    return group;
  }

  buildCorridorGhost(valid) {
    const def = getCorridorType();
    const group = new THREE.Group();
    const mesh = new THREE.Mesh(
      new THREE.BoxGeometry(0.98, 0.2, 0.98),
      new THREE.MeshBasicMaterial({
        color: valid ? def.color : 0xc1564f,
        transparent: true, opacity: 0.55, depthWrite: false
      })
    );
    mesh.position.y = 0.1;
    group.add(mesh);
    return group;
  }

  /** Seçim çerçevesi */
  buildSelection(room) {
    const geo = new THREE.EdgesGeometry(new THREE.BoxGeometry(room.w, 1.8, room.d));
    const line = new THREE.LineSegments(geo, new THREE.LineBasicMaterial({ color: 0x4a7fb5 }));
    line.position.set(room.x + room.w / 2, 0.9, room.z + room.d / 2);
    return line;
  }
}

/**
 * Raf modelindeki polikarbonat kafes gövdelerini yarı saydam yapar; aksi
 * halde gözde yaşayan hayvan kutunun içinde görünmez kalır. Malzemeler klonlar
 * arasında paylaşıldığı için bir kez uygulanır.
 */
function makeCagesTranslucent(root) {
  root.traverse((o) => {
    const mats = Array.isArray(o.material) ? o.material : (o.material ? [o.material] : []);
    for (const m of mats) {
      if (!/polikarbonat/i.test(m.name ?? '') || m.userData.__translucent) continue;
      m.transparent = true;
      m.opacity = 0.42;
      m.depthWrite = false;
      m.userData.__translucent = true;
    }
  });
}
