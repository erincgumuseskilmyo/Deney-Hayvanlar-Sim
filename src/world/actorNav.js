import { roomDoorSpecs } from '../systems/CorridorSystem.js';
import { normalizeRotation } from '../entities/Room.js';
import { effectiveInteriorRotation, oppositeSide, usesRacks, RACK_D } from './rackLayout.js';

/**
 * ÇALIŞAN, KURSİYER VE ARAŞTIRMACI NAVİGASYON / GÖREV PLANLAMA
 *
 * Saf fonksiyonlar (Three.js bağımlılığı yoktur; node:test ile doğrudan test edilir).
 * Oda içi kanonik koordinatlar src/world/RoomEquipment.js yerleşimiyle birebir uyumludur.
 */

const ROOM_SPOTS = {
  administration: [
    { lx: -0.45, lz: 0.06, rot: Math.PI, pose: 'sit', tag: 'desk' },
    { lx: 0.68, lz: -0.52, rot: 0, pose: 'work', tag: 'cabinet' }
  ],
  staff: [
    { lx: -0.7, lz: -0.55, rot: 0, pose: 'sit', tag: 'rest' },
    { lx: -0.35, lz: -0.55, rot: 0, pose: 'sit', tag: 'rest' },
    { lx: 0.72, lz: -0.18, rot: Math.PI, pose: 'work', tag: 'coffee' }
  ],
  changing: [
    { lx: -0.28, lz: -0.35, rot: -Math.PI / 2, pose: 'work', tag: 'locker' },
    { lx: 0.15, lz: 0.45, rot: Math.PI / 2, pose: 'work', tag: 'sink' }
  ],
  utility: [
    { lx: -0.68, lz: 0.25, rot: Math.PI, pose: 'work', tag: 'hvac' },
    { lx: 0.25, lz: 0.18, rot: Math.PI, pose: 'work', tag: 'panel' }
  ],
  food_storage: [
    { lx: -0.78, lz: 0.35, rot: Math.PI, pose: 'work_bedding', tag: 'feed' },
    { lx: 0.84, lz: 0.35, rot: Math.PI, pose: 'work_bedding', tag: 'bedding' }
  ],
  cleaning: [
    { lx: -0.76, lz: 0.28, rot: Math.PI, pose: 'work', tag: 'autoclave' },
    { lx: 0.18, lz: 0.28, rot: Math.PI, pose: 'work', tag: 'washer' },
    { lx: 0.32, lz: 0.36, rot: Math.PI / 2, pose: 'work', tag: 'sink' }
  ],
  waste_store: [
    { lx: -0.12, lz: 0.18, rot: Math.PI, pose: 'work', tag: 'waste' },
    { lx: 0.28, lz: 0.18, rot: Math.PI, pose: 'work', tag: 'waste' }
  ],
  animal: [
    { lx: -0.85, lz: -0.45, rot: Math.PI, pose: 'work_cage', tag: 'cage' },
    { lx: 0.0, lz: -0.45, rot: Math.PI, pose: 'work_inspect', tag: 'cage' },
    { lx: 0.85, lz: -0.45, rot: Math.PI, pose: 'work_cage', tag: 'cage' },
    { lx: 1.15, lz: 0.82, rot: -Math.PI / 2, pose: 'work', tag: 'cart' }
  ],
  ivc: [
    { lx: -0.85, lz: -0.45, rot: Math.PI, pose: 'work_cage', tag: 'cage' },
    { lx: 0.15, lz: -0.45, rot: Math.PI, pose: 'work_inspect', tag: 'cage' },
    { lx: -1.1, lz: 0.88, rot: 0, pose: 'work', tag: 'tower' },
    { lx: 0.82, lz: 0.88, rot: 0, pose: 'work_lab', tag: 'station' }
  ],
  specialized: [
    { lx: -0.7, lz: -0.32, rot: Math.PI, pose: 'work_cage', tag: 'cage' },
    { lx: 0.25, lz: -0.32, rot: Math.PI, pose: 'work_inspect', tag: 'cage' },
    { lx: -1.05, lz: 0.56, rot: 0, pose: 'work', tag: 'cooling' }
  ],
  quarantine: [
    { lx: -0.62, lz: 0.56, rot: 0, pose: 'work_inspect', tag: 'exam' },
    { lx: 0.25, lz: -0.35, rot: Math.PI, pose: 'work_inspect', tag: 'cage' }
  ],
  post_op: [
    { lx: -0.78, lz: 0.18, rot: 0, pose: 'work_inspect', tag: 'recovery' },
    { lx: 0.72, lz: 0.18, rot: 0, pose: 'work', tag: 'meds' }
  ],
  simple_procedure: [
    { lx: -0.52, lz: -0.35, rot: 0, pose: 'work_lab', tag: 'table' },
    { lx: 0.88, lz: -0.05, rot: Math.PI, pose: 'work_lab', tag: 'microscope' }
  ],
  operation: [
    { lx: 0.0, lz: 0.55, rot: Math.PI, pose: 'work_lab', tag: 'surgery' },
    { lx: -0.75, lz: 0.15, rot: Math.PI / 2, pose: 'work_lab', tag: 'anesthesia' },
    { lx: 0.72, lz: -0.55, rot: Math.PI, pose: 'work_inspect', tag: 'monitor' }
  ],
  experimental: [
    { lx: -1.35, lz: 0.52, rot: 0, pose: 'work_lab', tag: 'microscope' },
    { lx: -0.92, lz: 0.52, rot: 0, pose: 'work_lab', tag: 'scale' },
    { lx: 1.15, lz: 0.52, rot: 0, pose: 'sit', tag: 'computer' }
  ],
  genetics: [
    { lx: -1.12, lz: -0.42, rot: Math.PI, pose: 'work_lab', tag: 'pcr' },
    { lx: -0.55, lz: -0.42, rot: Math.PI, pose: 'work_lab', tag: 'gel' },
    { lx: 1.12, lz: -0.42, rot: Math.PI, pose: 'work_lab', tag: 'hood' },
    { lx: 0.72, lz: 0.88, rot: Math.PI, pose: 'sit', tag: 'computer' }
  ],
  meeting_room: [
    { lx: 0.0, lz: 0.82, rot: Math.PI, pose: 'sit', tag: 'table' },
    { lx: 1.24, lz: 0.08, rot: -Math.PI / 2, pose: 'sit', tag: 'table' }
  ],
  classroom: [
    // Öğrenci sıraları (8 koltuk — RoomEquipment.js ile uyumlu)
    { lx: -1.16, lz: 0.36, rot: Math.PI, pose: 'sit', tag: 'desk' },
    { lx: -0.60, lz: 0.36, rot: Math.PI, pose: 'sit', tag: 'desk' },
    { lx: 0.60, lz: 0.36, rot: Math.PI, pose: 'sit', tag: 'desk' },
    { lx: 1.16, lz: 0.36, rot: Math.PI, pose: 'sit', tag: 'desk' },
    { lx: -1.16, lz: 1.12, rot: Math.PI, pose: 'sit', tag: 'desk' },
    { lx: -0.60, lz: 1.12, rot: Math.PI, pose: 'sit', tag: 'desk' },
    { lx: 0.60, lz: 1.12, rot: Math.PI, pose: 'sit', tag: 'desk' },
    { lx: 1.16, lz: 1.12, rot: Math.PI, pose: 'sit', tag: 'desk' },
    // Eğitmen kürsüsü
    { lx: -1.18, lz: -0.62, rot: 0, pose: 'teach', tag: 'lectern' }
  ]
};

