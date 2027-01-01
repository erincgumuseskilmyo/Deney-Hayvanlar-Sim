import * as THREE from 'three';
import { pickNextTask, findFacilityPath } from './actorNav.js';

/**
 * TESİSTE DOLAŞAN LOW-POLY ÇALIŞANLAR, KURSİYERLER VE ARAŞTIRMACILAR
 *
 * Orta düzey Android telefonlar düşünülerek paylaşılan geometri/malzeme ile
 * ultra-hafif (~75 üçgen/karakter) ve gölgesiz olarak üretilir.
 */

const UNIT_BOX = new THREE.BoxGeometry(1, 1, 1);
UNIT_BOX.userData.shared = true;
const UNIT_CYL = new THREE.CylinderGeometry(0.5, 0.5, 1, 6);
UNIT_CYL.userData.shared = true;

const matCache = new Map();
function sharedMat(color) {
  let m = matCache.get(color);
  if (!m) {
    m = new THREE.MeshLambertMaterial({ color, flatShading: true });
    m.userData.shared = true;
    matCache.set(color, m);
  }
  return m;
}

const ROLE_COLORS = {
  veterinarian: { body: 0xf4f7fa, legs: 0x3b4d63, hair: 0x3b312a, hat: null },
  caretaker: { body: 0x4f8c66, legs: 0x3c4b42, hair: 0x4a392d, hat: 0x3d7352 },
  vet_technician: { body: 0x4692a6, legs: 0x334752, hair: 0x3b312a, hat: null },
  cleaner: { body: 0x6ea0c8, legs: 0x3a4654, hair: 0x523f32, hat: 0x5282aa },
  technician: { body: 0xd98738, legs: 0x3b434d, hair: 0x382e26, hat: 0xe6b83c },
  biosecurity: { body: 0xe5d87e, legs: 0x444c54, hair: 0x382e26, hat: 0xf0f4f8 },
  administrator: { body: 0x3d5470, legs: 0x2b333d, hair: 0x382e26, hat: null }
};

const TRAINEE_COLORS = [0x6c8eb5, 0xb8766a, 0x7b9e6c, 0x9c7cb5, 0xc99c5b];
const SKIN_COLORS = [0xe6be9a, 0xdcb08a, 0xedd0b4, 0xcf9f78];
const HAIR_COLORS = [0x3b2f26, 0x5c4030, 0x26211e, 0x705136];

const ACTOR_CAPS = {
  low: 10,
  medium: 18,
  high: 28
};

const WALK_SPEED = 1.65; // birim / sn
const FLOOR_Y = 0.12;

