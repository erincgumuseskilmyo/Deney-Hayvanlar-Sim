import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { Game } from '../src/core/Game.js';
import { RNG } from '../src/core/RNG.js';
import { GameState } from '../src/core/GameState.js';
import { DAYS_PER_YEAR } from '../src/core/TimeSystem.js';
import {
  saveToStorage, loadFromStorage, readSaveSummary, hasSavedGame,
  clearSavedGame, resetGame, validateSnapshot, loadSnapshot
} from '../src/core/SaveSystem.js';
import { UNIVERSITY_ANNUAL_BUDGET } from '../src/systems/EconomySystem.js';
import { Room } from '../src/entities/Room.js';
import { Animal } from '../src/entities/Animal.js';
import { ResearchProject } from '../src/entities/ResearchProject.js';
import { DECISIONS, HADYEK_REQUIREMENT_LABELS } from '../src/systems/EthicsSystem.js';
import { TOTAL_THEORY_HOURS, TOTAL_PRACTICE_HOURS } from '../src/data/courseModules.js';
import { roomCareFactor, roomDoorSpecs } from '../src/systems/CorridorSystem.js';
import { ROOM_LIST } from '../src/data/rooms.js';
import { EQUIPMENT_BUILDERS, buildRoomEquipment } from '../src/world/RoomEquipment.js';
import { SPECIES } from '../src/data/species.js';
import {
  canonicalRoom, usesRacks, rackCount, oppositeSide,
  rackCountForDoor, rackPlacementsForDoor, slotPlacementOnRack,
  RACK_W, RACK_D, RACK_COLS, RACK_SHELVES
} from '../src/world/rackLayout.js';
import { roomLocalToWorld, findFacilityPath, pickNextTask } from '../src/world/actorNav.js';

/** Test yardımcısı: çalışır durumda küçük bir tesis kurar. */
function buildFacility(game) {
  const { systems, state } = game;
  state.money = 2_000_000;
  const layout = [
    ['animal', 0, 0], ['changing', 5, 0], ['cleaning', 8, 0],
    ['quarantine', 12, 0], ['utility', 16, 0], ['administration', 0, 5],
    ['staff', 4, 5], ['food_storage', 8, 5]
  ];
  for (const [type, x, z] of layout) {
    const res = systems.facility.placeRoom(type, x, z);
    assert.equal(res.ok, true, `${type} yerleştirilemedi: ${res.reason}`);
  }
  // Personel: adaydan bağımsız olarak doğrudan ekle
  const { StaffMember } = require_staff();
  state.staff.push(new StaffMember({ role: 'veterinarian', name: 'Test Vet', skill: 70 }));
  state.staff.push(new StaffMember({ role: 'caretaker', name: 'Test Bakıcı', skill: 65 }));
  state.staff.push(new StaffMember({ role: 'cleaner', name: 'Test Temizlik', skill: 60 }));
  return state.rooms.find((r) => r.type === 'animal');
}

/**
 * Kitaptaki başvuru formunun tüm zorunlu alanları doldurulmuş, bulgusuz başvuru.
 * (Bölüm 2, s. 33-34)
 */
function cleanProject(extra = {}) {
  return new ResearchProject({
    speciesJustification: 'Tür seçimi literatürle uyumlu olarak gerekçelendirilmiştir.',
    housingConditions: 'group_enriched',
    animalSource: 'Kurum bünyesindeki çalışma izinli üretim ünitesi',
    wasteDisposal: 'Tıbbi Atıkların Kontrolü Yönetmeliği kapsamında bertaraf edilecektir.',
    hazards: 'Mikrobiyolojik kontaminasyon riski bulunmamaktadır.',
    animalNumber: 20,
    ...extra
  });
}

let _staffModule;
function require_staff() { return _staffModule; }
_staffModule = await import('../src/entities/StaffMember.js');

test('RNG deterministiktir', () => {
  const a = new RNG(42); const b = new RNG(42);
  const seqA = Array.from({ length: 20 }, () => a.next());
  const seqB = Array.from({ length: 20 }, () => b.next());
  assert.deepEqual(seqA, seqB);
});

test('Sertifika programı 40 saat teori + 40 saat uygulamadır', () => {
  assert.equal(TOTAL_THEORY_HOURS, 40);
  assert.equal(TOTAL_PRACTICE_HOURS, 40);
});

test('GameState istatistikleri 0-100 arasında sınırlanır', () => {
  const st = new GameState();
  st.adjust('ethics', 500);
  assert.equal(st.ethics, 100);
  st.adjust('ethics', -500);
  assert.equal(st.ethics, 0);
  st.money = 100;
  st.adjust('money', -500);
  assert.equal(st.money, -400, 'para sınırlanmaz, negatife düşebilir');
});

test('Oda yerleştirmede çakışma ve bütçe kontrolü çalışır', () => {
  const game = new Game({ seed: 1 });
  const { systems, state } = game;
  state.money = 100000;
  assert.equal(systems.facility.placeRoom('animal', 0, 0).ok, true);
  const overlap = systems.facility.placeRoom('animal', 1, 1);
  assert.equal(overlap.ok, false);
  assert.match(overlap.reason, /çakış/);
  const outside = systems.facility.canPlace('animal', 25, 25);
  assert.equal(outside.ok, false);
  state.money = 100;
  assert.equal(systems.facility.placeRoom('staff', 10, 10).ok, false);
});