/**
 * Oda içi kanonik koordinatı (döndürülmemiş) dünya koordinatına çevirir.
 * Three.js `interior.rotation.y = -rotation * Math.PI / 2` ile birebir uyumludur.
 */
export function roomLocalToWorld(room, lx, lz, rotOverride = null) {
  const rot = normalizeRotation(rotOverride ?? room.rotation ?? 0);
  const theta = -rot * (Math.PI / 2);
  const cos = Math.cos(theta);
  const sin = Math.sin(theta);
  return {
    x: room.x + room.w / 2 + lx * cos + lz * sin,
    z: room.z + room.d / 2 - lx * sin + lz * cos
  };
}

/** Oda içi yerel yönelim açısını dünya yönelim açısına çevirir. */
export function roomLocalRotToWorld(room, localRotY = 0, rotOverride = null) {
  const rot = normalizeRotation(rotOverride ?? room.rotation ?? 0);
  return localRotY - rot * (Math.PI / 2);
}

/**
 * Bir odanın kapısının iç eşik ve dış koridor/çıkış noktasını döndürür.
 */
export function roomDoorWorldPoints(state, room) {
  const door = roomDoorSpecs(state, room)[0];
  const cx = room.x + room.w / 2;
  const cz = room.z + room.d / 2;
  const off = door.offset ?? 0;

  let inX = cx; let inZ = cz;
  let outX = cx; let outZ = cz;
  let outTile = null;

  if (door.side === 'south') {
    inX = cx + off; inZ = room.z + room.d - 0.36;
    outX = cx + off; outZ = room.z + room.d + 0.5;
    outTile = { x: Math.floor(outX), z: room.z + room.d };
  } else if (door.side === 'north') {
    inX = cx + off; inZ = room.z + 0.36;
    outX = cx + off; outZ = room.z - 0.5;
    outTile = { x: Math.floor(outX), z: room.z - 1 };
  } else if (door.side === 'east') {
    inX = room.x + room.w - 0.36; inZ = cz + off;
    outX = room.x + room.w + 0.5; outZ = cz + off;
    outTile = { x: room.x + room.w, z: Math.floor(outZ) };
  } else {
    inX = room.x + 0.36; inZ = cz + off;
    outX = room.x - 0.5; outZ = cz + off;
    outTile = { x: room.x - 1, z: Math.floor(outZ) };
  }

  return {
    door,
    inDoor: { x: inX, z: inZ },
    outDoor: { x: outX, z: outZ },
    outTile: door.toCorridor ? outTile : null
  };
}