export function buildActorMesh(kind, role, variantIndex = 0) {
  const root = new THREE.Group();
  root.userData.kind = 'actor';

  let palette;
  if (kind === 'trainee') {
    palette = {
      body: TRAINEE_COLORS[variantIndex % TRAINEE_COLORS.length],
      legs: 0x3a424d,
      hair: HAIR_COLORS[variantIndex % HAIR_COLORS.length],
      hat: null
    };
  } else if (kind === 'researcher') {
    palette = {
      body: 0xeae6f5,
      legs: 0x454057,
      hair: HAIR_COLORS[(variantIndex + 1) % HAIR_COLORS.length],
      hat: null
    };
  } else {
    palette = ROLE_COLORS[role] ?? ROLE_COLORS.caretaker;
  }

  const skinMat = sharedMat(SKIN_COLORS[variantIndex % SKIN_COLORS.length]);
  const bodyMat = sharedMat(palette.body);
  const legMat = sharedMat(palette.legs);
  const hairMat = sharedMat(palette.hair);

  // Pivot katmanı: oturma/yürüme zıplaması için
  const rig = new THREE.Group();
  root.add(rig);

  // Bacaklar (kalça pivotu y = 0.34)
  const makeLeg = (xOff) => {
    const pivot = new THREE.Group();
    pivot.position.set(xOff, 0.34, 0);
    const mesh = new THREE.Mesh(UNIT_BOX, legMat);
    mesh.scale.set(0.11, 0.34, 0.11);
    mesh.position.y = -0.17;
    pivot.add(mesh);
    rig.add(pivot);
    return pivot;
  };
  const leftLeg = makeLeg(-0.075);
  const rightLeg = makeLeg(0.075);

  // Gövde
  const torso = new THREE.Mesh(UNIT_BOX, bodyMat);
  torso.scale.set(0.28, 0.36, 0.16);
  torso.position.y = 0.52;
  rig.add(torso);

  // Veteriner stetoskop şeridi
  if (kind === 'staff' && role === 'veterinarian') {
    const steth = new THREE.Mesh(UNIT_BOX, sharedMat(0x2f3b4a));
    steth.scale.set(0.14, 0.04, 0.18);
    steth.position.set(0, 0.67, 0.01);
    rig.add(steth);
  }

  // Kafa ve saç / şapka
  const head = new THREE.Mesh(UNIT_BOX, skinMat);
  head.scale.set(0.2, 0.2, 0.2);
  head.position.y = 0.81;
  rig.add(head);

  const hair = new THREE.Mesh(UNIT_BOX, palette.hat ? sharedMat(palette.hat) : hairMat);
  hair.scale.set(0.22, palette.hat ? 0.08 : 0.07, 0.22);
  hair.position.y = 0.91;
  rig.add(hair);
  if (palette.hat) {
    const brim = new THREE.Mesh(UNIT_BOX, sharedMat(palette.hat));
    brim.scale.set(0.2, 0.025, 0.1);
    brim.position.set(0, 0.88, 0.12);
    rig.add(brim);
  }

  // Kollar (omuz pivotu y = 0.66)
  const makeArm = (xOff) => {
    const pivot = new THREE.Group();
    pivot.position.set(xOff, 0.66, 0);
    const mesh = new THREE.Mesh(UNIT_BOX, bodyMat);
    mesh.scale.set(0.09, 0.28, 0.09);
    mesh.position.y = -0.14;
    pivot.add(mesh);
    const hand = new THREE.Mesh(UNIT_BOX, skinMat);
    hand.scale.set(0.08, 0.07, 0.08);
    hand.position.y = -0.29;
    pivot.add(hand);
    rig.add(pivot);
    return pivot;
  };
  const leftArm = makeArm(-0.19);
  const rightArm = makeArm(0.19);

  // Hayvan bakıcısının altlık paketi (yalnız altlık değiştirirken/taşırken görünür)
  let beddingProp = null;
  if (kind === 'staff' && role === 'caretaker') {
    beddingProp = new THREE.Mesh(UNIT_BOX, sharedMat(0xe8dcc0));
    beddingProp.scale.set(0.24, 0.13, 0.18);
    beddingProp.position.set(0, 0.48, 0.2);
    beddingProp.visible = false;
    rig.add(beddingProp);
  }

  // Kursiyer defteri / araştırmacı tepsisi / veteriner not panosu
  let itemProp = null;
  if (kind === 'trainee') {
    itemProp = new THREE.Mesh(UNIT_BOX, sharedMat(0xf4f1e6));
    itemProp.scale.set(0.14, 0.025, 0.18);
    itemProp.position.set(0, 0.46, 0.18);
    itemProp.visible = false;
    rig.add(itemProp);
  } else if (kind === 'researcher' || (kind === 'staff' && role === 'veterinarian')) {
    itemProp = new THREE.Mesh(UNIT_BOX, sharedMat(kind === 'researcher' ? 0x9ccbe0 : 0x5c7f9e));
    itemProp.scale.set(0.13, 0.025, 0.16);
    itemProp.position.set(0.18, 0.46, 0.16);
    itemProp.visible = false;
    rig.add(itemProp);
  }

  // Temizlik personeli mop sapı
  if (kind === 'staff' && role === 'cleaner') {
    const pole = new THREE.Mesh(UNIT_CYL, sharedMat(0x8fa3b5));
    pole.scale.set(0.025, 0.72, 0.025);
    pole.position.set(0.21, 0.38, 0.11);
    pole.rotation.x = 0.22;
    rig.add(pole);
  }

  // İdari personel dosya klasörü
  if (kind === 'staff' && role === 'administrator') {
    const folder = new THREE.Mesh(UNIT_BOX, sharedMat(0xc4b08c));
    folder.scale.set(0.06, 0.18, 0.14);
    folder.position.set(-0.22, 0.44, 0.05);
    rig.add(folder);
  }

  // Teknisyen küçük alet çantası
  if (kind === 'staff' && role === 'technician') {
    const bag = new THREE.Mesh(UNIT_BOX, sharedMat(0x454e59));
    bag.scale.set(0.08, 0.14, 0.18);
    bag.position.set(0.23, 0.32, 0.02);
    rig.add(bag);
  }

  root.userData.rig = { rig, leftLeg, rightLeg, leftArm, rightArm, head, beddingProp, itemProp };
  return root;
}

export class FacilityActors {
  constructor(sceneMgr, state, factory, quality = null) {
    this.sceneMgr = sceneMgr;
    this.state = state;
    this.factory = factory;
    this.quality = quality;
    this.group = new THREE.Group();
    this.group.name = 'actors';
    sceneMgr.scene.add(this.group);

    this.actors = new Map(); // key -> actorState
    this.time = 0;
  }

