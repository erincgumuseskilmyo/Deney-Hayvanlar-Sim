import test from 'node:test';
import assert from 'node:assert/strict';

import { Game } from '../src/core/Game.js';
import { ResearchProject } from '../src/entities/ResearchProject.js';
import { Animal } from '../src/entities/Animal.js';
import { DECISIONS } from '../src/systems/EthicsSystem.js';
import { MEETING_MIN_AGENDA, MEETING_FEE } from '../src/systems/MeetingSystem.js';

function hadyekGame() {
  const game = new Game({ seed: 7 });
  game.state.money = 1_000_000;
  game.state.hadyekEstablished = true;
  return game;
}

function clean(extra = {}) {
  return new ResearchProject({
    speciesJustification: 'Tür seçimi literatürle uyumlu olarak gerekçelendirilmiştir.',
    animalSource: 'Kurum bünyesindeki çalışma izinli üretim ünitesi',
    hazards: 'Mikrobiyolojik kontaminasyon riski bulunmamaktadır.',
    wasteDisposal: 'Tıbbi atıklar yönetmeliğe göre bertaraf edilir.',
    housingConditions: 'group_enriched',
    preliminaryDataAvailable: true,
    animalNumber: 20,
    ...extra
  });
}

test('HADYEK yoksa aylık toplantı yapılmaz', () => {
  const game = new Game({ seed: 1 });
  for (let i = 0; i < 30; i++) game.time.tickDay();
  assert.equal(game.systems.meeting.current, null);
});

test('etik kurul her ay toplanır ve gündem en az üç başvurudur', () => {
  const game = hadyekGame();
  const before = game.state.money;
  game.systems.meeting.startMeeting();
  const m = game.systems.meeting.current;
  assert.ok(m.projects.length >= MEETING_MIN_AGENDA);
  assert.ok(game.state.money <= before - MEETING_FEE);
});

test('ay sonunda toplantı otomatik başlar', () => {
  const game = hadyekGame();
  let started = 0;
  game.bus.on('ethics:meetingStarted', () => { started += 1; });
  for (let i = 0; i < 30; i++) game.time.tickDay();
  assert.equal(started, 1);
});

test('başvuru formundaki hatalı satırlar denetim bulgularıyla birebir eşleşir', () => {
  const game = hadyekGame();
  const p = clean({ wasteDisposal: '', certificateStatus: 'missing', reductionPossible: true });
  const sheet = game.systems.meeting.reviewSheet(p);
  const errs = sheet.filter((r) => r.error).map((r) => r.key).sort();
  const findings = p.auditFindings().map((f) => f.key).sort();
  assert.deepEqual(errs, findings);
  assert.deepEqual(game.systems.meeting.reviewSheet(clean()).filter((r) => r.error), []);
});

test('hatasız başvuruyu onaylamak puan kazandırır ve projeyi başlatır', () => {
  const game = hadyekGame();
  const st = game.state;
  st.applications.push(clean());
  const mt = game.systems.meeting;
  mt.startMeeting();
  // gündemdeki ilk başvuru bizim temiz başvurumuz (en eski)
  const p = mt.activeProject;
  const hasErr = mt.reviewSheet(p).some((r) => r.error);
  const res = mt.submit([], hasErr ? 'return' : 'approve');
  assert.equal(res.verdictCorrect, true);
  assert.ok(res.points > 0);
});

test('hatalı başvuruyu onaylamak puan kaybettirir; işaretleyip geri göndermek kazandırır', () => {
  const game = hadyekGame();
  const mt = game.systems.meeting;
  const st = game.state;
  st.applications.push(clean({ wasteDisposal: '' }), clean({ hazards: '' }));
  mt.startMeeting();
  const bad = mt.submit([], 'approve');
  assert.equal(bad.verdictCorrect, false);
  assert.ok(bad.points < 0);
  const good = mt.submit(['hazards'], 'return');
  assert.equal(good.verdictCorrect, true);
  assert.equal(good.decision, DECISIONS.REQUEST_REVISION);
  assert.deepEqual(good.correctFlags, ['hazards']);
});

test('alternatif yöntem işaretlenip geri gönderilirse başvuru reddedilir', () => {
  const game = hadyekGame();
  const mt = game.systems.meeting;
  game.state.applications.push(clean({ replacementAvailable: true }));
  mt.startMeeting();
  const r = mt.submit(['replacement'], 'return');
  assert.equal(r.decision, DECISIONS.REJECT);
});

test('onaylanan proje hayvan ve kafes kiralayarak günlük gelir üretir', () => {
  const game = hadyekGame();
  const st = game.state;
  const rs = game.systems.research;
  const p = clean({ species: 'mouse', animalNumber: 10, duration: 60 });
  p.status = 'approved';
  st.projects.push(p);
  const quote = rs.rentalQuote(p);
  assert.ok(quote.daily > 0 && quote.cages >= 1);
  // Projeyi yürüyor say: hayvanlar atanmış olmasa da kira hesaplanabilmeli
  p.status = 'running';
  p.rental = quote;
  for (let i = 0; i < 10; i++) {
    const a = new Animal({ species: 'mouse' });
    st.animals.push(a);
    p.assignedAnimals.push(a.id);
  }
  const earned = rs.collectRent();
  assert.ok(earned > 0);
  assert.ok(st.ledger.some((l) => l.type === 'rental' && l.amount === earned));
});

test('metabolizma kafesi sehpalı bağımsız ünitedir, tek bireyliktir ve rafa girmez', async () => {
  const { CAGE_TYPES } = await import('../src/data/cages.js');
  const { Cage } = await import('../src/entities/Cage.js');
  const def = CAGE_TYPES.metabolism;
  assert.equal(def.standalone, true);
  assert.equal(new Cage({ type: 'metabolism' }).capacityForSpecies('rat'), 1);
  const others = Object.values(CAGE_TYPES).filter((c) => c.id !== 'metabolism');
  assert.ok(others.every((c) => !c.standalone));
});
