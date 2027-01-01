/**
 * SES VE MÜZİK MOTORU
 *
 * Harici ses dosyası kullanılmaz: tüm efektler ve müzik Web Audio API ile
 * tarayıcıda anlık sentezlenir. Böylece tek dosyalık derlemede de çalışır,
 * lisans sorunu yoktur ve oyunun boyutu büyümez.
 *
 * Müzik "üretken"dir: akor dizisi sabit, arpej ve melodi her turda küçük
 * rastgele değişimlerle çalınır; iki ruh hâli vardır:
 *   facility — tesis yönetimi: sakin, aydınlık (Do majör, 84 BPM)
 *   meeting  — etik kurul toplantısı: resmî, ağır (Re minör, 62 BPM)
 *
 * Tarayıcılar kullanıcı etkileşimi olmadan ses çalmaya izin vermez; motor
 * ilk tıklama ya da tuş basımında açılır.
 */

const STORAGE_KEY = 'lab-sim-audio';

const midi = (n) => 440 * Math.pow(2, (n - 69) / 12);

/** Akorlar MIDI nota numarasıyla: bas + ped sesleri */
const SONGS = {
  facility: {
    tempo: 84,
    chords: [
      { bass: 48, pad: [60, 64, 67, 71] },   // Cmaj7
      { bass: 45, pad: [57, 60, 64, 67] },   // Am7
      { bass: 41, pad: [53, 57, 60, 64] },   // Fmaj7
      { bass: 43, pad: [55, 59, 62, 64] }    // G6
    ],
    scale: [72, 74, 76, 79, 81, 84],         // Do pentatonik
    padType: 'triangle', padCutoff: 1400, padVol: 0.05,
    arp: true, hat: true, melodyEvery: 8, bell: false
  },
  meeting: {
    tempo: 62,
    chords: [
      { bass: 38, pad: [62, 65, 69] },       // Dm
      { bass: 34, pad: [58, 62, 65] },       // Bb
      { bass: 43, pad: [58, 62, 67] },       // Gm
      { bass: 45, pad: [61, 64, 69] }        // A
    ],
    scale: [74, 76, 77, 79, 81],
    padType: 'sawtooth', padCutoff: 700, padVol: 0.035,
    arp: false, hat: false, melodyEvery: 4, bell: true, clock: true
  }
};

export class AudioEngine {
  constructor() {
    this.ctx = null;
    this.settings = { musicOn: true, sfxOn: true, music: 0.35, sfx: 0.6 };
    try {
      const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null');
      if (saved) Object.assign(this.settings, saved);
    } catch { /* depolama kapalı olabilir */ }
    this.mood = 'facility';
    this.step = 0;
    this.nextTime = 0;
    this.timer = null;
    this.lastPlayed = new Map();
    this.listeners = new Set();

    const unlock = () => this.unlock();
    window.addEventListener('pointerdown', unlock, { capture: true });
    window.addEventListener('keydown', unlock, { capture: true });
    document.addEventListener('visibilitychange', () => {
      if (!this.ctx) return;
      if (document.hidden) this.ctx.suspend();
      else this.ctx.resume();
    });
  }

  // ---------- kurulum ----------

