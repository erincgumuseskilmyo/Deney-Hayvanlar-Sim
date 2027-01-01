import { DECISIONS } from './EthicsSystem.js';
import { getSpecies } from '../data/species.js';
import { HOUSING_OPTIONS } from '../data/researchTemplates.js';

/**
 * AYLIK YEREL ETİK KURUL TOPLANTISI (mini oyun)
 *
 * "HADYEK ... ayda en az bir kez toplanır" (Bölüm 2). Oyunda kurul her ayın
 * sonunda toplanır; o ana kadar birikmiş başvurular gündeme alınır.
 * Oyuncu her başvuru formunda hatalı alanları işaretler, sonra başvuruyu
 * ONAYLAR ya da HATALI olarak GERİ GÖNDERİR. Onaylanan projeler tesisten
 * hayvan ve kafes kiralar (bkz. ResearchSystem.dailyRent).
 *
 * Puanlama ve huzur hakkı tutarı oyun tasarımı kararıdır.
 */
export const MEETING_MIN_AGENDA = 3;
export const MEETING_MAX_AGENDA = 5;
/** Kurul üyelerine toplantı başına ödenen huzur hakkı (oyun kararı) */
export const MEETING_FEE = 1500;

export const SCORE = {
  correctVerdict: 10,
  wrongVerdict: -10,
  correctFlag: 2,
  falseFlag: -2,
  missedFlag: -1
};

const CERT_TEXT = {
  complete: 'Tüm ekip üyelerinin deney hayvanları kullanım sertifikası var.',
  partial: 'Ekipten 2 kişinin sertifikası bulunmuyor.',
  missing: 'Sorumlu araştırmacının sertifikası bulunmuyor.'
};

const MISSING = '— belirtilmemiş —';

export class MeetingSystem {
  constructor(bus, state, { ethics, research }) {
    this.bus = bus;
    this.state = state;
    this.ethics = ethics;
    this.research = research;
    this.current = null;
    this.history = [];
  }

  /** Bir sonraki toplantının günü (ay sonları) */
  get nextMeetingDay() {
    return (Math.floor(this.state.day / 30) + 1) * 30;
  }

  /**
   * HADYEK üyeleri Toplantı Salonunda ne zaman görünür?
   * Kurul kuruluysa toplantı süresince ve her ayın son 3 gününde (28–30, 58–60...).
   */
  isGatheringActive() {
    const st = this.state;
    if (!st.hadyekEstablished) return false;
    if (this.current) return true;
    return st.day > 0 && (st.day % 30 >= 28 || st.day % 30 === 0);
  }

  /** Aylık tetik: Game.onMonth çağırır */
  monthlyTick() {
    const st = this.state;
    if (st.gameOver || this.current) return null;
    if (!st.hadyekEstablished) {
      st.addLog('HADYEK kurulmadığı için bu ay etik kurul toplantısı yapılamadı.', 'warn');
      return null;
    }
    return this.startMeeting();
  }

  startMeeting() {
    const st = this.state;
    const pending = () => st.applications.filter((p) => p.status === 'pending');
    // Gündem en az üç başvurudan oluşsun: eksikse yeni başvurular dosyalanır
    let guard = 0;
    while (pending().length < MEETING_MIN_AGENDA && guard++ < 10) {
      this.research.generateApplication();
    }
    const agenda = pending()
      .sort((a, b) => a.submittedDay - b.submittedDay)
      .slice(0, MEETING_MAX_AGENDA);

    const hasMeetingRoom = st.hasRoom('meeting_room');
    st.spend(MEETING_FEE, 'Etik kurul toplantısı huzur hakkı', 'admin');
    this.current = {
      number: this.history.length + 1,
      day: st.day,
      agenda: agenda.map((p) => p.id),
      projects: agenda,
      index: 0,
      results: [],
      score: 0,
      hasMeetingRoom
    };
    const where = hasMeetingRoom ? 'Toplantı Salonu’nda ' : '';
    st.addLog(`${this.current.number}. etik kurul toplantısı ${where}başladı (${agenda.length} başvuru).`);
    this.bus.emit('ethics:meetingStarted', this.current);
    return this.current;
  }

  get activeProject() {
    const m = this.current;
    return m ? m.projects[m.index] ?? null : null;
  }

