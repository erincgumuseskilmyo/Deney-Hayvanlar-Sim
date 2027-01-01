import { $, el, clear } from './dom.js';
import { money } from '../core/utils.js';
import { BOARD_MEMBERS } from '../data/ethicsBoard.js';
import { SCORE } from '../systems/MeetingSystem.js';
import { DECISION_INFO } from '../systems/EthicsSystem.js';
import { getSpecies } from '../data/species.js';
import { getCageType } from '../data/cages.js';
import { MeetingScene } from '../world/MeetingScene.js';

const STAT_LABEL = {
  ethics: 'Etik', scientificReputation: 'Bilimsel itibar', animalWelfare: 'Refah'
};

/**
 * AYLIK ETİK KURUL TOPLANTISI — mini oyun ekranı.
 * Solda 3B toplantı odası (Blender'da tasarlanan üyeler), sağda başvuru formu.
 * Oyuncu hatalı satırlara tıklayıp işaretler, sonra başvuruyu onaylar ya da
 * hatalı olarak geri gönderir.
 */
export class MeetingUI {
  constructor(meeting, time, bus, quality = null) {
    this.meeting = meeting;
    this.time = time;
    this.bus = bus;
    this.quality = quality;
    this.active = false;
    this.flags = new Set();
    this.scene3d = null;

    this.layer = el('div', { id: 'meeting-layer', class: 'hidden' });
    this.stage = el('div', { class: 'meeting-stage' });
    this.canvas = el('canvas', { class: 'meeting-canvas' });
    this.labels = el('div', { class: 'meeting-labels' });
    this.bubble = el('div', { class: 'meeting-bubble hidden' });
    this.stage.append(this.canvas, this.labels, this.bubble);
    this.panel = el('div', { class: 'meeting-panel' });
    this.layer.append(this.stage, this.panel);
    $('#app').append(this.layer);

    bus.on('ethics:meetingStarted', (m) => this.open(m));
    window.addEventListener('resize', () => this.scene3d?.resize());
  }

  _ensureScene() {
    if (this.scene3d) return;
    this.scene3d = new MeetingScene(this.canvas, this.quality);
    this.labelEls = BOARD_MEMBERS.map((m) =>
      el('div', { class: 'meeting-label', style: `--c:${m.color}` }, [
        el('b', { text: m.name }), el('span', { text: m.role })
      ]));
    this.labels.append(...this.labelEls);
  }

  open(meeting) {
    this.active = true;
    this.prevSpeed = this.time.speed || 1;
    this.time.pause();
    this.layer.classList.remove('hidden');
    this._ensureScene();
    requestAnimationFrame(() => this.scene3d.resize());
    this.say(0, BOARD_MEMBERS[0].open);
    this.renderIntro(meeting);
  }

  close() {
    this.active = false;
    this.layer.classList.add('hidden');
    // Toplantı sırasında açılmış bir bildirim penceresi varsa oyun duraklı kalır
    const modalOpen = document.querySelector('#modal-layer:not(.hidden)');
    this.time.setSpeed(modalOpen ? 0 : this.prevSpeed);
    this.bus.emit('ethics:meetingClosed');
  }

  /** Ana döngüden her kare çağrılır */
  update(dt) {
    if (!this.active || !this.scene3d) return;
    this.scene3d.render(dt);
    this.labelEls.forEach((node, i) => {
      const p = this.scene3d.headScreen(i);
      if (!p) { node.style.display = 'none'; return; }
      node.style.display = '';
      node.style.transform = `translate(${p.x}px, ${p.y}px) translate(-50%, -100%)`;
      node.classList.toggle('speaking', i === this.scene3d.speaker);
    });
    if (this.bubbleUntil && performance.now() > this.bubbleUntil) {
      this.bubble.classList.add('hidden');
      this.scene3d.setSpeaker(-1);
      this.bubbleUntil = 0;
    }
  }

  say(i, text, ms = 3600) {
    const m = BOARD_MEMBERS[i];
    this.scene3d?.setSpeaker(i);
    clear(this.bubble);
    this.bubble.append(el('b', { text: `${m.name}: ` }), text);
    this.bubble.style.setProperty('--c', m.color);
    this.bubble.classList.remove('hidden');
    this.bubbleUntil = performance.now() + ms;
  }

  // ---------- ekranlar ----------

