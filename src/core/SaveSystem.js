import { GameState } from './GameState.js';
import { getIdCounter, setIdCounter, syncIdCounterFromIds } from './RNG.js';
import { Room, normalizeRotation, roomDimensions } from '../entities/Room.js';
import { Cage } from '../entities/Cage.js';
import { Animal } from '../entities/Animal.js';
import { StaffMember } from '../entities/StaffMember.js';
import { ResearchProject } from '../entities/ResearchProject.js';
import { CertificationCourse } from '../entities/CertificationCourse.js';

export const SAVE_VERSION = 1;
export const SAVE_STORAGE_KEY = 'dhbs_save_v1';

const SCALAR_KEYS = [
  'money', 'animalWelfare', 'biosecurity', 'ethics',
  'scientificReputation', 'staffMorale', 'facilityLevel',
  'day', 'hasOperatingLicense', 'hasWelfareUnit', 'hadyekEstablished',
  'hygiene', 'colonyStatus', 'biosafetyLevel', 'gameOver'
];

function clonePlain(v) {
  return JSON.parse(JSON.stringify(v));
}

function hydrate(Cls, raw) {
  const inst = Object.create(Cls.prototype);
  Object.assign(inst, clonePlain(raw));
  return inst;
}

function resolveStorage(storage) {
  if (storage) return storage;
  try {
    return typeof globalThis !== 'undefined' && globalThis.localStorage
      ? globalThis.localStorage
      : null;
  } catch {
    return null;
  }
}

/**
 * Oyun durumunu ve sistem sayaçlarını düz JSON uyumlu bir anlık görüntüye çevirir.
 */
export function createSnapshot(game, meta = {}) {
  const st = game.state;
  const sys = game.systems;

  const stateData = {};
  for (const key of SCALAR_KEYS) stateData[key] = st[key];
  stateData.unlockedSpecies = [...st.unlockedSpecies];
  stateData.unlockedTech = [...st.unlockedTech];
  stateData.rooms = clonePlain(st.rooms);
  stateData.corridors = clonePlain(st.corridors);
  stateData.cages = clonePlain(st.cages);
  stateData.animals = clonePlain(st.animals);
  stateData.staff = clonePlain(st.staff);
  stateData.applications = clonePlain(st.applications);
  stateData.projects = clonePlain(st.projects);
  stateData.courses = clonePlain(st.courses);
  stateData.ledger = clonePlain(st.ledger);
  stateData.dailyHistory = clonePlain(st.dailyHistory);
  stateData.log = clonePlain(st.log);
  stateData.quizResults = clonePlain(st.quizResults);

  return {
    version: SAVE_VERSION,
    savedAt: Date.now(),
    meta: clonePlain(meta ?? {}),
    idCounter: getIdCounter(),
    rng: { seed: game.rng.seed, _s: game.rng._s },
    state: stateData,
    systems: {
      staff: { candidates: clonePlain(sys.staff.candidates) },
      economy: {
        foodPriceIndex: sys.economy.foodPriceIndex,
        energyPriceIndex: sys.economy.energyPriceIndex
      },
      biosecurity: {
        pestPressure: sys.biosecurity.pestPressure,
        wasteBacklog: sys.biosecurity.wasteBacklog
      },
      genetics: {
        genotypingBacklog: sys.genetics.genotypingBacklog
      },
      certification: {
        totalCertified: sys.certification.totalCertified,
        totalFailed: sys.certification.totalFailed
      },
      ethics: {
        decisionHistory: clonePlain(sys.ethics.decisionHistory),
        lateDecisions: sys.ethics.lateDecisions
      },
      scoring: {
        welfareSamples: clonePlain(sys.scoring.welfareSamples),
        ethicsSamples: clonePlain(sys.scoring.ethicsSamples)
      },
      events: {
        cooldown: sys.events.cooldown,
        history: clonePlain(sys.events.history)
      },
      meeting: {
        history: clonePlain(sys.meeting.history)
      }
    }
  };
}

/** Kayıt verisinin temel şema ve sürüm geçerliliğini denetler. */
export function validateSnapshot(data) {
  return Boolean(
    data &&
    typeof data === 'object' &&
    data.version === SAVE_VERSION &&
    data.state &&
    typeof data.state === 'object' &&
    typeof data.state.day === 'number' &&
    Number.isFinite(data.state.day) &&
    Array.isArray(data.state.rooms) &&
    Array.isArray(data.state.cages) &&
    Array.isArray(data.state.animals)
  );
}

/**
 * Kayıt anlık görüntüsünü mevcut Game örneğine yerinde (in-place) yükler.
 * `game.state` referansı korunur; tüm sistem ve UI bağlantıları bozulmaz.
 */