  /**
   * Başvuru formunu mini oyunun satırlarına çevirir.
   * `error` alanı, o satırın karşılık geldiği denetim bulgusunun anahtarıdır
   * (ResearchProject.auditFindings). Bulgu yoksa null.
   */
  reviewSheet(p) {
    const sp = getSpecies(p.species);
    const keys = new Set(p.auditFindings().map((f) => f.key));
    const err = (k) => (keys.has(k) ? k : null);

    const groups = Math.max(1, p.experimentalGroups);
    const perGroup = p.reductionPossible
      ? Math.max(3, Math.round(p.animalNumber / (2 * groups)))
      : Math.ceil(p.animalNumber / groups);
    const housing = HOUSING_OPTIONS.find((h) => h.id === p.housingConditions);
    const severe = p.procedures.some((x) => x.severity >= 3);

    return [
      { key: 'title', label: 'Proje başlığı', value: p.title, error: null },
      { key: 'pi', label: 'Sorumlu araştırmacı', value: `${p.principalInvestigator} (${p.team.length} kişilik ekip)`, error: null },
      { key: 'certificate', label: 'Sertifika durumu', value: CERT_TEXT[p.certificateStatus], error: err('certificate') },
      { key: 'purpose', label: 'Amaç', value: p.purpose, error: null },
      { key: 'replacement', label: 'Alternatif yöntem taraması',
        value: p.replacementAvailable
          ? 'Doğrulanmış bir in vitro yöntem mevcut; yine de hayvan kullanılması tercih edildi.'
          : 'Literatür tarandı; amaca uygun, geçerliliği kanıtlanmış hayvansız yöntem yok.',
        error: err('replacement') },
      { key: 'species', label: 'Tür ve gerekçesi',
        value: `${sp.name} — ${p.speciesJustification || 'gerekçe yazılmamış'}`, error: err('species') },
      { key: 'reduction', label: 'Hayvan sayısı',
        value: `${groups} grup × grup başına ${perGroup} hayvan gerekli · talep edilen: ${p.animalNumber}`,
        error: err('reduction') },
      { key: 'procedures', label: 'İşlemler', value: p.procedures.map((x) => x.name).join(', '), error: null },
      { key: 'refinement', label: 'Ağrı / stres önlemleri',
        value: p.refinementPossible
          ? (severe ? 'Standart bakım dışında önlem öngörülmemiştir.' : 'Ek önlem gerekmediği düşünülmektedir.')
          : 'Analjezi protokolü, insani son nokta kriterleri ve alıştırma süresi tanımlandı.',
        error: err('refinement') },
      { key: 'housing', label: 'Barındırma', value: housing?.name ?? p.housingConditions, error: err('housing') },
      { key: 'source', label: 'Hayvanların temini', value: p.animalSource || MISSING, error: err('source') },
      { key: 'hazards', label: 'Tehlikeli durumlar', value: p.hazards || MISSING, error: err('hazards') },
      { key: 'waste', label: 'Tıbbi atık ve imhası', value: p.wasteDisposal || MISSING, error: err('waste') },
      { key: 'pilot', label: 'Ön çalışma verisi',
        value: p.pilotCompleted ? 'Ön deney tamamlandı' : p.preliminaryDataAvailable ? 'Var' : 'Yok', error: null }
    ];
  }

  /**
   * Oyuncunun bir başvuru hakkındaki kararı.
   * @param {string[]} flags   hatalı işaretlenen satır anahtarları
   * @param {'approve'|'return'} verdict
   */
  submit(flags, verdict) {
    const m = this.current;
    const p = this.activeProject;
    if (!m || !p) return null;
    const sheet = this.reviewSheet(p);
    const errors = sheet.filter((r) => r.error).map((r) => r.key);
    const flagged = new Set(flags);
    const hasErrors = errors.length > 0;

    const correctFlags = errors.filter((k) => flagged.has(k));
    const falseFlags = [...flagged].filter((k) => !errors.includes(k));
    const missed = errors.filter((k) => !flagged.has(k));
    const verdictCorrect = (verdict === 'approve') === !hasErrors;

    let points = verdictCorrect ? SCORE.correctVerdict : SCORE.wrongVerdict;
    points += correctFlags.length * SCORE.correctFlag + falseFlags.length * SCORE.falseFlag;
    if (verdict === 'return') points += missed.length * SCORE.missedFlag;

    // Mini oyun kararını kitaptaki dört karardan birine çevir
    let decision;
    if (verdict === 'approve') {
      // Hatasız ama yapılabilirliği sınanmamış büyük çalışma: kurul ön deney şartı koyar
      decision = !hasErrors && p.needsPilot() ? DECISIONS.CONDITIONAL : DECISIONS.APPROVE;
    } else {
      decision = flagged.has('replacement') && errors.includes('replacement')
        ? DECISIONS.REJECT : DECISIONS.REQUEST_REVISION;
    }
    const res = this.ethics.decide(p.id, decision);

    const result = {
      project: p, verdict, decision, verdictCorrect, points,
      errors, correctFlags, falseFlags, missed,
      feedback: res.feedback, effects: res.effects,
      rental: decision === DECISIONS.APPROVE ? this.research.rentalQuote(p) : null
    };
    m.results.push(result);
    m.score += points;
    m.index += 1;
    this.bus.emit('ethics:meetingItem', result);
    return result;
  }

  get finished() {
    const m = this.current;
    return !!m && m.index >= m.projects.length;
  }

  /** Toplantıyı kapatır, özet döndürür */
  finish() {
    const m = this.current;
    if (!m) return null;
    const st = this.state;
    const max = m.results.reduce(
      (s, r) => s + SCORE.correctVerdict + r.errors.length * SCORE.correctFlag, 0) || 1;
    const ratio = Math.max(0, m.score) / max;
    const approved = m.results.filter((r) => r.decision === DECISIONS.APPROVE);
    const dailyRent = approved.reduce((s, r) => s + (r.rental?.daily ?? 0), 0);

    // İyi yönetilen toplantı kurulun itibarını artırır
    const effects = ratio >= 0.8 ? { scientificReputation: 3, ethics: 2 }
      : ratio >= 0.5 ? { scientificReputation: 1 }
      : { scientificReputation: -2, ethics: -2 };
    st.applyEffects(effects);

    const summary = {
      number: m.number, day: m.day, score: m.score, max, ratio,
      results: m.results, approved: approved.length, dailyRent, effects,
      stars: ratio >= 0.9 ? 3 : ratio >= 0.65 ? 2 : ratio >= 0.35 ? 1 : 0
    };
    this.history.push(summary);
    this.current = null;
    st.addLog(`Etik kurul toplantısı tamamlandı: ${approved.length} proje onaylandı, puan ${m.score}.`,
      ratio >= 0.5 ? 'good' : 'warn');
    this.bus.emit('ethics:meetingEnded', summary);
    return summary;
  }
}