  unlock() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended' && !document.hidden) this.ctx.resume();
      return;
    }
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return;
    const ctx = new Ctx();
    this.ctx = ctx;

    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -16;
    comp.ratio.value = 4;
    comp.connect(ctx.destination);

    this.master = ctx.createGain();
    this.master.gain.value = 0.9;
    this.master.connect(comp);

    this.musicBus = ctx.createGain();
    this.musicBus.connect(this.master);
    this.sfxBus = ctx.createGain();
    this.sfxBus.connect(this.master);

    // Müziğe hafif yankı: kısa gecikmeli geri besleme
    const delay = ctx.createDelay(1);
    delay.delayTime.value = 0.32;
    const fb = ctx.createGain();
    fb.gain.value = 0.28;
    const wet = ctx.createGain();
    wet.gain.value = 0.22;
    delay.connect(fb); fb.connect(delay);
    delay.connect(wet); wet.connect(this.musicBus);
    this.musicIn = ctx.createGain();
    this.musicIn.connect(this.musicBus);
    this.musicIn.connect(delay);

    this.noiseBuffer = makeNoise(ctx);
    this.applySettings();
    this.nextTime = ctx.currentTime + 0.1;
    this.timer = setInterval(() => this._schedule(), 50);
  }

  applySettings() {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    this.musicBus.gain.setTargetAtTime(this.settings.musicOn ? this.settings.music : 0, t, 0.3);
    this.sfxBus.gain.setTargetAtTime(this.settings.sfxOn ? this.settings.sfx : 0, t, 0.05);
  }

  set(key, value) {
    this.settings[key] = value;
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(this.settings)); } catch { /* yok say */ }
    this.applySettings();
    for (const fn of this.listeners) fn(this.settings);
  }

  onChange(fn) { this.listeners.add(fn); }

  /** Müziğin ruh hâlini değiştirir; geçiş kısa bir sessizlikle yumuşatılır */
  setMood(mood) {
    if (mood === this.mood || !SONGS[mood]) return;
    this.mood = mood;
    this.step = 0;
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const g = this.musicIn.gain;
    g.cancelScheduledValues(t);
    g.setValueAtTime(g.value, t);
    g.linearRampToValueAtTime(0, t + 0.4);
    g.linearRampToValueAtTime(1, t + 1.6);
    this.nextTime = t + 0.5;
  }

  // ---------- temel sentez ----------

  /**
   * Tek nota. env: attack/decay saniye; slideTo: frekans kaydırma hedefi.
   */
  tone({ freq, type = 'sine', dur = 0.2, vol = 0.3, attack = 0.005, when = 0,
         slideTo = null, bus = this.sfxBus, cutoff = null, detune = 0 }) {
    const ctx = this.ctx;
    const t = Math.max(ctx.currentTime, when || ctx.currentTime);
    const osc = ctx.createOscillator();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t);
    osc.detune.value = detune;
    if (slideTo) osc.frequency.exponentialRampToValueAtTime(slideTo, t + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    let node = osc;
    if (cutoff) {
      const f = ctx.createBiquadFilter();
      f.type = 'lowpass';
      f.frequency.value = cutoff;
      osc.connect(f);
      node = f;
    }
    node.connect(g);
    g.connect(bus);
    osc.start(t);
    osc.stop(t + dur + 0.05);
  }

  noise({ dur = 0.1, vol = 0.2, freq = 2000, q = 1, type = 'bandpass', when = 0, bus = this.sfxBus, sweepTo = null }) {
    const ctx = this.ctx;
    const t = Math.max(ctx.currentTime, when || ctx.currentTime);
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const f = ctx.createBiquadFilter();
    f.type = type;
    f.frequency.setValueAtTime(freq, t);
    if (sweepTo) f.frequency.exponentialRampToValueAtTime(sweepTo, t + dur);
    f.Q.value = q;
    const g = ctx.createGain();
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(f); f.connect(g); g.connect(bus);
    src.start(t, Math.random() * 1.5);
    src.stop(t + dur + 0.02);
  }

  // ---------- efektler ----------

  /**
   * @param {string} name efekt adı
   * @param {number} throttle aynı efektin en kısa tekrar aralığı (ms)
   */
  play(name, throttle = 40) {
    if (!this.ctx || !this.settings.sfxOn) return;
    const now = performance.now();
    if (now - (this.lastPlayed.get(name) ?? 0) < throttle) return;
    this.lastPlayed.set(name, now);
    const fx = SFX[name];
    if (fx) fx(this, this.ctx.currentTime);
  }

  // ---------- müzik ----------

  _schedule() {
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running') return;
    if (!this.settings.musicOn) { this.nextTime = ctx.currentTime + 0.1; return; }
    const song = SONGS[this.mood];
    const stepDur = 60 / song.tempo / 4;       // on altılık
    if (this.nextTime < ctx.currentTime - 0.5) this.nextTime = ctx.currentTime + 0.05;
    while (this.nextTime < ctx.currentTime + 0.25) {
      this._step(song, this.step, this.nextTime, stepDur);
      this.nextTime += stepDur;
      this.step += 1;
    }
  }

  _step(song, step, t, stepDur) {
    const bar = Math.floor(step / 16);
    const s = step % 16;
    const chord = song.chords[bar % song.chords.length];
    const barDur = stepDur * 16;
    const bus = this.musicIn;

    if (s === 0) {
      // Ped: yavaş açılan, filtreli akor
      for (const n of chord.pad) {
        this.tone({ freq: midi(n), type: song.padType, dur: barDur * 1.05, vol: song.padVol,
                    attack: barDur * 0.35, when: t, bus, cutoff: song.padCutoff, detune: -6 });
        this.tone({ freq: midi(n), type: 'sine', dur: barDur * 1.05, vol: song.padVol * 0.6,
                    attack: barDur * 0.35, when: t, bus, detune: 7 });
      }
      this.tone({ freq: midi(chord.bass), type: 'triangle', dur: barDur * 0.48, vol: 0.14,
                  attack: 0.02, when: t, bus, cutoff: 500 });
      if (song.bell && bar % 2 === 0) {
        const top = chord.pad[chord.pad.length - 1] + 12;
        this.tone({ freq: midi(top), type: 'sine', dur: 2.6, vol: 0.05, when: t, bus });
        this.tone({ freq: midi(top) * 2.76, type: 'sine', dur: 1.2, vol: 0.012, when: t, bus });
      }
    }
    if (s === 8) {
      this.tone({ freq: midi(chord.bass + (song.arp ? 7 : 0)), type: 'triangle', dur: barDur * 0.45,
                  vol: 0.1, attack: 0.02, when: t, bus, cutoff: 500 });
    }

    // Arpej: sekizliklerde akor sesleri, ara sıra boşluk
    if (song.arp && s % 2 === 0 && Math.random() > 0.18) {
      const order = [0, 2, 1, 3, 2, 1, 3, 2];
      const n = chord.pad[order[(s / 2) % order.length] % chord.pad.length] + 12;
      this.tone({ freq: midi(n), type: 'triangle', dur: 0.32, vol: 0.035, when: t, bus, cutoff: 2600 });
    }

    // Hafif ritim
    if (song.hat && s % 4 === 2) this.noise({ dur: 0.04, vol: 0.018, freq: 8000, q: 0.7, type: 'highpass', when: t, bus });
    if (song.clock && s % 4 === 0) this.noise({ dur: 0.03, vol: 0.02, freq: 2600, q: 8, when: t, bus });

    // Melodi: her `melodyEvery` ölçülük döngünün ikinci yarısında
    const cycleBar = bar % song.melodyEvery;
    if (cycleBar >= song.melodyEvery / 2 && s % 4 === 0 && Math.random() > 0.35) {
      this.melodyIdx = clampIdx((this.melodyIdx ?? 2) + [-1, 0, 1, 1, -1, 2, -2][Math.floor(Math.random() * 7)], song.scale.length);
      const n = song.scale[this.melodyIdx];
      this.tone({ freq: midi(n), type: 'sine', dur: stepDur * 3.5, vol: 0.05, attack: 0.02, when: t, bus });
    }
  }
}

