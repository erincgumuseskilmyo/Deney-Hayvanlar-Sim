import { el, clear } from './dom.js';
import { QUALITY_PRESETS } from '../world/QualityManager.js';

const MODE_LABELS = [
  { id: 'auto', label: 'Otomatik' },
  { id: 'low', label: 'Düşük' },
  { id: 'medium', label: 'Orta' },
  { id: 'high', label: 'Yüksek' }
];

/**
 * Üst çubukta grafik kalitesi açılır menüsü (GameAudio ile aynı görünüm).
 * Aktif kademeyi ve anlık FPS bilgisini gösterir.
 */
export class QualityControl {
  constructor(quality) {
    this.quality = quality;
    this.pop = null;
    this.fpsTimer = null;
    this._build();
  }

  _build() {
    const row = document.querySelector('#hud .time-row');
    if (!row) return;

    const btn = el('button', {
      class: 'audio-btn quality-btn',
      title: 'Grafik kalitesi ayarları',
      type: 'button'
    }, '⚙');
    const pop = el('div', { class: 'audio-pop quality-pop panel hidden' });
    const wrap = el('div', { class: 'audio-wrap quality-wrap' }, [btn, pop]);
    row.prepend(wrap);
    this.pop = pop;

    const statusLine = el('div', { class: 'hint quality-status' });
    const buttons = new Map();

    const updateStatus = () => {
      const q = this.quality;
      const activeLabel = q.preset.label;
      const modeText = q.mode === 'auto' ? `Otomatik (${activeLabel})` : activeLabel;
      statusLine.textContent = `Etkin: ${modeText} · ~${q.fps} FPS`;
      for (const [id, b] of buttons) {
        b.classList.toggle('active', q.mode === id);
      }
      btn.title = `Grafik kalitesi: ${modeText}`;
    };

    const grid = el('div', { class: 'quality-modes' });
    for (const m of MODE_LABELS) {
      const b = el('button', {
        type: 'button',
        class: this.quality.mode === m.id ? 'active' : '',
        onClick: () => {
          this.quality.setMode(m.id);
          updateStatus();
        }
      }, m.label);
      buttons.set(m.id, b);
      grid.append(b);
    }

    const tip = el('div', {
      class: 'hint',
      text: `Önerilen: ${QUALITY_PRESETS[this.quality.recommendedTier].label} (bu cihaz)`
    });

    clear(pop);
    pop.append(el('b', { text: 'Grafik Kalitesi' }), grid, statusLine, tip);
    updateStatus();

    const stopFpsTimer = () => {
      if (this.fpsTimer) { clearInterval(this.fpsTimer); this.fpsTimer = null; }
    };

    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const hidden = pop.classList.toggle('hidden');
      if (!hidden) {
        updateStatus();
        stopFpsTimer();
        this.fpsTimer = setInterval(updateStatus, 500);
      } else {
        stopFpsTimer();
      }
    });

    document.addEventListener('pointerdown', (e) => {
      if (!wrap.contains(e.target) && !pop.classList.contains('hidden')) {
        pop.classList.add('hidden');
        stopFpsTimer();
      }
    });

    this.quality.onChange(() => updateStatus());
  }
}
