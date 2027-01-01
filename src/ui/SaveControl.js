import { el, clear } from './dom.js';
import { money, formatGameDate } from '../core/utils.js';

function formatTime(ts) {
  if (!ts) return '';
  try {
    const d = new Date(ts);
    const hh = String(d.getHours()).padStart(2, '0');
    const mm = String(d.getMinutes()).padStart(2, '0');
    return `${hh}:${mm}`;
  } catch {
    return '';
  }
}

/**
 * Üst çubukta kayıt / yükleme / dışa-içe aktarma açılır menüsü
 * (QualityControl ve GameAudio ile aynı görünüm).
 */
export class SaveControl {
  constructor({ onSave, onLoad, onExport, onImport, onNewGame, getSummary }) {
    this.onSave = onSave;
    this.onLoad = onLoad;
    this.onExport = onExport;
    this.onImport = onImport;
    this.onNewGame = onNewGame;
    this.getSummary = getSummary;
    this.pop = null;
    this.statusEl = null;
    this.loadBtn = null;
    this.fileInput = null;
    this._build();
  }

  _build() {
    const row = document.querySelector('#hud .time-row');
    if (!row) return;

    const btn = el('button', {
      class: 'audio-btn save-btn',
      title: 'Kayıt yönetimi (Ctrl+S)',
      type: 'button'
    }, '💾');
    const pop = el('div', { class: 'audio-pop save-pop panel hidden' });
    const wrap = el('div', { class: 'audio-wrap save-wrap' }, [btn, pop]);
    row.prepend(wrap);
    this.pop = pop;

    const statusEl = el('div', { class: 'hint save-status' });
    this.statusEl = statusEl;

    const fileInput = el('input', {
      type: 'file',
      accept: '.json,application/json',
      style: 'display:none'
    });
    fileInput.addEventListener('change', () => {
      const f = fileInput.files?.[0];
      fileInput.value = '';
      if (f) this.onImport?.(f);
    });
    this.fileInput = fileInput;

    const saveBtn = el('button', {
      type: 'button',
      class: 'primary',
      onClick: () => {
        this.onSave?.();
        this.refresh();
      }
    }, '💾 Şimdi Kaydet');

    const loadBtn = el('button', {
      type: 'button',
      onClick: () => {
        pop.classList.add('hidden');
        this.onLoad?.();
      }
    }, '📂 Kayıttan Yükle');
    this.loadBtn = loadBtn;

    const exportBtn = el('button', {
      type: 'button',
      onClick: () => {
        this.onExport?.();
      }
    }, '⬇ Dışa Aktar');

    const importBtn = el('button', {
      type: 'button',
      onClick: () => fileInput.click()
    }, '⬆ İçe Aktar');

    const newGameBtn = el('button', {
      type: 'button',
      class: 'danger',
      onClick: () => {
        pop.classList.add('hidden');
        this.onNewGame?.();
      }
    }, '🔄 Yeni Oyun');

    const actions = el('div', { class: 'save-actions' }, [
      saveBtn,
      loadBtn,
      el('div', { class: 'save-row' }, [exportBtn, importBtn]),
      newGameBtn,
      fileInput
    ]);

    clear(pop);
    pop.append(el('b', { text: 'Kayıt Yönetimi' }), statusEl, actions);
    this.refresh();

    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const hidden = pop.classList.toggle('hidden');
      if (!hidden) this.refresh();
    });

    document.addEventListener('pointerdown', (e) => {
      if (!wrap.contains(e.target)) pop.classList.add('hidden');
    });
  }

  refresh() {
    if (!this.statusEl || !this.loadBtn) return;
    const s = this.getSummary?.();
    if (!s) {
      this.statusEl.textContent = 'Henüz kayıt yok.';
      this.loadBtn.disabled = true;
      return;
    }
    const timeStr = formatTime(s.savedAt);
    this.statusEl.textContent =
      `${formatGameDate(s.day)} · ${money(s.money)} · ${s.rooms} oda · ${s.animals} hayvan` +
      (timeStr ? ` (${timeStr})` : '');
    this.loadBtn.disabled = false;
  }
}