function bfsCorridors(state, startTile, goalTile) {
  if (!startTile || !goalTile) return null;
  const tileSet = new Set(state.corridors.map((c) => `${c.x},${c.z}`));
  const startKey = `${startTile.x},${startTile.z}`;
  const goalKey = `${goalTile.x},${goalTile.z}`;
  if (!tileSet.has(startKey) || !tileSet.has(goalKey)) return null;
  if (startKey === goalKey) return [{ x: startTile.x + 0.5, z: startTile.z + 0.5 }];

  const queue = [startTile];
  const parent = new Map([[startKey, null]]);
  const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]];
  let head = 0;

  while (head < queue.length) {
    const cur = queue[head++];
    const curKey = `${cur.x},${cur.z}`;
    if (curKey === goalKey) {
      const rev = [];
      let k = goalKey;
      while (k !== null) {
        const [tx, tz] = k.split(',').map(Number);
        rev.push({ x: tx + 0.5, z: tz + 0.5 });
        k = parent.get(k);
      }
      return simplifyPath(rev.reverse());
    }
    for (const [dx, dz] of dirs) {
      const nx = cur.x + dx;
      const nz = cur.z + dz;
      const nk = `${nx},${nz}`;
      if (!tileSet.has(nk) || parent.has(nk)) continue;
      parent.set(nk, curKey);
      queue.push({ x: nx, z: nz });
    }
  }
  return null;
}

function simplifyPath(points) {
  if (points.length <= 2) return points;
  const out = [points[0]];
  for (let i = 1; i < points.length - 1; i++) {
    const a = out[out.length - 1];
    const b = points[i];
    const c = points[i + 1];
    const dx1 = Math.sign(b.x - a.x);
    const dz1 = Math.sign(b.z - a.z);
    const dx2 = Math.sign(c.x - b.x);
    const dz2 = Math.sign(c.z - b.z);
    if (dx1 !== dx2 || dz1 !== dz2) out.push(b);
  }
  out.push(points[points.length - 1]);
  return out;
}