  _cap() {
    const id = this.quality?.preset?.id ?? 'medium';
    return ACTOR_CAPS[id] ?? 18;
  }

  _desiredActors() {
    const st = this.state;
    const cap = this._cap();
    const list = [];

    // 1. Tüm personel (öncelikli)
    st.staff.forEach((s, i) => {
      list.push({
        key: `staff:${s.id}`,
        kind: 'staff',
        role: s.role,
        species: null,
        variantIndex: i
      });
    });

    // 2. Aktif araştırma projelerinin araştırmacıları
    const runningProjects = st.projects.filter((p) => p.status === 'running');
    runningProjects.forEach((p, i) => {
      if (list.length >= cap) return;
      list.push({
        key: `researcher:${p.id}`,
        kind: 'researcher',
        role: 'researcher',
        species: p.species,
        variantIndex: i
      });
    });

    // 3. Aktif sertifika kursu kursiyerleri (eğitim sınıfı varsa)
    const course = st.courses.find((c) => c.status === 'running' || c.status === 'exam');
    if (course && st.hasRoom('classroom')) {
      const traineeLimit = Math.min(course.studentCount, 8, Math.max(0, cap - list.length));
      for (let i = 0; i < traineeLimit; i++) {
        list.push({
          key: `trainee:${i}`,
          kind: 'trainee',
          role: 'trainee',
          species: null,
          variantIndex: i
        });
      }
    }

    return list.slice(0, cap);
  }

  sync() {
    const desired = this._desiredActors();
    const alive = new Set(desired.map((d) => d.key));

    for (const [key, actor] of this.actors) {
      if (!alive.has(key)) {
        this.group.remove(actor.mesh);
        this.actors.delete(key);
      }
    }

    for (const d of desired) {
      if (this.actors.has(d.key)) {
        this.actors.get(d.key).species = d.species;
        continue;
      }
      const mesh = buildActorMesh(d.kind, d.role, d.variantIndex);
      this.factory?.applyShadowPolicy?.(mesh, 'animal');
      const actor = {
        ...d,
        mesh,
        phase: Math.random() * Math.PI * 2,
        room: null,
        targetRoom: null,
        waypoints: [],
        state: 'act', // 'walk' | 'act'
        pose: 'work',
        task: null,
        lastTask: null,
        timer: 0,
        faceRot: 0,
        carryingBedding: false
      };
      const first = pickNextTask(actor, this.state);
      actor.room = first.room;
      actor.targetRoom = first.room;
      actor.pose = first.pose;
      actor.task = first.task;
      actor.timer = 1 + Math.random() * first.duration;
      actor.faceRot = first.faceRot;
      actor.carryingBedding = first.carryingBedding;
      mesh.position.set(first.x, FLOOR_Y, first.z);
      mesh.rotation.y = first.faceRot;
      this.group.add(mesh);
      this.actors.set(d.key, actor);
    }
  }

  /** Odalar eklendiğinde, yıkıldığında veya döndürüldüğünde yürüyen rotaları tazeler. */
  onLayoutChanged() {
    for (const actor of this.actors.values()) {
      if (actor.room && !this.state.roomById(actor.room.id)) actor.room = null;
      if (actor.targetRoom && !this.state.roomById(actor.targetRoom.id)) {
        actor.targetRoom = null;
        actor.waypoints = [];
        actor.timer = 0;
      }
    }
  }

  applyQuality() {
    for (const actor of this.actors.values()) {
      this.factory?.applyShadowPolicy?.(actor.mesh, 'animal');
    }
    this.sync();
  }

  reload() {
    for (const actor of this.actors.values()) this.group.remove(actor.mesh);
    this.actors.clear();
    this.sync();
  }

  _assignNextTask(actor) {
    const next = pickNextTask(actor, this.state);
    actor.lastTask = actor.task;
    actor.task = next.task;
    actor.targetRoom = next.room;
    actor.pose = next.pose;
    actor.faceRot = next.faceRot;
    actor.timer = next.duration;
    actor.carryingBedding = next.carryingBedding;
    const startPos = { x: actor.mesh.position.x, z: actor.mesh.position.z };
    actor.waypoints = findFacilityPath(this.state, startPos, actor.room, next.room, { x: next.x, z: next.z });
    actor.state = actor.waypoints.length ? 'walk' : 'act';
  }

  _resetPose(r) {
    r.rig.position.y = 0;
    r.leftLeg.rotation.x = 0;
    r.rightLeg.rotation.x = 0;
    r.leftArm.rotation.x = 0;
    r.rightArm.rotation.x = 0;
    r.head.rotation.x = 0;
    r.head.rotation.y = 0;
  }