test('Çalışma izni koşulları eksikken verilmez, tamamlanınca verilir', () => {
  const game = new Game({ seed: 2 });
  assert.equal(game.systems.facility.applyForLicense().ok, false);
  buildFacility(game);
  const res = game.systems.facility.applyForLicense();
  assert.equal(res.ok, true);
  assert.equal(game.state.hasOperatingLicense, true);
});

test('Koloni kurulur, hayvanlar üretilir ve nüfus artar', () => {
  const game = new Game({ seed: 3 });
  const room = buildFacility(game);
  game.systems.facility.buyCages(room.id, 'shoebox', 8);
  const res = game.systems.facility.foundColony(room.id, 'mouse', 4);
  assert.equal(res.ok, true, res.reason);
  assert.equal(game.state.livingAnimals.length, 12);

  const before = game.state.livingAnimals.length;
  for (let i = 0; i < 200; i++) game.time.tickDay();
  const after = game.state.livingAnimals.length;
  assert.ok(after > before, `nüfus artmalı (önce ${before}, sonra ${after})`);
  assert.ok(game.state.animals.some((a) => a.birthDate > 0), 'yavru doğmuş olmalı');
});

test('Refah, koşullar kötüleştiğinde düşer', () => {
  const game = new Game({ seed: 4 });
  const room = buildFacility(game);
  game.systems.facility.buyCages(room.id, 'shoebox', 8);
  game.systems.facility.foundColony(room.id, 'mouse', 4);
  for (let i = 0; i < 30; i++) game.time.tickDay();
  const goodWelfare = game.state.animalWelfare;

  // Personeli çıkar ve kafesleri kirlet
  game.state.staff.length = 0;
  for (const c of game.state.cages) { c.cleanliness = 0; c.enrichment = 0; }
  for (let i = 0; i < 40; i++) game.time.tickDay();
  assert.ok(game.state.animalWelfare < goodWelfare,
    `refah düşmeli (${goodWelfare} -> ${game.state.animalWelfare})`);
});

test('Etik kurul: replacement mevcutsa ideal karar REJECT olur', () => {
  const game = new Game({ seed: 5 });
  const st = game.state;
  st.hadyekEstablished = true;
  const p = cleanProject({ replacementAvailable: true });
  st.applications.push(p);
  assert.equal(game.systems.ethics.idealDecision(p), DECISIONS.REJECT);

  const ethicsBefore = st.ethics;
  const res = game.systems.ethics.decide(p.id, DECISIONS.APPROVE);
  assert.equal(res.correct, false);
  assert.ok(st.ethics < ethicsBefore, 'yanlış onay etik puanını düşürmeli');
});

test('Etik kurul: temiz başvuruda APPROVE doğrudur ve proje listeye geçer', () => {
  const game = new Game({ seed: 6 });
  const st = game.state;
  st.hadyekEstablished = true;
  const p = cleanProject();
  assert.equal(p.auditFindings().length, 0);
  st.applications.push(p);
  const res = game.systems.ethics.decide(p.id, DECISIONS.APPROVE);
  assert.equal(res.correct, true);
  assert.equal(st.projects.length, 1);
  assert.equal(st.applications.length, 0);
});

test('Sertifika kursu tamamlanır ve CERTIFIED/FAILED üretir', () => {
  const game = new Game({ seed: 7 });
  buildFacility(game);
  // Eğitim sınıfı ileri seviye odadır: önce çalışma izni ve tesis seviyesi 2 gerekir
  assert.equal(game.systems.facility.applyForLicense().ok, true);
  assert.ok(game.state.facilityLevel >= 2, 'izin sonrası tesis seviyesi 2 olmalı');
  assert.equal(game.systems.facility.placeRoom('classroom', 0, 10).ok, true);
  game.state.scientificReputation = 70;
  game.state.animalWelfare = 70;
  const res = game.systems.certification.openCourse(12);
  assert.equal(res.ok, true, res.reason);

  for (let i = 0; i < 25; i++) game.time.tickDay();
  const course = game.state.courses[0];
  assert.equal(course.status, 'finished');
  assert.equal(course.results.certified + course.results.failed, 12);
  assert.ok(course.results.scores.every((s) => s >= 0 && s <= 100));
  assert.ok(course.theoryHoursDone > 39.5 && course.practiceHoursDone > 39.5);
});

test('Salgın kararları farklı sonuçlar üretir', () => {
  const game = new Game({ seed: 8 });
  const room = buildFacility(game);
  game.systems.facility.buyCages(room.id, 'shoebox', 6);
  game.systems.facility.foundColony(room.id, 'mouse', 4);

  game.systems.disease.triggerOutbreak(room);
  const bioBefore = game.state.biosecurity;
  const res = game.systems.disease.resolveOutbreak('continue');
  assert.ok(res.effects.biosecurity < 0);
  assert.ok(game.state.biosecurity < bioBefore, 'müdahale etmemek biyogüvenliği düşürmeli');

  game.systems.disease.triggerOutbreak(room);
  const res2 = game.systems.disease.resolveOutbreak('quarantine');
  assert.equal(room.quarantined, true);
  assert.ok(res2.effects.biosecurity > 0);
});

