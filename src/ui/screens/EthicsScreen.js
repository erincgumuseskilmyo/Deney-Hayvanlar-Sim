import { el, kv } from '../dom.js';
import { money } from '../../core/utils.js';
import {
  DECISIONS, DECISION_INFO, DECISION_DEADLINE_DAYS, HADYEK_COST, HADYEK_REQUIREMENT_LABELS
} from '../../systems/EthicsSystem.js';
import { TECH } from '../../data/tech.js';
import { REVIEW_GUIDE } from '../../data/researchTemplates.js';
import { getSpecies } from '../../data/species.js';

/** Etik kurul (HADYEK) değerlendirme ekranı */
export function ethicsScreen(state, systems, bus, modal) {
  const st = state;
  const wrap = el('div');

  if (!st.hadyekEstablished) {
    const check = systems.ethics.canEstablishHadyek();
    wrap.append(el('p', {}, 'Yerel etik kurul (HADYEK) henüz kurulmadı. ' +
      'Kurulum için aşağıdaki dört koşulun sağlanması gerekir (Bölüm 2, s. 28-29):'));

    const reqList = el('div', { class: 'list-item' });
    for (const [key, label] of Object.entries(HADYEK_REQUIREMENT_LABELS)) {
      const ok = Boolean(check[key]);
      reqList.append(el('div', { class: 'kv' }, [
        el('span', { text: label }),
        el('span', {
          class: `tag ${ok ? 'good' : 'bad'}`,
          text: ok ? '✓ Tamam' : '✗ Eksik'
        })
      ]));
    }
    wrap.append(reqList);

    const actions = el('div', { class: 'modal-actions' });
    if (!st.hasWelfareUnit) {
      const welfareCost = TECH.welfare_unit.cost;
      const canWelfare = systems.facility.canUnlockTech('welfare_unit');
      actions.append(el('button', {
        class: canWelfare.ok ? 'primary' : '',
        disabled: canWelfare.ok ? null : 'disabled',
        title: canWelfare.ok ? '' : canWelfare.reason,
        onClick: () => {
          const res = systems.facility.unlockTech('welfare_unit');
          bus.emit('notify', {
            text: res.ok ? 'Hayvan Refahı Birimi kuruldu.' : res.reason,
            level: res.ok ? 'good' : 'bad'
          });
          if (res.ok) {
            modal.close();
            bus.emit('ui:openTab', 'ethics');
          }
        }
      }, `Hayvan Refahı Birimi Kur (${money(welfareCost)})`));
    }

    const canBuyHadyek = check.ok && st.canAfford(HADYEK_COST);
    actions.append(el('button', {
      class: 'primary',
      disabled: canBuyHadyek ? null : 'disabled',
      onClick: () => {
        const res = systems.ethics.establishHadyek();
        if (res.ok) {
          bus.emit('notify', { text: 'HADYEK kuruldu.', level: 'good' });
          bus.emit('facility:changed');
          modal.close();
          bus.emit('ui:openTab', 'ethics');
        } else {
          bus.emit('notify', { text: res.reason ?? 'HADYEK kurulamadı.', level: 'bad' });
        }
      }
    }, `HADYEK Kur (${money(HADYEK_COST)})`));
    wrap.append(actions);

    if (!check.ok) {
      const missing = Object.entries(check)
        .filter(([k, v]) => k !== 'ok' && !v)
        .map(([k]) => HADYEK_REQUIREMENT_LABELS[k] ?? k)
        .join(', ');
      wrap.append(el('p', { class: 'hint', text: `Eksik koşullar: ${missing}.` }));
    } else if (!st.canAfford(HADYEK_COST)) {
      wrap.append(el('p', { class: 'hint', text: `Yetersiz bütçe (${money(HADYEK_COST)} gerekli).` }));
    }

    wrap.append(modal.knowledgeCard('ethics_committee'));
    return wrap;
  }

  const mt = systems.meeting;
  const hasMeetingRoom = st.hasRoom('meeting_room');
  wrap.append(el('div', { class: 'knowledge' }, [
    el('strong', { text: `Sonraki kurul toplantısı: Gün ${mt.nextMeetingDay}` }),
    el('p', { text: hasMeetingRoom
      ? 'Toplantı yeri: Toplantı Salonu ✓ — kurul üyeleri ay sonunda burada toplanır.'
      : 'Toplantı Salonu henüz inşa edilmedi — İnşaat → İdari birim altından ekleyebilirsiniz.' }),
    el('p', { text: 'Kurul ayda bir toplanır. Başvurular toplantıda görüşülür: formdaki hatalı ' +
      'satırları işaretleyin, hatasız başvuruları onaylayın. Onaylanan projeler tesisten hayvan ve ' +
      `kafes kiralar. Kararlar başvurudan itibaren ${DECISION_DEADLINE_DAYS} iş günü içinde verilmelidir.` })
  ]));

  wrap.append(el('h3', { text: 'Kurulun Verebileceği Kararlar' }));
  for (const d of Object.values(DECISIONS)) {
    wrap.append(el('div', { class: 'kv' }, [
      el('span', { text: DECISION_INFO[d].label }),
      el('span', { style: 'font-weight:400;text-align:right;max-width:65%',
                   text: DECISION_INFO[d].desc })
    ]));
  }

  wrap.append(el('h3', { text: 'Değerlendirme Rehberi' }));
  wrap.append(el('ul', { class: 'hint' }, REVIEW_GUIDE.map((g) => el('li', { text: g }))));

  wrap.append(el('h3', { text: `Gündeme Alınacak Başvurular (${st.applications.length})` }));
  if (!st.applications.length) {
    wrap.append(el('p', { class: 'hint', text:
      'Şu anda bekleyen başvuru yok. Bilimsel itibar arttıkça başvuru sıklığı artar.' }));
  }
  for (const p of st.applications) {
    const sp = getSpecies(p.species);
    const status = p.status === 'revision' ? 'Araştırmacıda düzeltiliyor'
      : p.status === 'conditional' ? 'Ön deney sürüyor' : 'Toplantıyı bekliyor';
    wrap.append(el('div', { class: 'list-item' }, [
      el('h4', { text: p.title }),
      el('div', {}, [
        el('span', { class: 'tag', text: p.principalInvestigator }),
        el('span', { class: 'tag', text: `${p.animalNumber} ${sp.name}` }),
        el('span', { class: 'tag', text: `Başvuru: Gün ${p.submittedDay}` }),
        el('span', { class: 'tag', text: status })
      ])
    ]));
  }

  const running = st.projects.filter((x) => ['approved', 'running'].includes(x.status));
  if (running.length) {
    wrap.append(el('h3', { text: 'Kira Sözleşmeleri (Onaylı Projeler)' }));
    let dailyTotal = 0;
    for (const p of running) {
      const r = p.rental ?? systems.research.rentalQuote(p);
      if (p.status === 'running') dailyTotal += r.daily;
      wrap.append(el('div', { class: 'list-item' }, [
        el('h4', { text: p.title }),
        el('div', {}, [
          el('span', { class: 'tag', text: p.status === 'running' ? `İlerleme %${Math.round(p.progress)}` : 'Stok hayvan bekliyor' }),
          el('span', { class: 'tag', text: `${r.animals} ${getSpecies(p.species).name} · ${r.cages} kafes` }),
          el('span', { class: 'tag good', text: `${money(r.daily)}/gün` }),
          p.rentCollected ? el('span', { class: 'tag', text: `Tahsil edilen: ${money(p.rentCollected)}` }) : null
        ])
      ]));
    }
    wrap.append(kv('Toplam günlük kira geliri', money(dailyTotal)));
  }

  if (mt.history.length) {
    wrap.append(el('h3', { text: 'Toplantı Geçmişi' }));
    for (const h of mt.history.slice(-6).reverse()) {
      wrap.append(kv(`${h.number}. toplantı (Gün ${h.day})`,
        `${'★'.repeat(h.stars)}${'☆'.repeat(3 - h.stars)} · ${h.score}/${h.max} puan · ${h.approved} onay`));
    }
  }

  const decided = systems.ethics.decisionHistory;
  if (decided.length) {
    const correct = decided.filter((d) => d.correct).length;
    wrap.append(el('h3', { text: 'Karar Performansı' }));
    wrap.append(kv('Toplam karar', decided.length));
    wrap.append(kv('Uygun karar', `${correct} (%${Math.round((correct / decided.length) * 100)})`));
  }

  return wrap;
}
