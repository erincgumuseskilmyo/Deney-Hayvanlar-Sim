/**
 * GRAFİK KALİTESİ VE OTOMATİK PERFORMANS YÖNETİCİSİ
 *
 * Orta düzey Android telefonlarda (4–8 GB RAM, Mali/Adreno mobil GPU,
 * yüksek DPR ve 90/120 Hz ekranlar) akıcı ve ısınmadan çalışması için
 * üç kalite kademesi (low / medium / high) ve otomatik FPS düşürme sağlar.
 *
 * Tarayıcı API'lerine güvenli erişim kullanır; Node/test ortamında
 * doğrudan çalıştırılabilir.
 */

export const STORAGE_KEY = 'dhbs_quality_mode';
export const QUALITY_TIERS = ['low', 'medium', 'high'];
export const QUALITY_MODES = ['auto', ...QUALITY_TIERS];

export const QUALITY_PRESETS = {
  low: {
    id: 'low',
    label: 'Düşük',
    maxPixelRatio: 1.0,
    antialias: false,
    shadows: false,
    shadowMapSize: 512,
    shadowType: 'basic',
    animalShadows: false,
    useExternalModels: false,
    maxVisibleAnimals: 24,
    rackAnimalsPerCage: 1,
    floorAnimalsPerCage: 1,
    targetFps: 30,
    mixerHz: 15,
    signWidth: 256,
    signHeight: 64,
    anisotropy: 1,
    fog: false,
    backdropBlur: false
  },
  medium: {
    id: 'medium',
    label: 'Orta',
    maxPixelRatio: 1.25,
    antialias: false,
    shadows: true,
    shadowMapSize: 1024,
    shadowType: 'basic',
    animalShadows: false,
    useExternalModels: true,
    maxVisibleAnimals: 45,
    rackAnimalsPerCage: 1,
    floorAnimalsPerCage: 2,
    targetFps: 60,
    mixerHz: 24,
    signWidth: 256,
    signHeight: 64,
    anisotropy: 1,
    fog: true,
    backdropBlur: false
  },
  high: {
    id: 'high',
    label: 'Yüksek',
    maxPixelRatio: 2.0,
    antialias: true,
    shadows: true,
    shadowMapSize: 2048,
    shadowType: 'pcfsoft',
    animalShadows: true,
    useExternalModels: true,
    maxVisibleAnimals: 90,
    rackAnimalsPerCage: 2,
    floorAnimalsPerCage: 3,
    targetFps: 60,
    mixerHz: 60,
    signWidth: 512,
    signHeight: 128,
    anisotropy: 4,
    fog: true,
    backdropBlur: true
  }
};

function readDefaultEnv() {
  const nav = typeof navigator !== 'undefined' ? navigator : null;
  const win = typeof window !== 'undefined' ? window : null;
  const coarse = Boolean(win?.matchMedia?.('(pointer: coarse)')?.matches);
  return {
    userAgent: nav?.userAgent ?? '',
    deviceMemory: typeof nav?.deviceMemory === 'number' ? nav.deviceMemory : undefined,
    hardwareConcurrency: typeof nav?.hardwareConcurrency === 'number' ? nav.hardwareConcurrency : undefined,
    coarsePointer: coarse
  };
}

/**
 * Cihaz özelliklerine göre önerilen başlangıç kademesini seçer.
 * @param {{userAgent?: string, deviceMemory?: number, hardwareConcurrency?: number, coarsePointer?: boolean}} env
 * @returns {'low'|'medium'|'high'}
 */
export function detectRecommendedTier(env = readDefaultEnv()) {
  const ua = env.userAgent ?? '';
  const isMobile = /Android|iPhone|iPad|iPod|Mobile/i.test(ua) || Boolean(env.coarsePointer);
  const mem = env.deviceMemory;
  const cores = env.hardwareConcurrency;

  if (isMobile) {
    if ((typeof mem === 'number' && mem <= 3) || (typeof cores === 'number' && cores > 0 && cores <= 4)) {
      return 'low';
    }
    return 'medium';
  }
  if (typeof mem === 'number' && mem <= 4) return 'medium';
  return 'high';
}