export function loadSnapshot(game, data) {
  if (!validateSnapshot(data)) {
    return { ok: false, reason: 'Geçersiz veya uyumsuz kayıt dosyası.' };
  }

  const defaults = new GameState();
  const st = game.state;
  const src = data.state;

  for (const key of SCALAR_KEYS) {
    st[key] = src[key] !== undefined ? src[key] : defaults[key];
  }

  st.unlockedSpecies = new Set(Array.isArray(src.unlockedSpecies) ? src.unlockedSpecies : ['mouse']);
  st.unlockedTech = new Set(Array.isArray(src.unlockedTech) ? src.unlockedTech : ['standard_colony']);

  st.rooms = src.rooms.map((raw) => {
    const r = hydrate(Room, raw);
    r.rotation = normalizeRotation(r.rotation ?? 0);
    [r.w, r.d] = roomDimensions(r.type, r.rotation);
    r.assignedStaff = Array.isArray(r.assignedStaff) ? r.assignedStaff : [];
    return r;
  });
  st.corridors = Array.isArray(src.corridors) ? clonePlain(src.corridors) : [];
  st.cages = src.cages.map((raw) => hydrate(Cage, raw));
  st.animals = src.animals.map((raw) => hydrate(Animal, raw));
  st.staff = Array.isArray(src.staff) ? src.staff.map((raw) => hydrate(StaffMember, raw)) : [];
  st.applications = Array.isArray(src.applications) ? src.applications.map((raw) => hydrate(ResearchProject, raw)) : [];
  st.projects = Array.isArray(src.projects) ? src.projects.map((raw) => hydrate(ResearchProject, raw)) : [];
  st.courses = Array.isArray(src.courses) ? src.courses.map((raw) => hydrate(CertificationCourse, raw)) : [];
  st.ledger = Array.isArray(src.ledger) ? clonePlain(src.ledger) : [];
  st.dailyHistory = Array.isArray(src.dailyHistory) ? clonePlain(src.dailyHistory) : [];
  st.log = Array.isArray(src.log) ? clonePlain(src.log) : [];
  st.quizResults = Array.isArray(src.quizResults) ? clonePlain(src.quizResults) : [];

  if (data.rng && typeof data.rng.seed === 'number' && typeof data.rng._s === 'number') {
    game.rng.seed = data.rng.seed >>> 0;
    game.rng._s = data.rng._s >>> 0;
  }

  const sys = game.systems;
  const savedSys = data.systems ?? {};

  if (Array.isArray(savedSys.staff?.candidates)) {
    sys.staff.candidates = savedSys.staff.candidates.map((raw) => hydrate(StaffMember, raw));
  } else {
    sys.staff.refreshCandidates();
  }
  sys.staff.ensureRequiredRolesInPool();

  // Yeni kimliklerin mevcut kayıtla çakışmaması için idCounter'ı senkronize et
  setIdCounter(Math.max(getIdCounter(), Number(data.idCounter) || 0));
  const ids = [
    ...st.rooms.map((x) => x.id),
    ...st.cages.map((x) => x.id),
    ...st.animals.map((x) => x.id),
    ...st.animals.map((x) => x.lineageId),
    ...st.staff.map((x) => x.id),
    ...st.applications.map((x) => x.id),
    ...st.projects.map((x) => x.id),
    ...st.courses.map((x) => x.id),
    ...sys.staff.candidates.map((x) => x.id)
  ];
  syncIdCounterFromIds(ids);

  sys.economy.foodPriceIndex = savedSys.economy?.foodPriceIndex ?? 1.0;
  sys.economy.energyPriceIndex = savedSys.economy?.energyPriceIndex ?? 1.0;
  sys.biosecurity.pestPressure = savedSys.biosecurity?.pestPressure ?? 10;
  sys.biosecurity.wasteBacklog = savedSys.biosecurity?.wasteBacklog ?? 0;
  sys.genetics.genotypingBacklog = savedSys.genetics?.genotypingBacklog ?? 0;
  sys.certification.totalCertified = savedSys.certification?.totalCertified ?? 0;
  sys.certification.totalFailed = savedSys.certification?.totalFailed ?? 0;
  sys.ethics.decisionHistory = Array.isArray(savedSys.ethics?.decisionHistory)
    ? clonePlain(savedSys.ethics.decisionHistory)
    : [];
  sys.ethics.lateDecisions = savedSys.ethics?.lateDecisions ?? 0;
  sys.scoring.welfareSamples = Array.isArray(savedSys.scoring?.welfareSamples)
    ? clonePlain(savedSys.scoring.welfareSamples)
    : [];
  sys.scoring.ethicsSamples = Array.isArray(savedSys.scoring?.ethicsSamples)
    ? clonePlain(savedSys.scoring.ethicsSamples)
    : [];
  sys.events.pending = null;
  sys.events.cooldown = savedSys.events?.cooldown ?? 0;
  sys.events.history = Array.isArray(savedSys.events?.history)
    ? clonePlain(savedSys.events.history)
    : [];
  sys.disease.activeOutbreak = null;
  sys.meeting.current = null;
  sys.meeting.history = Array.isArray(savedSys.meeting?.history)
    ? clonePlain(savedSys.meeting.history)
    : [];
  sys.report.daily = sys.report.snapshot();
  sys.report.weekly = st.day >= 7 ? sys.report.periodSummary(7) : null;
  sys.report.monthly = st.day >= 30 ? sys.report.periodSummary(30) : null;

  game.time.accumulator = 0;

  return { ok: true, meta: data.meta ? clonePlain(data.meta) : {}, savedAt: data.savedAt ?? null };
}