  renderIntro(m) {
    clear(this.panel);
    this.panel.append(
      el('div', { class: 'meeting-kicker', text: `Gün ${m.day} · ${m.hasMeetingRoom ? 'Toplantı Salonu · ' : ''}Aylık olağan toplantı` }),
      el('h2', { text: `${m.number}. Yerel Etik Kurul Toplantısı` }),
      el('p', { text: `Gündemde ${m.projects.length} araştırma başvurusu var. Kurul üyesi olarak ` +
        'her başvuru formunu satır satır kontrol edin.' }),
      el('ol', { class: 'meeting-howto' }, [
        el('li', { html: 'Hatalı ya da eksik gördüğünüz satırlara <b>tıklayarak işaretleyin</b>.' }),
        el('li', { html: 'Formda hiç hata yoksa <b>Onayla</b>; hata varsa <b>Hatalı — Geri Gönder</b>.' }),
        el('li', { html: 'Onaylanan projeler tesisinizden <b>hayvan ve kafes kiralar</b>; kira her gün kasanıza girer.' })
      ]),
      el('div', { class: 'meeting-hint' }, [
        el('b', { text: 'Nelere bakılır? ' }),
        'Sertifika eksiği · hayvansız alternatif yöntem · grup sayısıyla tutmayan hayvan sayısı · ' +
        'tanımlanmamış ağrı/stres önlemi · gerekçesiz tür seçimi veya bireysel barındırma · ' +
        'boş bırakılan zorunlu alanlar (temin yeri, tehlikeler, tıbbi atık).'
      ]),
      el('p', { class: 'hint', text: `Puan: doğru karar +${SCORE.correctVerdict}, doğru işaret +${SCORE.correctFlag}, ` +
        `yanlış işaret ${SCORE.falseFlag}, gözden kaçan hata ${SCORE.missedFlag}.` }),
      el('div', { class: 'meeting-actions' }, [
        el('button', { class: 'primary big', onClick: () => this.renderItem() }, 'Toplantıyı Başlat')
      ])
    );
  }

  renderItem() {
    const mt = this.meeting;
    const m = mt.current;
    const p = mt.activeProject;
    if (!p) { this.renderSummary(mt.finish()); return; }
    this.flags = new Set();
    this.bus.emit('sfx', 'page');
    const sheet = mt.reviewSheet(p);
    clear(this.panel);

    this.panel.append(el('div', { class: 'meeting-top' }, [
      el('span', { class: 'meeting-kicker', text: `Başvuru ${m.index + 1} / ${m.projects.length}` }),
      el('span', { class: 'meeting-score', text: `Puan: ${m.score}` })
    ]));
    this.panel.append(el('div', { class: 'meeting-progress' },
      m.projects.map((_, i) => el('i', { class: i < m.index ? 'done' : i === m.index ? 'now' : '' }))));

    const form = el('div', { class: 'app-form' }, [
      el('div', { class: 'app-form-head' }, [
        el('span', { text: 'HAYVAN DENEYLERİ ETİK KURUL BAŞVURU FORMU' }),
        el('span', { text: `No: ${p.id.toUpperCase()}` })
      ])
    ]);
    for (const row of sheet) {
      const node = el('button', { class: 'app-row', 'data-key': row.key, type: 'button' }, [
        el('span', { class: 'app-label', text: row.label }),
        el('span', { class: 'app-value', text: row.value }),
        el('span', { class: 'app-mark', text: '' })
      ]);
      node.addEventListener('click', () => {
        if (this.flags.has(row.key)) this.flags.delete(row.key);
        else this.flags.add(row.key);
        this.bus.emit('sfx', this.flags.has(row.key) ? 'pen' : 'unpen');
        node.classList.toggle('flagged', this.flags.has(row.key));
        node.querySelector('.app-mark').textContent = this.flags.has(row.key) ? '✗' : '';
        count.textContent = `${this.flags.size} satır hatalı işaretlendi`;
      });
      form.append(node);
    }
    this.panel.append(form);

    const count = el('span', { class: 'hint', text: '0 satır hatalı işaretlendi' });
    this.panel.append(el('div', { class: 'meeting-actions' }, [
      count,
      el('button', { class: 'danger big', onClick: () => this.submit('return') }, '✖ Hatalı — Geri Gönder'),
      el('button', { class: 'primary big', onClick: () => this.submit('approve') }, '✔ Onayla')
    ]));

    // Kısa sırayla bir üye söz alır
    const speaker = 1 + (m.index % (BOARD_MEMBERS.length - 1));
    this.say(speaker, BOARD_MEMBERS[speaker].open);
  }

  submit(verdict) {
    const res = this.meeting.submit([...this.flags], verdict);
    if (!res) return;
    this.scene3d?.react(res.verdictCorrect ? 'nod' : 'shake');
    const who = res.verdictCorrect ? 0 : 1 + Math.floor(Math.random() * (BOARD_MEMBERS.length - 1));
    const line = !res.verdictCorrect ? 'miss' : verdict === 'approve' ? 'ok' : 'back';
    this.say(who, BOARD_MEMBERS[who][line], 4200);
    this.renderResult(res);
  }