test('Puanlama beş boyutu birleştirir ve harf notu verir', () => {
  const game = new Game({ seed: 9 });
  const st = game.state;
  st.money = 1_000_000;
  st.animalWelfare = 90; st.ethics = 90; st.biosecurity = 90; st.scientificReputation = 90;
  game.systems.scoring.dailyTick();
  const report = game.systems.scoring.finalReport();
  assert.ok(report.total > 70);
  assert.ok(['S', 'A'].includes(report.grade), `beklenen yüksek not, gelen: ${report.grade}`);

  const bad = new Game({ seed: 10 });
  bad.state.money = 0;
  bad.state.animalWelfare = 10; bad.state.ethics = 10;
  bad.state.biosecurity = 10; bad.state.scientificReputation = 10;
  bad.systems.scoring.dailyTick();
  assert.equal(bad.systems.scoring.grade(), 'D');
});

test('Sadece para biriktirmek yüksek not getirmez', () => {
  const game = new Game({ seed: 11 });
  const st = game.state;
  st.money = 5_000_000;
  st.animalWelfare = 25; st.ethics = 25; st.biosecurity = 25; st.scientificReputation = 25;
  game.systems.scoring.dailyTick();
  const r = game.systems.scoring.finalReport();
  assert.ok(r.total < 55, `zengin ama kötü tesis düşük skor almalı, gelen ${r.total}`);
  assert.ok(['C', 'D'].includes(r.grade));
});

test('Uzun süreli simülasyon hatasız çalışır ve sayısal değerler geçerli kalır', () => {
  const game = new Game({ seed: 12 });
  const room = buildFacility(game);
  game.systems.facility.applyForLicense();
  game.systems.ethics.establishHadyek();
  game.systems.facility.buyCages(room.id, 'shoebox', 10);
  game.systems.facility.foundColony(room.id, 'mouse', 4);

  for (let i = 0; i < 400; i++) {
    game.time.tickDay();
    // Bekleyen modal etkileşimlerini otomatik çöz
    if (game.systems.events.pending) game.systems.events.resolve(0);
    if (game.systems.disease.activeOutbreak) game.systems.disease.resolveOutbreak('vet');
    for (const p of game.state.applications.filter((x) => x.status === 'pending')) {
      game.systems.ethics.decide(p.id, game.systems.ethics.idealDecision(p));
    }
  }

  const st = game.state;
  for (const key of ['animalWelfare', 'biosecurity', 'ethics', 'scientificReputation', 'staffMorale']) {
    assert.ok(Number.isFinite(st[key]), `${key} sayı olmalı`);
    assert.ok(st[key] >= 0 && st[key] <= 100, `${key} 0-100 aralığında olmalı: ${st[key]}`);
  }
  assert.ok(Number.isFinite(st.money));
  assert.ok(st.animals.every((a) => Number.isFinite(a.welfare) && Number.isFinite(a.health)));
  assert.ok(st.dailyHistory.length > 0);
  assert.ok(st.ledger.length > 0);
});

test('Hayvan piyasa değeri statü ve genetiğe göre artar', () => {
  const base = new Animal({ species: 'mouse' });
  const barrier = new Animal({ species: 'mouse', microbiologicalStatus: 'barrier' });
  const ko = new Animal({ species: 'mouse', genetics: 'knockout' });
  assert.ok(barrier.marketValue() > base.marketValue());
  assert.ok(ko.marketValue() > base.marketValue());
});

// ---------------------------------------------------------------------------
// KORİDORLAR (Bölüm 3, s. 49-52)
// ---------------------------------------------------------------------------

test('koridor karosu döşenir, oda üzerine döşenemez ve sökülünce geri kazanım verir', () => {
  const g = new Game({ seed: 7 });
  const { corridors, facility } = g.systems;
  assert.equal(facility.placeRoom('animal', 4, 4).ok, true);

  const inside = corridors.canPlace(4, 4);
  assert.equal(inside.ok, false);

  assert.equal(corridors.place(3, 4).ok, true);
  assert.equal(g.state.corridors.length, 1);
  // Aynı karoya ikinci kez döşenemez
  assert.equal(corridors.place(3, 4).ok, false);
  // Koridorun üzerine oda inşa edilemez
  assert.equal(facility.canPlace('changing', 2, 3).ok, false);

  const before = g.state.money;
  assert.equal(corridors.remove(3, 4).ok, true);
  assert.equal(g.state.corridors.length, 0);
  assert.ok(g.state.money > before);
});

test('koridor odaya değdiği kenardan kapı açar, karşılıklı iki kenar iki kapı eder', () => {
  const g = new Game({ seed: 8 });
  const { corridors, facility } = g.systems;
  const room = facility.placeRoom('animal', 6, 6).room;

  assert.equal(corridors.access(room).connected, false);
  corridors.place(5, 6);
  assert.equal(corridors.access(room).sides.west, true);
  assert.equal(corridors.access(room).connected, true);
  assert.equal(corridors.access(room).twoDoors, false);
  corridors.place(6 + room.w, 6);
  assert.equal(corridors.access(room).sides.east, true);
  assert.equal(corridors.access(room).twoDoors, true);
  assert.equal(corridors.twoDoorRooms().length, 1);
});

