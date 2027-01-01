import { $, el, clear, bar, tone } from './dom.js';
import { money, formatGameDate } from '../core/utils.js';

const STATS = [
  { key: 'money', label: 'Bütçe', fmt: (v) => money(v), bar: false },
  { key: 'animalWelfare', label: 'Refah' },
  { key: 'biosecurity', label: 'Biyogüvenlik' },
  { key: 'ethics', label: 'Etik' },
  { key: 'scientificReputation', label: 'Bilimsel itibar' },
  { key: 'staffMorale', label: 'Personel morali' },
  { key: 'facilityLevel', label: 'Tesis', fmt: (v) => `Seviye ${v}`, bar: false }
];

export class HUD {
  constructor(state, time, bus) {
    this.state = state;
    this.time = time;
    this.bus = bus;
    this.row = $('#stat-row');
    this.dateLabel = $('#date-label');
    this.speedRoot = $('#speed-buttons');
    this.statEls = [];
    this._lastDay = null;
    this._initStats();
    this.renderSpeeds();
    this.update();
  }

  _initStats() {
    clear(this.row);
    for (const s of STATS) {
      const valueEl = el('b', { text: '—' });
      const box = el('div', { class: 'stat' }, [
        el('span', { text: s.label }),
        valueEl
      ]);
      let fillEl = null;
      if (s.bar !== false) {
        const b = bar(0);
        fillEl = b.firstChild;
        box.append(b);
      }
      this.row.append(box);
      this.statEls.push({ def: s, valueEl, fillEl, lastText: null, lastVal: null, lastNeg: null });
    }
  }

  renderSpeeds() {
    clear(this.speedRoot);
    const labels = { 0: '⏸', 1: '▶', 2: '▶▶', 4: '▶▶▶' };
    for (const s of this.time.speeds) {
      this.speedRoot.append(el('button', {
        class: this.time.speed === s ? 'active' : '',
        onClick: () => { this.time.setSpeed(s); this.renderSpeeds(); }
      }, labels[s]));
    }
  }

  update() {
    const st = this.state;
    for (const item of this.statEls) {
      const { def, valueEl, fillEl } = item;
      const v = st[def.key];
      const text = def.fmt ? def.fmt(v) : String(Math.round(v));
      if (text !== item.lastText) {
        item.lastText = text;
        valueEl.textContent = text;
      }
      if (def.key === 'money') {
        const neg = st.money < 0;
        if (neg !== item.lastNeg) {
          item.lastNeg = neg;
          valueEl.style.color = neg ? '#c1564f' : '';
        }
      }
      if (fillEl) {
        const pct = Math.max(0, Math.min(100, Math.round(v)));
        if (pct !== item.lastVal) {
          item.lastVal = pct;
          fillEl.style.width = `${pct}%`;
          const t = tone(pct);
          fillEl.style.background = t === 'good' ? '#4f9d69' : t === 'bad' ? '#c1564f' : '#d79b3c';
        }
      }
    }
    if (st.day !== this._lastDay) {
      this._lastDay = st.day;
      this.dateLabel.textContent = formatGameDate(st.day);
    }
  }
}