  renderResult(res) {
    // Formu yerinde "düzeltilmiş" hâle getir
    const errors = new Set(res.errors);
    for (const node of this.panel.querySelectorAll('.app-row')) {
      const k = node.dataset.key;
      node.disabled = true;
      const flagged = this.flags.has(k);
      node.classList.remove('flagged');
      if (errors.has(k) && flagged) node.classList.add('hit');
      else if (errors.has(k)) node.classList.add('missed');
      else if (flagged) node.classList.add('false');
      node.querySelector('.app-mark').textContent =
        errors.has(k) && flagged ? '✓' : errors.has(k) ? '!' : flagged ? '?' : '';
    }
    const actions = this.panel.querySelector('.meeting-actions');
    clear(actions);

    const p = res.project;
    const verdictText = res.verdictCorrect ? 'Doğru karar' : 'Hatalı karar';
    const box = el('div', { class: `meeting-result ${res.verdictCorrect ? 'good' : 'bad'}` }, [
      el('div', { class: 'meeting-result-head' }, [
        el('b', { text: `${verdictText} · Kurul kararı: ${DECISION_INFO[res.decision].label}` }),
        el('span', { class: 'meeting-points', text: `${res.points > 0 ? '+' : ''}${res.points} puan` })
      ]),
      el('p', { text: res.errors.length
        ? `Formda ${res.errors.length} hata vardı; ${res.correctFlags.length} tanesini buldunuz` +
          (res.falseFlags.length ? `, ${res.falseFlags.length} satırı gereksiz işaretlediniz.` : '.')
        : 'Formda hata yoktu' + (res.falseFlags.length ? `; ${res.falseFlags.length} satırı gereksiz işaretlediniz.` : '.') }),
      el('p', { class: 'hint', text: res.feedback }),
      el('div', { class: 'meeting-legend' }, [
        el('span', { class: 'lg hit', text: '✓ bulunan hata' }),
        el('span', { class: 'lg missed', text: '! gözden kaçan' }),
        el('span', { class: 'lg false', text: '? gereksiz işaret' })
      ])
    ]);
    if (res.rental) {
      const r = res.rental;
      box.append(el('div', { class: 'meeting-rent' }, [
        el('b', { text: 'Kira sözleşmesi imzalandı' }),
        el('span', { text: `${r.animals} ${getSpecies(p.species).name} × ${r.animalDaily} ₺/gün` }),
        el('span', { text: `${r.cages} ${getCageType(r.cageType).name} × ${r.cageDaily} ₺/gün` }),
        el('span', { html: `Günlük <b>${money(r.daily)}</b> · ${p.duration} günde ≈ <b>${money(r.total)}</b>` })
      ]));
    } else if (res.decision === 'ŞARTLI OLARAK UYGUN') {
      box.append(el('p', { class: 'hint', text:
        'Form hatasızdı ancak ön çalışma verisi olmadan çok sayıda hayvan isteniyor. Kurul onayı ' +
        'ön deney şartına bağladı; ön deney tamamlanınca başvuru tekrar gündeme gelir.' }));
    }
    this.panel.insertBefore(box, actions);
    const last = this.meeting.finished;
    actions.append(el('button', { class: 'primary big', onClick: () => this.renderItem() },
      last ? 'Toplantıyı Bitir' : 'Sonraki Başvuru →'));
    box.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }

  renderSummary(s) {
    clear(this.panel);
    this.say(0, s.ratio >= 0.5
      ? 'Gündem tamamlandı. Katkılarınız için teşekkürler, toplantıyı kapatıyorum.'
      : 'Gündem tamamlandı, ancak bu ay birçok noktayı gözden kaçırdık.', 6000);
    this.scene3d?.react(s.ratio >= 0.5 ? 'nod' : 'shake');
    const stars = '★'.repeat(s.stars) + '☆'.repeat(3 - s.stars);
    this.panel.append(
      el('div', { class: 'meeting-kicker', text: 'Toplantı tutanağı' }),
      el('h2', { text: `${s.number}. Toplantı Sonucu` }),
      el('div', { class: 'meeting-stars', text: stars }),
      el('div', { class: 'meeting-summary' }, [
        el('div', {}, [el('span', { text: 'Puan' }), el('b', { text: `${s.score} / ${s.max}` })]),
        el('div', {}, [el('span', { text: 'Onaylanan proje' }), el('b', { text: s.approved })]),
        el('div', {}, [el('span', { text: 'Yeni günlük kira' }), el('b', { text: money(s.dailyRent) })])
      ]),
      el('ul', { class: 'meeting-list' }, s.results.map((r) =>
        el('li', { class: r.verdictCorrect ? 'good' : 'bad' }, [
          el('span', { text: r.verdictCorrect ? '✔' : '✖' }),
          el('span', { text: r.project.title }),
          el('em', { text: DECISION_INFO[r.decision].label })
        ]))),
      el('p', { class: 'hint', text: 'Kurul performansının etkisi: ' + (Object.entries(s.effects)
        .map(([k, v]) => `${STAT_LABEL[k] ?? k} ${v > 0 ? '+' : ''}${v}`).join(', ') || 'yok') }),
      el('p', { class: 'hint', text: 'Onaylanan projeler yeterli stok hayvan bulunduğunda başlar ve ' +
        'süre boyunca her gün kira öder; proje bitince ayrıca tamamlama primi alınır.' }),
      el('div', { class: 'meeting-actions' }, [
        el('button', { class: 'primary big', onClick: () => this.close() }, 'Toplantıyı Kapat')
      ])
    );
  }
}