test('aynı kenara döşenen ikinci karo ikinci kapı saymaz', () => {
  const g = new Game({ seed: 13 });
  const { corridors, facility } = g.systems;
  const room = facility.placeRoom('animal', 6, 6).room;
  corridors.place(5, 6);
  corridors.place(5, 7);
  assert.equal(corridors.access(room).connected, true);
  assert.equal(corridors.access(room).twoDoors, false);
});

test('köşeden değen koridor karosu odaya kapı açmaz', () => {
  const g = new Game({ seed: 9 });
  const room = g.systems.facility.placeRoom('animal', 6, 6).room;
  g.systems.corridors.place(5, 5); // köşe komşusu
  assert.equal(g.systems.corridors.access(room).connected, false);
});

test('bariyerli yetiştirme teknolojisi iki kapılı oda olmadan açılmaz', () => {
  const g = new Game({ seed: 10 });
  const st = g.state;
  const { facility, corridors } = g.systems;
  st.money = 3000000;
  const room = facility.placeRoom('animal', 6, 6).room;
  facility.placeRoom('changing', 1, 1);
  st.unlockedTech.add('ivc_system');

  const denied = facility.canUnlockTech('barrier_housing');
  assert.equal(denied.ok, false);
  assert.match(denied.reason, /koridor/i);

  corridors.place(5, 6);
  assert.equal(facility.canUnlockTech('barrier_housing').ok, false);
  corridors.place(6 + room.w, 6);
  assert.equal(facility.canUnlockTech('barrier_housing').ok, true);
});

test('koridora bağlanmayan odada bakım kapsamı düşer', () => {
  const g = new Game({ seed: 11 });
  const st = g.state;
  const room = g.systems.facility.placeRoom('animal', 6, 6).room;
  assert.equal(roomCareFactor(st, room), 1);          // hiç koridor yokken ceza yok
  g.systems.corridors.place(0, 0);                    // uzakta bir koridor
  assert.ok(roomCareFactor(st, room) < 1);
  g.systems.corridors.place(5, 6);                    // odaya bitişik
  assert.equal(roomCareFactor(st, room), 1);
});

test('koridorlar biyogüvenlik puanına katkı verir', () => {
  const g = new Game({ seed: 12 });
  const { facility, corridors, biosecurity } = g.systems;
  const room = facility.placeRoom('animal', 6, 6).room;
  const before = biosecurity.computeScore();
  corridors.place(5, 6);
  corridors.place(6 + room.w, 6);
  assert.ok(biosecurity.computeScore() > before);
  assert.ok(corridors.maintenancePerMonth() > 0);
});

test('başlangıç bütçesi 1.000.000 TL olur', () => {
  const st = new GameState();
  assert.equal(st.money, 1_000_000);
});

test('personel alım havuzunda her zaman en az 1 veteriner hekim ve 1 hayvan bakıcısı bulunur', () => {
  const required = ['veterinarian', 'caretaker'];
  const assertPoolHasRequired = (staffSys, ctx) => {
    for (const role of required) {
      assert.ok(
        staffSys.candidates.some((c) => c.role === role),
        `${ctx}: havuzda en az 1 ${role} olmalı`
      );
    }
  };

  for (let seed = 1; seed <= 30; seed++) {
    const g = new Game({ seed });
    assertPoolHasRequired(g.systems.staff, `seed ${seed} başlangıç`);
  }

  const g = new Game({ seed: 42 });
  const staffSys = g.systems.staff;
  const toHire = staffSys.candidates.filter((c) => required.includes(c.role));
  for (const cand of toHire) {
    const res = staffSys.hire(cand.id);
    assert.equal(res.ok, true, res.reason);
  }
  assertPoolHasRequired(staffSys, 'zorunlu adaylar işe alındıktan sonra');

  for (let i = 0; i < 20; i++) {
    staffSys.refreshCandidates();
    assertPoolHasRequired(staffSys, `yenileme ${i + 1}`);
    assert.equal(staffSys.candidates.length, 5);
  }
});

test('oda yönü değiştirme: yerleştirme boyutları ve kurulu odayı döndürme', () => {
  const g = new Game({ seed: 101 });
  const { facility } = g.systems;

  // staff odası varsayılan 3×2; rotation=1 ile 2×3 olmalı
  const res = facility.placeRoom('staff', 5, 5, 1);
  assert.equal(res.ok, true, res.reason);
  const room = res.room;
  assert.equal(room.rotation, 1);
  assert.equal(room.w, 2);
  assert.equal(room.d, 3);

  // 90° döndürünce 3×2 ve rotation=2 olmalı
  const rot = facility.rotateRoom(room.id, 1);
  assert.equal(rot.ok, true, rot.reason);
  assert.equal(room.rotation, 2);
  assert.equal(room.w, 3);
  assert.equal(room.d, 2);

  // Etrafı blokla: döndürme çakışmayı engellemeli
  const blocker = facility.placeRoom('waste_store', 5, 7);
  assert.equal(blocker.ok, true);
  assert.equal(facility.placeRoom('waste_store', 5, 3).ok, true);
  const blocked = facility.rotateRoom(room.id, 1);
  assert.equal(blocked.ok, false);
});