/**
 * Mevcut Game örneğini başlangıç durumuna (Gün 0, 1.000.000 ₺) sıfırlar.
 */
export function resetGame(game, seed = Date.now() % 1000000) {
  const fresh = new GameState();
  const st = game.state;

  for (const key of Object.keys(fresh)) {
    st[key] = fresh[key];
  }

  game.rng.seed = seed >>> 0;
  game.rng._s = game.rng.seed;

  const sys = game.systems;
  sys.economy.foodPriceIndex = 1.0;
  sys.economy.energyPriceIndex = 1.0;
  sys.economy.today = null;
  sys.biosecurity.pestPressure = 10;
  sys.biosecurity.wasteBacklog = 0;
  sys.genetics.genotypingBacklog = 0;
  sys.certification.totalCertified = 0;
  sys.certification.totalFailed = 0;
  sys.ethics.decisionHistory = [];
  sys.ethics.lateDecisions = 0;
  sys.scoring.welfareSamples = [];
  sys.scoring.ethicsSamples = [];
  sys.events.pending = null;
  sys.events.cooldown = 0;
  sys.events.history = [];
  sys.disease.activeOutbreak = null;
  sys.meeting.current = null;
  sys.meeting.history = [];
  sys.report.daily = null;
  sys.report.weekly = null;
  sys.report.monthly = null;
  sys.staff.refreshCandidates();

  game.time.accumulator = 0;
  game.bootstrap();
}

function summarizeSnapshot(snap) {
  const animals = Array.isArray(snap.state.animals)
    ? snap.state.animals.filter((a) => a && a.alive).length
    : 0;
  return {
    day: snap.state.day,
    money: snap.state.money,
    rooms: snap.state.rooms.length,
    animals,
    staff: Array.isArray(snap.state.staff) ? snap.state.staff.length : 0,
    savedAt: snap.savedAt ?? null
  };
}

export function saveToStorage(game, meta = {}, storage = null) {
  const store = resolveStorage(storage);
  if (!store) return { ok: false, reason: 'Tarayıcı depolama alanı kullanılamıyor.' };
  try {
    const snap = createSnapshot(game, meta);
    store.setItem(SAVE_STORAGE_KEY, JSON.stringify(snap));
    return { ok: true, summary: summarizeSnapshot(snap) };
  } catch {
    return { ok: false, reason: 'Kayıt yazılamadı (depolama dolu veya engelli olabilir).' };
  }
}

export function loadFromStorage(game, storage = null) {
  const store = resolveStorage(storage);
  if (!store) return { ok: false, reason: 'Tarayıcı depolama alanı kullanılamıyor.' };
  let raw = null;
  try {
    raw = store.getItem(SAVE_STORAGE_KEY);
  } catch {
    return { ok: false, reason: 'Kayıt okunamadı.' };
  }
  if (!raw) return { ok: false, reason: 'Kayıtlı oyun bulunamadı.' };
  try {
    const parsed = JSON.parse(raw);
    return loadSnapshot(game, parsed);
  } catch {
    return { ok: false, reason: 'Kayıt verisi bozulmuş.' };
  }
}

export function readSaveSummary(storage = null) {
  const store = resolveStorage(storage);
  if (!store) return null;
  try {
    const raw = store.getItem(SAVE_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!validateSnapshot(parsed)) return null;
    return summarizeSnapshot(parsed);
  } catch {
    return null;
  }
}

export function hasSavedGame(storage = null) {
  return Boolean(readSaveSummary(storage));
}

export function clearSavedGame(storage = null) {
  const store = resolveStorage(storage);
  if (!store) return false;
  try {
    store.removeItem(SAVE_STORAGE_KEY);
    return true;
  } catch {
    return false;
  }
}