function readStoredMode(storage) {
  try {
    const val = storage?.getItem?.(STORAGE_KEY);
    if (QUALITY_MODES.includes(val)) return val;
  } catch { /* gizli sekme / depolama kapalı */ }
  return 'auto';
}

function writeStoredMode(storage, mode) {
  try {
    storage?.setItem?.(STORAGE_KEY, mode);
  } catch { /* sessiz geç */ }
}

export class QualityManager {
  /**
   * @param {object} [opts]
   * @param {object} [opts.env]       test amaçlı cihaz bilgisi
   * @param {Storage} [opts.storage]  test amaçlı depolama
   * @param {string} [opts.mode]      başlangıç modu (verilirse storage'ı ezer)
   */
  constructor(opts = {}) {
    this.env = opts.env ?? readDefaultEnv();
    this.storage = opts.storage !== undefined
      ? opts.storage
      : (typeof localStorage !== 'undefined' ? localStorage : null);
    this.listeners = new Set();

    const initialMode = opts.mode && QUALITY_MODES.includes(opts.mode)
      ? opts.mode
      : readStoredMode(this.storage);
    this.mode = initialMode;
    this.tier = initialMode === 'auto' ? detectRecommendedTier(this.env) : initialMode;

    // FPS ölçüm ve otomatik düşürme penceresi
    this.fps = this.preset.targetFps;
    this._sampleTime = 0;
    this._sampleFrames = 0;
    this._windowTime = 0;
    this._windowFrames = 0;

    this._applyBodyClass();
  }

  get preset() {
    return QUALITY_PRESETS[this.tier] ?? QUALITY_PRESETS.medium;
  }

  get recommendedTier() {
    return detectRecommendedTier(this.env);
  }

  onChange(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  _applyBodyClass() {
    if (typeof document !== 'undefined' && document.body?.classList) {
      document.body.classList.toggle('no-blur', !this.preset.backdropBlur);
    }
  }

  _emit(prevPreset, meta = {}) {
    this._applyBodyClass();
    const cur = this.preset;
    for (const fn of this.listeners) fn(cur, prevPreset, meta);
  }

  _resetMonitor() {
    this._windowTime = 0;
    this._windowFrames = 0;
  }

  setMode(mode, { persist = true } = {}) {
    if (!QUALITY_MODES.includes(mode)) return this.preset;
    const prevPreset = this.preset;
    const prevMode = this.mode;
    this.mode = mode;
    if (persist) writeStoredMode(this.storage, mode);
    this.tier = mode === 'auto' ? detectRecommendedTier(this.env) : mode;
    this._resetMonitor();
    if (prevMode !== this.mode || prevPreset.id !== this.preset.id) {
      this._emit(prevPreset, { auto: false, mode: this.mode });
    }
    return this.preset;
  }

  /**
   * Her gerçek render karesinde çağrılır.
   * Otomatik modda 3 sn'lik pencerede ortalama FPS < 26 ise bir alt kademeye iner.
   * @param {number} dt saniye
   * @returns {boolean} otomatik kademe düşüşü oldu mu
   */
  recordFrame(dt) {
    if (!(dt > 0) || dt > 0.25) return false;

    // Anlık gösterim için 0,5 sn'lik pencere
    this._sampleTime += dt;
    this._sampleFrames += 1;
    if (this._sampleTime >= 0.5) {
      this.fps = Math.round(this._sampleFrames / this._sampleTime);
      this._sampleTime = 0;
      this._sampleFrames = 0;
    }

    if (this.mode !== 'auto' || this.tier === 'low') return false;

    this._windowTime += dt;
    this._windowFrames += 1;
    if (this._windowTime < 3.0) return false;

    const avgDt = this._windowTime / this._windowFrames;
    this._resetMonitor();

    if (avgDt > 1 / 26) {
      const idx = QUALITY_TIERS.indexOf(this.tier);
      if (idx > 0) {
        const prevPreset = this.preset;
        this.tier = QUALITY_TIERS[idx - 1];
        this._emit(prevPreset, { auto: true, mode: this.mode, avgFps: Math.round(1 / avgDt) });
        return true;
      }
    }
    return false;
  }
}