test('roomDoorSpecs: her odanın koridora açılan yalnızca 1 kapısı olur', () => {
  const g = new Game({ seed: 102 });
  const { facility, corridors } = g.systems;
  const room = facility.placeRoom('animal', 6, 6, 2).room;

  // Koridor yokken kapı odanın baktığı yöne (rotation=2 -> north) bakar
  let doors = roomDoorSpecs(g.state, room);
  assert.equal(doors.length, 1);
  assert.equal(doors[0].side, 'north');
  assert.equal(doors[0].toCorridor, false);

  // Batı kenarına koridor eklenince kapı yalnızca batıda koridora açılır
  corridors.place(5, 7);
  doors = roomDoorSpecs(g.state, room);
  assert.equal(doors.length, 1);
  assert.equal(doors[0].side, 'west');
  assert.equal(doors[0].toCorridor, true);

  // Doğu kenarına da koridor eklense bile yalnızca 1 kapı kalır
  corridors.place(6 + room.w, 8);
  corridors.place(7, 5); // kuzey (rotation=2 yönü)
  doors = roomDoorSpecs(g.state, room);
  assert.equal(doors.length, 1);
  assert.equal(doors[0].side, 'north');
  assert.equal(doors[0].toCorridor, true);

  // Odanın yönü doğuya (rotation=3) çevrilince tek kapı doğudaki koridora geçer
  room.rotation = 3;
  doors = roomDoorSpecs(g.state, room);
  assert.equal(doors.length, 1);
  assert.equal(doors[0].side, 'east');
  assert.equal(doors[0].toCorridor, true);
});

test('RoomEquipment: 18 oda tipinin tamamı için 3B ekipman üretilir', () => {
  assert.equal(ROOM_LIST.length, 18);
  for (const def of ROOM_LIST) {
    assert.equal(typeof EQUIPMENT_BUILDERS[def.id], 'function', `${def.id} için ekipman üreticisi eksik`);
    const group = buildRoomEquipment(def.id, def.size[0], def.size[1]);
    assert.ok(group.children.length > 0, `${def.id} ekipman grubu boş olmamalı`);
  }
});

test('Toplantı Salonu: HADYEK üyeleri ay sonunda toplanır', () => {
  const g = new Game({ seed: 104 });
  g.state.money = 1_000_000;
  assert.equal(g.systems.facility.placeRoom('meeting_room', 2, 2).ok, true);
  assert.equal(g.systems.meeting.isGatheringActive(), false);

  g.state.hadyekEstablished = true;
  g.state.day = 10;
  assert.equal(g.systems.meeting.isGatheringActive(), false);
  g.state.day = 28;
  assert.equal(g.systems.meeting.isGatheringActive(), true);
  g.state.day = 30;
  const mt = g.systems.meeting.startMeeting();
  assert.equal(mt.hasMeetingRoom, true);
  assert.equal(g.systems.meeting.isGatheringActive(), true);
});

test('Ayakkabı kutusu ve ızgara tabanlı kafes GLB modelleri mevcut ve manifestte kayıtlı', async () => {
  const fs = await import('node:fs');
  const manifest = JSON.parse(fs.readFileSync('public/models/manifest.json', 'utf8'));
  for (const key of ['cage_shoebox', 'cage_grid_floor']) {
    const def = manifest.models[key];
    assert.ok(def && def.file, `${key} manifest.json içinde kayıtlı olmalı`);
    assert.ok(fs.existsSync(`public/models/${def.file}`), `public/models/${def.file} bulunmalı`);
  }
});

test('HADYEK: tüm koşul etiketleri tanımlı ve 4 şart tamamlanınca kurulur', () => {
  const g = new Game({ seed: 103 });
  const initCheck = g.systems.ethics.canEstablishHadyek();
  for (const k of Object.keys(initCheck)) {
    if (k === 'ok') continue;
    assert.ok(
      typeof HADYEK_REQUIREMENT_LABELS[k] === 'string' && HADYEK_REQUIREMENT_LABELS[k].length > 0,
      `HADYEK_REQUIREMENT_LABELS içinde "${k}" eksik`
    );
  }
  assert.equal(initCheck.ok, false);

  buildFacility(g);
  assert.equal(g.systems.facility.applyForLicense().ok, true);
  assert.equal(g.systems.ethics.canEstablishHadyek().welfareUnit, false);

  assert.equal(g.systems.facility.unlockTech('welfare_unit').ok, true);
  assert.equal(g.systems.ethics.canEstablishHadyek().ok, true);

  const est = g.systems.ethics.establishHadyek();
  assert.equal(est.ok, true, est.reason);
  assert.equal(g.state.hadyekEstablished, true);
});