  update(dt, timeScale = 1) {
    if (!this.actors.size) return;
    if (timeScale <= 0) return;

    this.time += dt;
    const speedScale = timeScale >= 4 ? 2.1 : timeScale >= 2 ? 1.5 : 1.0;
    const farView = (this.sceneMgr?.zoom ?? 10) > 24;

    for (const actor of this.actors.values()) {
      const r = actor.mesh.userData.rig;
      const t = this.time + actor.phase;

      if (actor.state === 'walk') {
        const wp = actor.waypoints[0];
        if (!wp) {
          actor.room = actor.targetRoom;
          actor.state = 'act';
          actor.mesh.rotation.y = actor.faceRot;
          continue;
        }
        const dx = wp.x - actor.mesh.position.x;
        const dz = wp.z - actor.mesh.position.z;
        const dist = Math.hypot(dx, dz);
        const step = WALK_SPEED * speedScale * dt;

        if (dist <= step + 0.04) {
          actor.mesh.position.x = wp.x;
          actor.mesh.position.z = wp.z;
          actor.waypoints.shift();
          if (!actor.waypoints.length) {
            actor.room = actor.targetRoom;
            actor.state = 'act';
            actor.mesh.rotation.y = actor.faceRot;
          }
        } else {
          actor.mesh.position.x += (dx / dist) * step;
          actor.mesh.position.z += (dz / dist) * step;
          actor.mesh.rotation.y = Math.atan2(dx, dz);
        }

        if (r.beddingProp) r.beddingProp.visible = actor.carryingBedding;
        if (r.itemProp) r.itemProp.visible = false;

        if (!farView) {
          const swing = Math.sin(t * 9.5) * 0.55;
          r.rig.position.y = Math.abs(Math.sin(t * 9.5)) * 0.025;
          r.leftLeg.rotation.x = swing;
          r.rightLeg.rotation.x = -swing;
          if (actor.carryingBedding) {
            r.leftArm.rotation.x = -0.75;
            r.rightArm.rotation.x = -0.75;
          } else {
            r.leftArm.rotation.x = -swing * 0.7;
            r.rightArm.rotation.x = swing * 0.7;
          }
          r.head.rotation.x = 0;
          r.head.rotation.y = 0;
        }
        continue;
      }

      // --- Eylem (act) durumu ---
      actor.timer -= dt * speedScale;
      if (actor.timer <= 0) {
        this._assignNextTask(actor);
        continue;
      }

      if (r.beddingProp) r.beddingProp.visible = actor.carryingBedding;
      if (r.itemProp) r.itemProp.visible = actor.pose === 'sit' || actor.pose === 'work_inspect' || actor.pose === 'work_lab';

      if (farView) continue;

      this._resetPose(r);
      if (actor.pose === 'sit') {
        r.rig.position.y = -0.11;
        r.leftLeg.rotation.x = -Math.PI / 2;
        r.rightLeg.rotation.x = -Math.PI / 2;
        r.leftArm.rotation.x = -0.65 + Math.sin(t * 3.5) * 0.08;
        r.rightArm.rotation.x = -0.65 + Math.cos(t * 3.5) * 0.08;
        r.head.rotation.x = 0.14;
      } else if (actor.pose === 'work_cage' || actor.pose === 'work_bedding') {
        r.leftArm.rotation.x = -0.85 + Math.sin(t * 5.0) * 0.25;
        r.rightArm.rotation.x = -0.85 - Math.sin(t * 5.0) * 0.25;
        r.head.rotation.x = 0.22;
      } else if (actor.pose === 'work_inspect') {
        r.leftArm.rotation.x = -0.55;
        r.rightArm.rotation.x = -0.7 + Math.sin(t * 2.5) * 0.12;
        r.head.rotation.y = Math.sin(t * 1.4) * 0.25;
        r.head.rotation.x = 0.18;
      } else if (actor.pose === 'work_lab') {
        r.leftArm.rotation.x = -0.6 + Math.sin(t * 4.2) * 0.15;
        r.rightArm.rotation.x = -0.6 - Math.cos(t * 4.2) * 0.15;
        r.head.rotation.x = 0.25;
      } else if (actor.pose === 'teach') {
        r.rightArm.rotation.x = -0.9 + Math.sin(t * 2.8) * 0.35;
        r.leftArm.rotation.x = -0.25;
        r.head.rotation.y = Math.sin(t * 1.1) * 0.35;
      } else {
        r.leftArm.rotation.x = -0.4 + Math.sin(t * 3.0) * 0.15;
        r.rightArm.rotation.x = -0.4 - Math.sin(t * 3.0) * 0.15;
      }
    }
  }
}