/**
 * Başlangıç noktasından hedef odaya koridor üzerinden rota üretir.
 * Aynı oda içindeyse doğrudan hedef noktaya yürür.
 */
export function findFacilityPath(state, startPos, fromRoom, toRoom, targetPos) {
  if (!toRoom) return [targetPos];
  if (fromRoom && fromRoom.id === toRoom.id) return [targetPos];

  const toPts = roomDoorWorldPoints(state, toRoom);
  if (!fromRoom) {
    return [toPts.outDoor, toPts.inDoor, targetPos];
  }

  const fromPts = roomDoorWorldPoints(state, fromRoom);
  const corridorWaypoints = bfsCorridors(state, fromPts.outTile, toPts.outTile);
  if (corridorWaypoints) {
    return [fromPts.inDoor, ...corridorWaypoints, toPts.inDoor, targetPos];
  }
  // Koridor henüz döşenmemiş veya bağlantısızsa kapıdan kapıya geç
  return [fromPts.inDoor, fromPts.outDoor, toPts.outDoor, toPts.inDoor, targetPos];
}

function pickFrom(arr, rng) {
  if (!arr.length) return null;
  const r = rng ? rng() : Math.random();
  return arr[Math.min(arr.length - 1, Math.floor(r * arr.length))];
}

function roomsOf(state, types) {
  return state.rooms.filter((r) => types.includes(r.type));
}

function spotInRoom(room, tag, index = 0, rng = Math.random, state = null) {
  const doorSide = state ? roomDoorSpecs(state, room)[0]?.side : null;
  if (tag === 'cage' && doorSide && usesRacks(room)) {
    const rackWall = oppositeSide(doorSide);
    const cx = room.x + room.w / 2;
    const cz = room.z + room.d / 2;
    const standDist = RACK_D + 0.48;
    const randLat = (span) => {
      const lim = Math.max(0, span / 2 - 0.5);
      return lim > 0 ? ((rng ? rng() : Math.random()) * 2 - 1) * lim : 0;
    };
    let x = cx; let z = cz; let faceRot = 0;
    if (rackWall === 'north') {
      x = cx + randLat(room.w);
      z = Math.min(room.z + room.d - 0.65, room.z + standDist);
      faceRot = Math.PI;
    } else if (rackWall === 'south') {
      x = cx + randLat(room.w);
      z = Math.max(room.z + 0.65, room.z + room.d - standDist);
      faceRot = 0;
    } else if (rackWall === 'west') {
      x = Math.min(room.x + room.w - 0.65, room.x + standDist);
      z = cz + randLat(room.d);
      faceRot = -Math.PI / 2;
    } else {
      x = Math.max(room.x + 0.65, room.x + room.w - standDist);
      z = cz + randLat(room.d);
      faceRot = Math.PI / 2;
    }
    return { room, x, z, faceRot, pose: 'work_cage', tag: 'cage' };
  }

  const list = ROOM_SPOTS[room.type] ?? [{ lx: 0, lz: 0, rot: 0, pose: 'work', tag: 'center' }];
  const filtered = tag ? list.filter((s) => s.tag === tag) : list;
  const chosen = filtered.length
    ? (tag === 'desk' && room.type === 'classroom' ? filtered[index % filtered.length] : pickFrom(filtered, rng))
    : pickFrom(list, rng);
  const effRot = doorSide ? effectiveInteriorRotation(room, doorSide) : null;
  const pos = roomLocalToWorld(room, chosen.lx, chosen.lz, effRot);
  return {
    room,
    x: pos.x,
    z: pos.z,
    faceRot: roomLocalRotToWorld(room, chosen.rot, effRot),
    pose: chosen.pose,
    tag: chosen.tag
  };
}

function hasActiveCourse(state) {
  return state.courses.some((c) => c.status === 'running' || c.status === 'exam');
}

function activeCourse(state) {
  return state.courses.find((c) => c.status === 'running' || c.status === 'exam') ?? null;
}

/**
 * Karakterin türüne ve rolüne göre bir sonraki görevi seçer.
 * @returns {{room: object|null, x: number, z: number, faceRot: number, pose: string, task: string, duration: number, carryingBedding: boolean}}
 */