test('actorNav: oda içi koordinat dönüşümü 4 yönde doğru çalışır', () => {
  const r0 = { x: 4, z: 4, w: 4, d: 2, rotation: 0 };
  const p0 = roomLocalToWorld(r0, 1, 0);
  assert.ok(Math.abs(p0.x - 7) < 1e-6 && Math.abs(p0.z - 5) < 1e-6);

  const r1 = { x: 4, z: 4, w: 2, d: 4, rotation: 1 }; // theta = -90°, +x -> +z
  const p1 = roomLocalToWorld(r1, 1, 0);
  assert.ok(Math.abs(p1.x - 5) < 1e-6 && Math.abs(p1.z - 7) < 1e-6);

  const r2 = { x: 4, z: 4, w: 4, d: 2, rotation: 2 }; // theta = -180°, +x -> -x
  const p2 = roomLocalToWorld(r2, 1, 0);
  assert.ok(Math.abs(p2.x - 5) < 1e-6 && Math.abs(p2.z - 5) < 1e-6);

  const r3 = { x: 4, z: 4, w: 2, d: 4, rotation: 3 }; // theta = -270°, +x -> -z
  const p3 = roomLocalToWorld(r3, 1, 0);
  assert.ok(Math.abs(p3.x - 5) < 1e-6 && Math.abs(p3.z - 5) < 1e-6);
});

test('actorNav: koridor üzerinden rota kurar ve rollere göre görev seçer', () => {
  const g = new Game({ seed: 105 });
  g.state.money = 1_500_000;
  const animal = g.systems.facility.placeRoom('animal', 2, 2).room;
  const admin = g.systems.facility.placeRoom('administration', 8, 2).room;
  assert.equal(g.systems.facility.placeRoom('food_storage', 2, 8).ok, true);
  assert.equal(g.systems.facility.placeRoom('changing', 12, 8).ok, true);
  assert.equal(g.systems.facility.placeRoom('cleaning', 16, 8).ok, true);
  assert.equal(g.systems.facility.placeRoom('quarantine', 20, 8).ok, true);
  g.state.hasOperatingLicense = true;
  g.systems.facility.recomputeFacilityLevel();
  assert.equal(g.state.facilityLevel, 2);
  assert.equal(g.systems.facility.placeRoom('classroom', 8, 8).ok, true);
  assert.equal(g.systems.facility.placeRoom('experimental', 14, 2).ok, true);

  // animal ile admin arasında güney koridoru (z=6)
  for (let x = 2; x <= 10; x++) g.systems.corridors.place(x, 6);
  g.systems.corridors.place(9, 5);

  const path = findFacilityPath(
    g.state,
    { x: animal.x + 2, z: animal.z + 2 },
    animal,
    admin,
    { x: admin.x + 1.5, z: admin.z + 1.5 }
  );
  assert.ok(path.length >= 4, 'koridor rotası birden fazla ara nokta içermeli');
  assert.ok(path.some((pt) => Math.abs(pt.z - 6.5) < 0.01), 'rota koridor karosundan geçmeli');

  // Hayvan bakıcısı: altlık aldıktan sonra hayvan odasında altlık değiştirir
  const careTask = pickNextTask({ kind: 'staff', role: 'caretaker', lastTask: 'fetch_bedding' }, g.state, () => 0.1);
  assert.equal(careTask.task, 'change_bedding');
  assert.equal(careTask.carryingBedding, true);
  assert.equal(careTask.room.type, 'animal');

  // Veteriner hekim: aktif kurs varken sınıfta ders, yoksa idari odada oturma / hayvan kontrolü
  g.state.courses.push({ status: 'running', studentCount: 6, practiceHoursDone: 10 });
  const teachTask = pickNextTask({ kind: 'staff', role: 'veterinarian' }, g.state, () => 0.1);
  assert.equal(teachTask.task, 'teach');
  assert.equal(teachTask.room.type, 'classroom');
  const sitTask = pickNextTask({ kind: 'staff', role: 'veterinarian' }, g.state, () => 0.4);
  assert.equal(sitTask.pose, 'sit');
  assert.equal(sitTask.room.type, 'administration');

  // Kursiyer: sınıfta sırasında oturup çalışır
  const traineeTask = pickNextTask({ kind: 'trainee', variantIndex: 2 }, g.state, () => 0.9);
  assert.equal(traineeTask.task, 'study');
  assert.equal(traineeTask.pose, 'sit');
  assert.equal(traineeTask.room.type, 'classroom');

  // Araştırmacı: deney odasında laboratuvar çalışması yapar
  const resTask = pickNextTask({ kind: 'researcher', variantIndex: 0 }, g.state, () => 0.1);
  assert.equal(resTask.task, 'research_work');
  assert.equal(resTask.room.type, 'experimental');
});

test('Fare ve sıçan ölçekleri kafes boyutlarıyla orantılıdır (GLB manifest + prosedürel)', () => {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const manifest = JSON.parse(fs.readFileSync(path.join(root, 'public/models/manifest.json'), 'utf8'));
  const mH = manifest.models.animal_mouse.fitHeight;
  const rH = manifest.models.animal_rat.fitHeight;
  const rbH = manifest.models.animal_rabbit.fitHeight;

  assert.ok(mH <= 0.08, `fare fitHeight çok büyük: ${mH}`);
  assert.ok(rH <= 0.11, `sıçan fitHeight çok büyük: ${rH}`);
  assert.ok(mH < rH && rH < rbH, `sıralama bozuk: ${mH} < ${rH} < ${rbH}`);

  assert.ok(SPECIES.mouse.scale <= 0.18, `fare prosedürel scale çok büyük: ${SPECIES.mouse.scale}`);
  assert.ok(SPECIES.rat.scale <= 0.25, `sıçan prosedürel scale çok büyük: ${SPECIES.rat.scale}`);
  assert.ok(SPECIES.mouse.scale < SPECIES.rat.scale);
});