function clampIdx(i, n) { return Math.max(0, Math.min(n - 1, i)); }

function makeNoise(ctx) {
  const len = ctx.sampleRate * 2;
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
  return buf;
}

/** Efekt tarifleri: a = AudioEngine, t = şimdiki zaman */
const SFX = {
  click: (a) => a.tone({ freq: 1800, type: 'square', dur: 0.03, vol: 0.04, cutoff: 3000 }),
  hover: (a) => a.tone({ freq: 2400, type: 'sine', dur: 0.02, vol: 0.015 }),

  info: (a) => a.tone({ freq: 880, dur: 0.12, vol: 0.12 }),
  good: (a, t) => {
    a.tone({ freq: 784, dur: 0.14, vol: 0.14, when: t });
    a.tone({ freq: 1175, dur: 0.22, vol: 0.14, when: t + 0.08 });
  },
  warn: (a, t) => {
    a.tone({ freq: 660, type: 'triangle', dur: 0.12, vol: 0.14, when: t });
    a.tone({ freq: 660, type: 'triangle', dur: 0.14, vol: 0.12, when: t + 0.15 });
  },
  bad: (a, t) => {
    a.tone({ freq: 220, type: 'sawtooth', dur: 0.28, vol: 0.09, slideTo: 150, cutoff: 900, when: t });
    a.tone({ freq: 233, type: 'sawtooth', dur: 0.28, vol: 0.06, slideTo: 155, cutoff: 900, when: t });
  },

  build: (a, t) => {
    a.tone({ freq: 140, type: 'sine', dur: 0.25, vol: 0.35, slideTo: 60, when: t });
    a.noise({ dur: 0.18, vol: 0.18, freq: 900, q: 0.8, type: 'lowpass', when: t });
    a.noise({ dur: 0.06, vol: 0.12, freq: 3000, q: 3, when: t + 0.12 });
  },
  place: (a, t) => {
    a.tone({ freq: 320, type: 'triangle', dur: 0.07, vol: 0.12, slideTo: 200, when: t });
    a.noise({ dur: 0.04, vol: 0.05, freq: 2500, q: 2, when: t });
  },
  demolish: (a, t) => {
    a.noise({ dur: 0.45, vol: 0.2, freq: 1200, q: 0.6, type: 'lowpass', sweepTo: 200, when: t });
    a.tone({ freq: 90, dur: 0.35, vol: 0.25, slideTo: 45, when: t });
  },
  whoosh: (a, t) => a.noise({ dur: 0.35, vol: 0.09, freq: 400, q: 1.2, sweepTo: 2200, when: t }),

  levelup: (a, t) => {
    [523, 659, 784, 1047].forEach((f, i) => a.tone({ freq: f, type: 'triangle', dur: 0.3, vol: 0.13, when: t + i * 0.09 }));
    a.tone({ freq: 1568, dur: 0.6, vol: 0.08, when: t + 0.36 });
  },
  cash: (a, t) => {
    a.tone({ freq: 1319, type: 'square', dur: 0.08, vol: 0.05, cutoff: 5000, when: t });
    a.tone({ freq: 1976, type: 'square', dur: 0.3, vol: 0.05, cutoff: 5000, when: t + 0.07 });
  },
  alert: (a, t) => {
    for (let i = 0; i < 2; i++) {
      a.tone({ freq: 988, type: 'triangle', dur: 0.12, vol: 0.13, when: t + i * 0.3 });
      a.tone({ freq: 740, type: 'triangle', dur: 0.14, vol: 0.13, when: t + i * 0.3 + 0.13 });
    }
  },
  alarm: (a, t) => {
    for (let i = 0; i < 3; i++) {
      a.tone({ freq: 520, type: 'sawtooth', dur: 0.26, vol: 0.07, slideTo: 780, cutoff: 1800, when: t + i * 0.32 });
    }
  },
  squeak: (a, t) => {
    const f = 3200 + Math.random() * 900;
    a.tone({ freq: f, dur: 0.07, vol: 0.035, slideTo: f * 1.25, when: t });
    if (Math.random() > 0.4) a.tone({ freq: f * 1.1, dur: 0.06, vol: 0.03, slideTo: f * 1.35, when: t + 0.09 });
  },

  // Etik kurul toplantısı
  gavel: (a, t) => {
    for (let i = 0; i < 3; i++) {
      const w = t + i * 0.22;
      a.tone({ freq: 180, dur: 0.12, vol: 0.4, slideTo: 90, when: w });
      a.noise({ dur: 0.05, vol: 0.25, freq: 1400, q: 1.5, when: w });
    }
  },
  pen: (a, t) => a.noise({ dur: 0.08, vol: 0.08, freq: 4200, q: 2, sweepTo: 2600, when: t }),
  unpen: (a, t) => a.noise({ dur: 0.05, vol: 0.05, freq: 2600, q: 2, sweepTo: 3800, when: t }),
  stamp: (a, t) => {
    a.tone({ freq: 110, dur: 0.16, vol: 0.4, slideTo: 60, when: t });
    a.noise({ dur: 0.09, vol: 0.2, freq: 700, q: 0.7, type: 'lowpass', when: t });
  },
  paper: (a, t) => {
    a.noise({ dur: 0.22, vol: 0.1, freq: 3000, q: 0.6, sweepTo: 1200, when: t });
    a.noise({ dur: 0.15, vol: 0.07, freq: 5000, q: 0.8, when: t + 0.12 });
  },
  correct: (a, t) => {
    [659, 784, 1047].forEach((f, i) => a.tone({ freq: f, type: 'triangle', dur: 0.25, vol: 0.12, when: t + 0.12 + i * 0.08 }));
  },
  wrong: (a, t) => {
    a.tone({ freq: 392, type: 'triangle', dur: 0.2, vol: 0.12, when: t + 0.12 });
    a.tone({ freq: 311, type: 'triangle', dur: 0.35, vol: 0.12, when: t + 0.3 });
  },
  page: (a, t) => a.noise({ dur: 0.18, vol: 0.08, freq: 1800, q: 0.5, sweepTo: 4000, when: t }),
  fanfare: (a, t) => {
    const notes = [523, 659, 784, 659, 784, 1047];
    notes.forEach((f, i) => a.tone({ freq: f, type: 'triangle', dur: i === notes.length - 1 ? 0.8 : 0.18, vol: 0.12, when: t + i * 0.13 }));
    a.tone({ freq: 262, type: 'triangle', dur: 1.2, vol: 0.1, when: t + 0.65 });
  },
  sad: (a, t) => {
    [440, 415, 392, 370].forEach((f, i) => a.tone({ freq: f, type: 'triangle', dur: 0.4, vol: 0.1, when: t + i * 0.28 }));
  }
};

export const SFX_NAMES = Object.keys(SFX);