export function pickNextTask(actor, state, rng = Math.random) {
  const housing = roomsOf(state, ['animal', 'ivc', 'specialized', 'quarantine', 'post_op']);
  const coreHousing = roomsOf(state, ['animal', 'ivc', 'specialized']);
  const allRooms = state.rooms;

  if (!allRooms.length) {
    return {
      room: null,
      x: 8 + rng() * 6,
      z: 8 + rng() * 6,
      faceRot: rng() * Math.PI * 2,
      pose: 'work',
      task: 'idle_site',
      duration: 5 + rng() * 4,
      carryingBedding: false
    };
  }

  // ---- Eğitime gelen kursiyerler ----
  if (actor.kind === 'trainee') {
    const course = activeCourse(state);
    const classrooms = roomsOf(state, ['classroom']);
    const inPractice = Boolean(course && course.practiceHoursDone > 4);
    if (inPractice && coreHousing.length && rng() < 0.28) {
      const r = pickFrom(coreHousing, rng);
      const sp = spotInRoom(r, 'cage', actor.variantIndex ?? 0, rng, state);
      return { ...sp, pose: 'work_inspect', task: 'practice_observe', duration: 6 + rng() * 5, carryingBedding: false };
    }
    if (classrooms.length) {
      const r = classrooms[0];
      const sp = spotInRoom(r, 'desk', actor.variantIndex ?? 0, rng, state);
      return { ...sp, pose: 'sit', task: 'study', duration: 9 + rng() * 8, carryingBedding: false };
    }
    const r = pickFrom(allRooms, rng);
    const sp = spotInRoom(r, null, actor.variantIndex ?? 0, rng, state);
    return { ...sp, task: 'study', duration: 6 + rng() * 4, carryingBedding: false };
  }

  // ---- Araştırmacılar ----
  if (actor.kind === 'researcher') {
    const labs = roomsOf(state, ['experimental', 'genetics', 'operation', 'simple_procedure']);
    const projRooms = actor.species
      ? housing.filter((r) => r.species === actor.species)
      : coreHousing;
    if (labs.length && (!projRooms.length || rng() < 0.65)) {
      const r = pickFrom(labs, rng);
      const sp = spotInRoom(r, null, actor.variantIndex ?? 0, rng, state);
      return { ...sp, task: 'research_work', duration: 7 + rng() * 6, carryingBedding: false };
    }
    const r = pickFrom(projRooms.length ? projRooms : (housing.length ? housing : allRooms), rng);
    const sp = spotInRoom(r, 'cage', actor.variantIndex ?? 0, rng, state);
    return { ...sp, pose: 'work_inspect', task: 'observe_study', duration: 6 + rng() * 4, carryingBedding: false };
  }

  // ---- Personel rolleri ----
  const role = actor.role;

  if (role === 'caretaker') {
    const food = roomsOf(state, ['food_storage']);
    const clean = roomsOf(state, ['cleaning', 'waste_store']);
    const rest = roomsOf(state, ['staff']);

    // Altlık aldıysa doğrudan hayvan odasına gidip altlık değiştirsin
    if (actor.lastTask === 'fetch_bedding' && housing.length) {
      const r = pickFrom(housing, rng);
      const sp = spotInRoom(r, 'cage', 0, rng, state);
      return { ...sp, pose: 'work_cage', task: 'change_bedding', duration: 7 + rng() * 5, carryingBedding: true };
    }

    const roll = rng();
    if (food.length && roll < 0.25) {
      const r = pickFrom(food, rng);
      const sp = spotInRoom(r, 'bedding', 0, rng, state);
      return { ...sp, pose: 'work_bedding', task: 'fetch_bedding', duration: 4 + rng() * 3, carryingBedding: true };
    }
    if (housing.length && roll < 0.82) {
      const r = pickFrom(housing, rng);
      const sp = spotInRoom(r, 'cage', 0, rng, state);
      const changing = rng() < 0.5;
      return {
        ...sp,
        pose: changing ? 'work_cage' : 'work_inspect',
        task: changing ? 'change_bedding' : 'check_cage',
        duration: 6 + rng() * 5,
        carryingBedding: changing
      };
    }
    const fallback = clean.length && rng() < 0.7 ? clean : (rest.length ? rest : allRooms);
    const r = pickFrom(fallback, rng);
    const sp = spotInRoom(r, null, 0, rng, state);
    return { ...sp, task: r.type === 'staff' ? 'rest' : 'tidy', duration: 5 + rng() * 4, carryingBedding: false };
  }

  if (role === 'veterinarian') {
    const admin = roomsOf(state, ['administration']);
    const classrooms = roomsOf(state, ['classroom']);
    const care = roomsOf(state, ['animal', 'quarantine', 'post_op', 'operation', 'simple_procedure', 'ivc', 'specialized']);

    if (hasActiveCourse(state) && classrooms.length && rng() < 0.35) {
      const r = classrooms[0];
      const sp = spotInRoom(r, 'lectern', 0, rng, state);
      return { ...sp, pose: 'teach', task: 'teach', duration: 8 + rng() * 6, carryingBedding: false };
    }
    if (admin.length && rng() < 0.45) {
      const r = admin[0];
      const sp = spotInRoom(r, 'desk', 0, rng, state);
      return { ...sp, pose: 'sit', task: 'office_work', duration: 8 + rng() * 7, carryingBedding: false };
    }
    if (care.length) {
      const r = pickFrom(care, rng);
      const sp = spotInRoom(r, r.type === 'quarantine' ? 'exam' : 'cage', 0, rng, state);
      return { ...sp, pose: 'work_inspect', task: 'inspect_animals', duration: 6 + rng() * 5, carryingBedding: false };
    }
  }

  if (role === 'vet_technician') {
    const list = roomsOf(state, ['animal', 'quarantine', 'post_op', 'simple_procedure', 'ivc', 'specialized']);
    const r = pickFrom(list.length ? list : allRooms, rng);
    const sp = spotInRoom(r, null, 0, rng, state);
    return { ...sp, pose: 'work_inspect', task: 'health_check', duration: 6 + rng() * 4, carryingBedding: false };
  }

  if (role === 'cleaner') {
    const list = roomsOf(state, ['cleaning', 'waste_store', 'animal', 'quarantine', 'changing']);
    const r = pickFrom(list.length ? list : allRooms, rng);
    const sp = spotInRoom(r, null, 0, rng, state);
    return { ...sp, pose: 'work', task: 'clean', duration: 6 + rng() * 4, carryingBedding: false };
  }

  if (role === 'technician') {
    const list = roomsOf(state, ['utility', 'ivc', 'genetics', 'cleaning']);
    const r = pickFrom(list.length ? list : allRooms, rng);
    const sp = spotInRoom(r, null, 0, rng, state);
    return { ...sp, pose: 'work', task: 'maintenance', duration: 6 + rng() * 5, carryingBedding: false };
  }

  if (role === 'biosecurity') {
    const list = roomsOf(state, ['changing', 'quarantine', 'waste_store', 'food_storage']);
    const r = pickFrom(list.length ? list : allRooms, rng);
    const sp = spotInRoom(r, null, 0, rng, state);
    return { ...sp, pose: 'work_inspect', task: 'biosecurity_audit', duration: 6 + rng() * 5, carryingBedding: false };
  }

  if (role === 'administrator') {
    const list = roomsOf(state, ['administration', 'meeting_room', 'staff']);
    const r = pickFrom(list.length ? list : allRooms, rng);
    const sp = spotInRoom(r, null, 0, rng, state);
    return { ...sp, pose: r.type === 'staff' || r.type === 'meeting_room' ? 'sit' : sp.pose, task: 'admin_work', duration: 8 + rng() * 6, carryingBedding: false };
  }

  const r = pickFrom(allRooms, rng);
  const sp = spotInRoom(r, null, 0, rng, state);
  return { ...sp, task: 'patrol', duration: 5 + rng() * 4, carryingBedding: false };
}
