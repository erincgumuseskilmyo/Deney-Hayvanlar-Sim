import { el, clear } from '../ui/dom.js';
import { AudioEngine } from './AudioEngine.js';

/**
 * Oyun olaylarını sese bağlar ve üst çubuğa ses ayar düğmesini ekler.
 * Sistemler ses motorunu tanımaz; yalnızca EventBus olaylarını dinleriz.
 * UI'dan doğrudan efekt çalmak için: bus.emit('sfx', 'ad').
 */
export class GameAudio {
  constructor(bus, state, sceneMgr) {
    this.bus = bus;
    this.state = state;
    const a = this.engine = new AudioEngine();
    const on = (ev, fn) => bus.on(ev, fn);

    on('sfx', (name) => a.play(name));
    on('notify', ({ level = 'info' } = {}) => a.play(level, 120));
    on('room:built', () => a.play('build'));
    on('corridor:built', () => a.play('place', 60));
    on('facility:levelUp', () => a.play('levelup'));
    on('event:triggered', () => a.play('alert'));
    on('disease:outbreak', () => a.play('alarm'));
    on('welfare:alarm', () => a.play('alarm', 5000));
    on('research:completed', () => a.play('cash'));
    on('breeding:births', () => a.play('squeak', 1500));
    on('certification:finished', () => a.play('levelup'));
    on('ethics:hadyekEstablished', () => a.play('gavel'));
    on('game:over', () => a.play(state.animalWelfare >= 50 ? 'fanfare' : 'sad'));
    on('economy:bankrupt', () => a.play('sad'));

    // Etik kurul toplantısı: tokmak, resmî müzik, karar sesleri
    on('ethics:meetingStarted', () => { a.setMood('meeting'); a.play('gavel'); });
    on('ethics:meetingItem', (r) => {
      a.play(r.verdict === 'approve' ? 'stamp' : 'paper');
      a.play(r.verdictCorrect ? 'correct' : 'wrong');
      if (r.rental) setTimeout(() => a.play('cash'), 450);
    });
    on('ethics:meetingEnded', (s) => setTimeout(() => a.play(s.stars >= 2 ? 'fanfare' : 'sad'), 250));
    on('ethics:meetingClosed', () => a.setMood('facility'));

    // Kamera dönüşü
    sceneMgr?.onRotate(() => a.play('whoosh'));

    // Ortam: kafeslerden ara sıra hafif cıyaklama
    on('time:day', () => {
      if (state.livingAnimals.length && Math.random() < 0.12) a.play('squeak');
    });

    // Tüm düğmelere hafif tık sesi
    document.addEventListener('click', (e) => {
      const b = e.target.closest?.('button');
      if (b && !b.disabled && !b.classList.contains('app-row')) a.play('click', 20);
    }, true);

    this._buildPanel();
  }

  /** Müziği aç/kapat (M tuşu) */
  toggleMusic() { this.engine.set('musicOn', !this.engine.settings.musicOn); }

  _buildPanel() {
    const a = this.engine;
    const row = document.querySelector('#hud .time-row');
    if (!row) return;
    const btn = el('button', { class: 'audio-btn', title: 'Ses ve müzik ayarları' });
    const pop = el('div', { class: 'audio-pop panel hidden' });
    const wrap = el('div', { class: 'audio-wrap' }, [btn, pop]);
    row.prepend(wrap);

    const render = () => {
      const s = a.settings;
      btn.textContent = !s.musicOn && !s.sfxOn ? '🔇' : s.musicOn ? '🎵' : '🔊';
      clear(pop);
      const line = (label, onKey, volKey) => el('div', { class: 'audio-line' }, [
        el('label', {}, [
          el('input', { type: 'checkbox', checked: s[onKey] ? '' : null,
                        onChange: (e) => a.set(onKey, e.target.checked) }),
          ` ${label}`
        ]),
        el('input', { type: 'range', min: '0', max: '1', step: '0.05', value: String(s[volKey]),
                      onInput: (e) => a.set(volKey, Number(e.target.value)) })
      ]);
      pop.append(
        el('b', { text: 'Ses' }),
        line('Müzik', 'musicOn', 'music'),
        line('Efektler', 'sfxOn', 'sfx'),
        el('div', { class: 'hint', text: 'M: müziği aç/kapat' })
      );
    };
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      pop.classList.toggle('hidden');
    });
    document.addEventListener('pointerdown', (e) => {
      if (!wrap.contains(e.target)) pop.classList.add('hidden');
    });
    // Kaydırıcı sürüklenirken panel yeniden çizilmesin; yalnız simge güncellensin
    a.onChange(() => {
      const s = a.settings;
      btn.textContent = !s.musicOn && !s.sfxOn ? '🔇' : s.musicOn ? '🎵' : '🔊';
      for (const cb of pop.querySelectorAll('input[type=checkbox]')) {
        cb.checked = cb.parentElement.textContent.includes('Müzik') ? s.musicOn : s.sfxOn;
      }
    });
    render();
  }
}