test('canonicalRoom oda tanımını korur ve raf kullanımını bozmaz', () => {
  const g = new Game({ seed: 111 });
  g.state.money = 2_000_000;
  g.state.hasOperatingLicense = true;

  const animalRes = g.systems.facility.placeRoom('animal', 0, 0);
  assert.equal(animalRes.ok, true, animalRes.reason);
  const cAnimal = canonicalRoom(animalRes.room);
  assert.ok(cAnimal.def, 'canonicalRoom def getter değerini korumalı');
  assert.equal(usesRacks(cAnimal), true);
  assert.equal(rackCount(cAnimal, 1), 1);

  // Döndürülmüş özel oda (tier 2 kilidini aç)
  g.state.facilityLevel = 2;
  const specRes = g.systems.facility.placeRoom('specialized', 6, 0, 1);
  assert.equal(specRes.ok, true, specRes.reason);
  specRes.room.species = 'mouse';
  const cMouse = canonicalRoom(specRes.room);
  assert.equal(cMouse.w, 4);
  assert.equal(cMouse.d, 3);
  assert.equal(usesRacks(cMouse), true);

  specRes.room.species = 'guinea_pig';
  assert.equal(usesRacks(canonicalRoom(specRes.room)), true);

  specRes.room.species = 'rabbit';
  assert.equal(usesRacks(canonicalRoom(specRes.room)), false);
});

test('raflar ve kafes gözleri 4 kapı yönünde de kapının karşı duvarına yerleşir', () => {
  const g = new Game({ seed: 222 });
  g.state.money = 2_000_000;
  g.state.hasOperatingLicense = true;
  g.state.facilityLevel = 2;

  const animalRes = g.systems.facility.placeRoom('animal', 0, 0);
  assert.equal(animalRes.ok, true, animalRes.reason);
  const animal = animalRes.room;
  const spec = new Room({ type: 'specialized', x: 6, z: 0 });
  spec.species = 'mouse';

  for (const room of [animal, spec]) {
    for (const doorSide of ['south', 'north', 'east', 'west']) {
      const count = rackCountForDoor(room, 14, doorSide);
      assert.ok(count >= 1, `${room.type} ${doorSide} için en az 1 raf olmalı`);
      const placements = rackPlacementsForDoor(room, count, doorSide);
      assert.equal(placements.length, count);
      for (const p of placements) {
        assert.equal(p.wall, oppositeSide(doorSide));
        if (doorSide === 'south') assert.ok(p.z < 0, 'güney kapıda raf kuzeyde (-z) olmalı');
        if (doorSide === 'north') assert.ok(p.z > 0, 'kuzey kapıda raf güneyde (+z) olmalı');
        if (doorSide === 'east') assert.ok(p.x < 0, 'doğu kapıda raf batıda (-x) olmalı');
        if (doorSide === 'west') assert.ok(p.x > 0, 'batı kapıda raf doğuda (+x) olmalı');

        const halfX = (p.wall === 'north' || p.wall === 'south') ? RACK_W / 2 : RACK_D / 2;
        const halfZ = (p.wall === 'north' || p.wall === 'south') ? RACK_D / 2 : RACK_W / 2;
        assert.ok(p.x - halfX >= -room.w / 2 - 1e-6, `${room.type} ${doorSide} sol sınır`);
        assert.ok(p.x + halfX <= room.w / 2 + 1e-6, `${room.type} ${doorSide} sağ sınır`);
        assert.ok(p.z - halfZ >= -room.d / 2 - 1e-6, `${room.type} ${doorSide} üst sınır`);
        assert.ok(p.z + halfZ <= room.d / 2 + 1e-6, `${room.type} ${doorSide} alt sınır`);

        for (let shelf = 0; shelf < RACK_SHELVES; shelf++) {
          for (let col = 0; col < RACK_COLS; col++) {
            const sp = slotPlacementOnRack(p, shelf, col);
            assert.ok(sp.x > -room.w / 2 && sp.x < room.w / 2, `${room.type} ${doorSide} slot x`);
            assert.ok(sp.z > -room.d / 2 && sp.z < room.d / 2, `${room.type} ${doorSide} slot z`);
          }
        }
      }
    }
  }
});

test('üniversite yılda bir kez 300.000 TL bütçe aktarır', () => {
  const g = new Game({ seed: 333 });
  assert.equal(UNIVERSITY_ANNUAL_BUDGET, 300000);
  assert.equal(DAYS_PER_YEAR, 360);

  for (let i = 0; i < DAYS_PER_YEAR - 1; i++) g.time.tickDay();
  assert.equal(g.state.day, 359);
  assert.equal(g.state.ledger.filter((e) => e.type === 'university_budget').length, 0);

  const beforeMoney = g.state.money;
  g.time.tickDay();
  assert.equal(g.state.day, 360);
  const entries = g.state.ledger.filter((e) => e.type === 'university_budget');
  assert.equal(entries.length, 1);
  assert.equal(entries[0].amount, 300000);
  assert.ok(g.state.money - beforeMoney >= 290000, `bütçe artışı bekleniyordu: ${g.state.money - beforeMoney}`);
  assert.ok(g.state.log.some((l) => l.text.includes('Üniversite yıllık bütçesi')));
});

test('kayıt ve yükleme (SaveSystem): tam tesis durumu, prototipler, ID güvenliği ve sıfırlama', () => {
  const storeData = new Map();
  const mockStorage = {
    getItem: (k) => (storeData.has(k) ? storeData.get(k) : null),
    setItem: (k, v) => { storeData.set(k, String(v)); },
    removeItem: (k) => { storeData.delete(k); }
  };

  assert.equal(hasSavedGame(mockStorage), false);
  assert.equal(validateSnapshot(null), false);
  assert.equal(validateSnapshot({ version: 99, state: {} }), false);

  const g1 = new Game({ seed: 444 });
  g1.bootstrap();
  const { room: animal } = g1.systems.facility.placeRoom('animal', 0, 0, 1);
  g1.systems.corridors.place(4, 1);
  g1.systems.facility.placeRoom('changing', 6, 0);
  g1.systems.facility.placeRoom('food_storage', 6, 4);
  const vetCand = g1.systems.staff.candidates.find((c) => c.role === 'veterinarian');
  const careCand = g1.systems.staff.candidates.find((c) => c.role === 'caretaker');
  g1.systems.staff.hire(vetCand.id);
  g1.systems.staff.hire(careCand.id);
  const cageRes = g1.systems.facility.buyCages(animal.id, 'shoebox', 2);
  assert.equal(cageRes.ok, true, cageRes.reason);
  const colRes = g1.systems.facility.foundColony(animal.id, 'mouse', 2);
  assert.equal(colRes.ok, true, colRes.reason);
  g1.state.unlockedTech.add('enriched_housing');
  for (let i = 0; i < 35; i++) g1.time.tickDay();

  const saved = saveToStorage(g1, { taught: ['environment'], camera: { target: { x: 2, z: 3 }, zoom: 9, orientation: 1 } }, mockStorage);
  assert.equal(saved.ok, true);
  assert.equal(hasSavedGame(mockStorage), true);
  const summary = readSaveSummary(mockStorage);
  assert.equal(summary.day, 35);
  assert.equal(summary.rooms, 3);

  const g2 = new Game({ seed: 999 });
  const loaded = loadFromStorage(g2, mockStorage);
  assert.equal(loaded.ok, true);
  assert.deepEqual(loaded.meta.taught, ['environment']);
  assert.equal(loaded.meta.camera.orientation, 1);

  assert.equal(g2.state.day, g1.state.day);
  assert.equal(g2.state.money, g1.state.money);
  assert.equal(g2.state.rooms.length, g1.state.rooms.length);
  assert.equal(g2.state.corridors.length, g1.state.corridors.length);
  assert.equal(g2.state.cages.length, g1.state.cages.length);
  assert.equal(g2.state.livingAnimals.length, g1.state.livingAnimals.length);
  assert.equal(g2.state.staff.length, g1.state.staff.length);
  assert.equal(g2.state.unlockedTech.has('enriched_housing'), true);
  assert.equal(g2.rng._s, g1.rng._s);

  // Hidrate edilmiş prototip metotları çalışmalı
  assert.ok(g2.state.rooms[0].def?.name);
  assert.ok(g2.state.cages[0].capacityForSpecies('mouse') > 0);
  assert.ok(g2.state.livingAnimals[0].marketValue() > 0);
  assert.ok(g2.state.staff[0].efficiency > 0);

  // Yükleme sonrası yeni oda/kafes çakışmayan ID almalı
  const existingIds = new Set([...g2.state.rooms.map((r) => r.id), ...g2.state.cages.map((c) => c.id)]);
  const extraRoom = g2.systems.facility.placeRoom('cleaning', 12, 0);
  assert.equal(extraRoom.ok, true, extraRoom.reason);
  assert.equal(existingIds.has(extraRoom.room.id), false);

  // Yükleme sonrası 30 gün daha sorunsuz çalışmalı
  for (let i = 0; i < 30; i++) g2.time.tickDay();
  assert.equal(g2.state.day, 65);

  // Bozuk kayıt reddedilmeli
  const badRes = loadSnapshot(g2, { version: 1, state: { day: 'nope' } });
  assert.equal(badRes.ok, false);

  // Sıfırlama başlangıç durumuna döndürmeli
  resetGame(g2, 555);
  assert.equal(g2.state.day, 0);
  assert.equal(g2.state.money, 1000000);
  assert.equal(g2.state.rooms.length, 0);
  assert.ok(g2.systems.staff.candidates.some((c) => c.role === 'veterinarian'));
  assert.ok(g2.systems.staff.candidates.some((c) => c.role === 'caretaker'));

  assert.equal(clearSavedGame(mockStorage), true);
  assert.equal(hasSavedGame(mockStorage), false);
});
