import { Game } from './core/Game.js';
import {
  createSnapshot, loadSnapshot, resetGame,
  saveToStorage, loadFromStorage, readSaveSummary,
  hasSavedGame, clearSavedGame
} from './core/SaveSystem.js';
import { QualityManager } from './world/QualityManager.js';
import { SceneManager } from './world/SceneManager.js';
import { WorldRenderer } from './world/WorldRenderer.js';
import { HUD } from './ui/HUD.js';
import { BuildPanel } from './ui/BuildPanel.js';
import { DetailPanel } from './ui/DetailPanel.js';
import { TabBar } from './ui/TabBar.js';
import { Modal } from './ui/Modal.js';
import { Toasts } from './ui/Toasts.js';
import { MeetingUI } from './ui/MeetingUI.js';
import { QualityControl } from './ui/QualityControl.js';
import { SaveControl } from './ui/SaveControl.js';
import { GameAudio } from './audio/GameAudio.js';
import { endGameScreen } from './ui/screens/EndGameScreen.js';
import { ROTATION_LABELS, normalizeRotation } from './entities/Room.js';
import { $, el, clear } from './ui/dom.js';
import { money, formatGameDate } from './core/utils.js';

// --- Oyunu kur ---
const game = new Game({ seed: Date.now() % 1000000 });
const { bus, state, time, systems } = game;

const quality = new QualityManager();
const sceneMgr = new SceneManager($('#scene'), game.gridSize, quality);
const world = new WorldRenderer(sceneMgr, state, bus, quality);

const modal = new Modal(bus, time);
const toasts = new Toasts(bus);
const hud = new HUD(state, time, bus);
const buildPanel = new BuildPanel(state, systems.facility, bus);
const detailPanel = new DetailPanel(state, systems, bus, modal);
const tabBar = new TabBar(state, systems, bus, modal);
const meetingUI = new MeetingUI(systems.meeting, time, bus, quality);
// Ses ve grafik ayarları
const audio = new GameAudio(bus, state, sceneMgr);
const qualityControl = new QualityControl(quality);

// Kayıt / yükleme durumu ve yardımcıları
const taught = new Set();
let welfareAlarmShown = 0;
let focusedOnce = false;

let syncCompassUI = () => {};

function collectMeta() {
  return {
    taught: [...taught],
    camera: {
      target: { x: sceneMgr.target.x, z: sceneMgr.target.z },
      zoom: sceneMgr.zoom,
      orientation: sceneMgr.orientation
    }
  };
}

function resetCameraToDefault() {
  const c = game.gridSize * 0.38;
  sceneMgr.target.set(c, 0, c);
  sceneMgr.zoom = 8.5;
  sceneMgr.zoomGoal = 8.5;
  sceneMgr.orientation = 0;
  sceneMgr.azimuth = sceneMgr._azimuthFor(0);
  sceneMgr.azimuthGoal = sceneMgr.azimuth;
  sceneMgr.focusTarget = null;
  sceneMgr._wallsDirty = true;
  sceneMgr._placeCamera();
  syncCompassUI();
}

function applyCameraFromMeta(meta) {
  const cam = meta?.camera;
  if (cam?.target && Number.isFinite(cam.target.x) && Number.isFinite(cam.target.z)) {
    sceneMgr.target.set(cam.target.x, 0, cam.target.z);
    sceneMgr._clampTarget?.();
    if (Number.isFinite(cam.zoom)) {
      sceneMgr.zoom = cam.zoom;
      sceneMgr.zoomGoal = cam.zoom;
    }
    if (Number.isFinite(cam.orientation)) {
      sceneMgr.orientation = ((Math.trunc(cam.orientation) % 4) + 4) % 4;
      sceneMgr.azimuth = sceneMgr._azimuthFor(sceneMgr.orientation);
      sceneMgr.azimuthGoal = sceneMgr.azimuth;
    }
    sceneMgr.focusTarget = null;
    sceneMgr._wallsDirty = true;
    sceneMgr._placeCamera();
    syncCompassUI();
    return;
  }
  if (state.rooms.length) {
    const r = state.rooms[0];
    sceneMgr.focusOn(r.x + r.w / 2, r.z + r.d / 2);
  } else {
    resetCameraToDefault();
  }
}

function syncAllAfterReplace(meta = {}, { resetCam = false } = {}) {
  modal.queue = [];
  if (modal.open) modal.close();
  if (meetingUI.active) {
    if (typeof meetingUI.close === 'function') meetingUI.close();
    else {
      meetingUI.active = false;
      meetingUI.layer?.classList.add('hidden');
    }
  }
  buildPanel.setMode('select');
  detailPanel.select(null);
  world.setSelection(null);

  taught.clear();
  for (const k of meta?.taught ?? []) taught.add(k);
  focusedOnce = state.rooms.length > 0;
  welfareAlarmShown = state.day;

  world.reloadModels();
  if (resetCam) resetCameraToDefault();
  else applyCameraFromMeta(meta);
  hud.renderSpeeds();
  hud.update();
  buildPanel.render();
  detailPanel.render();
  tabBar.render();
  saveControl.refresh();
}

function saveNow({ silent = false } = {}) {
  if (meetingUI.active) {
    if (!silent) bus.emit('notify', { text: 'Toplantı sürerken kayıt alınamaz.', level: 'warn' });
    return { ok: false };
  }
  const res = saveToStorage(game, collectMeta());
  saveControl.refresh();
  if (!silent) {
    bus.emit('notify', {
      text: res.ok ? 'Oyun kaydedildi.' : res.reason,
      level: res.ok ? 'good' : 'bad'
    });
  }
  return res;
}

function loadSavedNow() {
  const res = loadFromStorage(game);
  if (!res.ok) {
    bus.emit('notify', { text: res.reason, level: 'bad' });
    return;
  }
  syncAllAfterReplace(res.meta);
  time.setSpeed(1);
  hud.renderSpeeds();
  bus.emit('notify', { text: 'Kayıtlı oyun yüklendi.', level: 'good' });
}

function exportSaveFile() {
  if (meetingUI.active) {
    bus.emit('notify', { text: 'Toplantı sürerken dışa aktarım yapılamaz.', level: 'warn' });
    return;
  }
  try {
    const snap = createSnapshot(game, collectMeta());
    const blob = new Blob([JSON.stringify(snap, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `deney-hayvanlari-kayit-gun-${state.day}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    bus.emit('notify', { text: 'Kayıt dosyası indirildi.', level: 'good' });
  } catch {
    bus.emit('notify', { text: 'Kayıt dosyası oluşturulamadı.', level: 'bad' });
  }
}

async function importSaveFile(file) {
  try {
    const text = await file.text();
    const parsed = JSON.parse(text);
    const res = loadSnapshot(game, parsed);
    if (!res.ok) {
      bus.emit('notify', { text: res.reason, level: 'bad' });
      return;
    }
    saveToStorage(game, res.meta);
    syncAllAfterReplace(res.meta);
    time.setSpeed(1);
    hud.renderSpeeds();
    bus.emit('notify', { text: 'Kayıt dosyası yüklendi.', level: 'good' });
  } catch {
    bus.emit('notify', { text: 'Kayıt dosyası okunamadı.', level: 'bad' });
  }
}

function confirmNewGame() {
  modal.show({
    title: 'Yeni Oyun Başlat',
    body: '<p>Mevcut kayıt silinecek ve tesis <strong>Gün 1 (1.000.000 ₺)</strong> olarak sıfırdan başlatılacak. Devam etmek istiyor musunuz?</p>',
    actions: [
      { label: 'İptal' },
      {
        label: 'Yeni Oyun Başlat',
        danger: true,
        onClick: () => {
          clearSavedGame();
          resetGame(game);
          syncAllAfterReplace({}, { resetCam: true });
          time.setSpeed(1);
          hud.renderSpeeds();
          bus.emit('notify', { text: 'Yeni oyun başlatıldı.', level: 'good' });
        }
      }
    ]
  });
}

const saveControl = new SaveControl({
  onSave: () => saveNow(),
  onLoad: () => loadSavedNow(),
  onExport: () => exportSaveFile(),
  onImport: (file) => importSaveFile(file),
  onNewGame: () => confirmNewGame(),
  getSummary: () => readSaveSummary()
});

quality.onChange((preset, _prev, meta) => {
  if (meta?.auto) {
    bus.emit('notify', {
      text: `Akıcı performans için grafik kalitesi ${preset.label} düzeyine ayarlandı.`,
      level: 'info'
    });
  }
});

const autoSave = () => {
  if ((state.day > 0 || state.rooms.length > 0) && !meetingUI.active && !state.gameOver) {
    saveNow({ silent: true });
  }
};
bus.on('time:week', autoSave);
bus.on('room:built', autoSave);
bus.on('ethics:hadyekEstablished', autoSave);
bus.on('ethics:meetingEnded', autoSave);
window.addEventListener('pagehide', autoSave);
window.addEventListener('beforeunload', autoSave);

const startFresh = () => {
  game.bootstrap();
  world.sync();
  saveControl.refresh();
};
let startupResumeMeta = null;
if (hasSavedGame()) {
  const loaded = loadFromStorage(game);
  if (loaded.ok) {
    startupResumeMeta = loaded;
    for (const k of loaded.meta?.taught ?? []) taught.add(k);
    focusedOnce = state.rooms.length > 0;
    welfareAlarmShown = state.day;
    world.sync();
    applyCameraFromMeta(loaded.meta);
    hud.update();
    buildPanel.render();
    detailPanel.render();
    tabBar.render();
    saveControl.refresh();
  } else {
    startFresh();
  }
} else {
  startFresh();
}

// --- Opsiyonel harici modeller (public/models/manifest.json) ---
// Manifest yoksa oyun prosedürel modellerle çalışmaya devam eder.
world.factory.enableSkinnedModels().catch(() => {});
world.factory.loadEthicsMembers().catch(() => {});
world.factory.loadManifest().then((res) => {
  if (!res.manifest) return;
  if (res.loaded.length) {
    world.reloadModels();
    bus.emit('notify', {
      text: `${res.loaded.length} harici model yüklendi.`, level: 'good'
    });
  }
  if (res.missing.length) {
    bus.emit('notify', {
      text: `${res.missing.length} model yüklenemedi; prosedürel model kullanılıyor.`,
      level: 'warn'
    });
  }
}).catch(() => {});

// --- Girdi: fare ile yerleştirme ve seçim ---
const isMobileViewport = () => window.innerWidth <= 900;
const buildPanelEl = $('#build-panel');
const detailPanelEl = $('#detail-panel');

// Dar ekranlar için aç/kapat çekmece düğmeleri ve yüzen iptal düğmesi
const mobileToggles = el('div', { id: 'mobile-toggles' });
const btnBuildToggle = el('button', {
  type: 'button',
  class: 'panel mobile-toggle',
  onClick: () => {
    const open = buildPanelEl.classList.toggle('mobile-open');
    if (open) detailPanelEl.classList.remove('mobile-open');
    syncMobileToggleState();
  }
}, '🏗 İnşaat');
const btnDetailToggle = el('button', {
  type: 'button',
  class: 'panel mobile-toggle',
  onClick: () => {
    const open = detailPanelEl.classList.toggle('mobile-open');
    if (open) buildPanelEl.classList.remove('mobile-open');
    syncMobileToggleState();
  }
}, '📋 Özet');
mobileToggles.append(btnBuildToggle, btnDetailToggle);
$('#app').append(mobileToggles);

const modeBar = el('div', { id: 'mode-bar', class: 'hidden' });
const modeRotateBtn = el('button', {
  id: 'mode-rotate',
  type: 'button',
  class: 'panel primary hidden',
  onClick: () => buildPanel.rotate(1)
}, '↻ Çevir');
const modeCancelBtn = el('button', {
  id: 'mode-cancel',
  type: 'button',
  class: 'panel',
  onClick: () => buildPanel.setMode('select')
}, '✕ İptal');
modeBar.append(modeRotateBtn, modeCancelBtn);
$('#app').append(modeBar);

function syncMobileToggleState() {
  btnBuildToggle.classList.toggle('active', buildPanelEl.classList.contains('mobile-open'));
  btnDetailToggle.classList.toggle('active', detailPanelEl.classList.contains('mobile-open'));
}
window.addEventListener('resize', () => {
  if (!isMobileViewport()) {
    buildPanelEl.classList.remove('mobile-open');
    detailPanelEl.classList.remove('mobile-open');
    syncMobileToggleState();
  }
});

let buildMode = { mode: 'select', type: null, kind: 'room', rotation: 0 };
let lastHoverGrid = null;

function refreshBuildGhost() {
  if (buildMode.mode !== 'build' || !buildMode.type || !lastHoverGrid) return;
  if (buildMode.kind === 'corridor') {
    const check = systems.corridors.canPlace(lastHoverGrid.gx, lastHoverGrid.gz);
    world.setCorridorGhost(lastHoverGrid.gx, lastHoverGrid.gz, check.ok);
    return;
  }
  const check = systems.facility.canPlace(buildMode.type, lastHoverGrid.gx, lastHoverGrid.gz, buildMode.rotation);
  world.setGhost(buildMode.type, lastHoverGrid.gx, lastHoverGrid.gz, check.ok, buildMode.rotation);
}

bus.on('build:modeChanged', (m) => {
  const prevType = buildMode.type;
  const prevKind = buildMode.kind;
  buildMode = { ...m, rotation: normalizeRotation(m.rotation ?? 0) };
  sceneMgr.touchPaintMode = m.mode === 'build' && m.kind === 'corridor';
  modeBar.classList.toggle('hidden', m.mode === 'select');
  const roomBuild = m.mode === 'build' && m.kind === 'room';
  modeRotateBtn.classList.toggle('hidden', !roomBuild);
  if (roomBuild) {
    modeRotateBtn.textContent = `↻ Çevir · ${ROTATION_LABELS[buildMode.rotation]}`;
    modeCancelBtn.textContent = '✕ İptal';
    if (isMobileViewport() && (prevType !== m.type || prevKind !== m.kind)) {
      buildPanelEl.classList.remove('mobile-open');
      syncMobileToggleState();
    }
    refreshBuildGhost();
  } else if (m.mode === 'build') {
    modeCancelBtn.textContent = '✕ Koridoru Bitir';
    if (isMobileViewport()) {
      buildPanelEl.classList.remove('mobile-open');
      syncMobileToggleState();
    }
  } else if (m.mode === 'demolish') {
    modeCancelBtn.textContent = '✕ Yıkımı İptal';
    if (isMobileViewport()) {
      buildPanelEl.classList.remove('mobile-open');
      syncMobileToggleState();
    }
  }
  if (m.mode !== 'build') world.clearGhost();
});

const canvas = $('#scene');

// Koridor döşerken fareyi basılı tutup sürüklemek karo dizisi çizer.
let painting = false;

function placeCorridor(gx, gz, { quiet = false } = {}) {
  const res = systems.corridors.place(gx, gz);
  if (!res.ok && !quiet) bus.emit('notify', { text: res.reason, level: 'bad' });
  if (res.ok) maybeTeachCorridor();
  return res.ok;
}

canvas.addEventListener('pointermove', (e) => {
  if (buildMode.mode !== 'build' || !buildMode.type) return;
  const hit = sceneMgr.pointerToGrid(e.clientX, e.clientY);
  if (!hit) return;
  lastHoverGrid = hit;
  if (buildMode.kind === 'corridor') {
    const check = systems.corridors.canPlace(hit.gx, hit.gz);
    world.setCorridorGhost(hit.gx, hit.gz, check.ok);
    // Sürükleyerek döşeme: geçilen her uygun karoya koridor koy
    if (painting && check.ok) placeCorridor(hit.gx, hit.gz, { quiet: true });
    return;
  }
  const check = systems.facility.canPlace(buildMode.type, hit.gx, hit.gz, buildMode.rotation);
  world.setGhost(buildMode.type, hit.gx, hit.gz, check.ok, buildMode.rotation);
});

canvas.addEventListener('pointerdown', (e) => {
  if (e.pointerType !== 'touch' && e.button !== 0) return;
  canvas._downAt = { x: e.clientX, y: e.clientY };
  if (buildMode.mode === 'build' && buildMode.kind === 'corridor') painting = true;
});

window.addEventListener('pointerup', () => { painting = false; });

canvas.addEventListener('pointerup', (e) => {
  if (e.pointerType !== 'touch' && e.button !== 0) return;
  if (e.pointerType === 'touch' && sceneMgr.wasTouchGesture) return;
  const down = canvas._downAt;
  // Kamera sürüklemesini tıklamadan ayır
  if (down && Math.hypot(e.clientX - down.x, e.clientY - down.y) > 8) return;

  if (buildMode.mode === 'build' && buildMode.type) {
    const hit = sceneMgr.pointerToGrid(e.clientX, e.clientY);
    if (!hit) return;
    if (buildMode.kind === 'corridor') { placeCorridor(hit.gx, hit.gz); return; }
    const res = systems.facility.placeRoom(buildMode.type, hit.gx, hit.gz, buildMode.rotation);
    if (res.ok) {
      bus.emit('notify', { text: `${res.room.name} inşa edildi.`, level: 'good' });
      maybeTeach(res.room.type);
    } else {
      bus.emit('notify', { text: res.reason, level: 'bad' });
    }
    return;
  }

  const hits = sceneMgr.pick(e.clientX, e.clientY, world.pickableObjects());
  const picks = hits.map((h) => world.resolvePick(h.object));

  if (buildMode.mode === 'demolish') {
    const tile = picks.find((d) => d?.kind === 'corridor');
    if (tile) {
      const res = systems.corridors.remove(tile.x, tile.z);
      if (res.ok) bus.emit('sfx', 'demolish');
      bus.emit('notify', {
        text: res.ok ? `Koridor söküldü, ${money(res.refund)} geri kazanıldı.` : res.reason,
        level: res.ok ? 'good' : 'bad'
      });
      return;
    }
  }

  const found = picks.find((d) => d?.kind === 'room');
  if (!found) {
    detailPanel.select(null);
    world.setSelection(null);
    return;
  }
  if (buildMode.mode === 'demolish') {
    const res = systems.facility.demolishRoom(found.id);
    if (res.ok) bus.emit('sfx', 'demolish');
    bus.emit('notify', {
      text: res.ok ? `Oda yıkıldı, ${money(res.refund)} geri kazanıldı.` : res.reason,
      level: res.ok ? 'good' : 'bad'
    });
    return;
  }
  detailPanel.select(found.id);
  world.setSelection(state.roomById(found.id));
  if (isMobileViewport()) {
    detailPanelEl.classList.add('mobile-open');
    buildPanelEl.classList.remove('mobile-open');
    syncMobileToggleState();
  }
});

canvas.addEventListener('contextmenu', (e) => {
  if (buildMode.mode === 'build') {
    e.preventDefault();
    buildPanel.setMode('select');
  }
});

// --- İzometrik kamera pusulası: ← / → ile dört ana yöne çevir ---
const compass = el('div', { id: 'compass', class: 'panel', title: 'Kamerayı çevir: ← / → ok tuşları' });
const rose = el('div', { class: 'rose' }, [
  el('span', { class: 'n', style: '--a:0deg', text: 'K' }),
  el('span', { style: '--a:90deg', text: 'D' }),
  el('span', { style: '--a:180deg', text: 'G' }),
  el('span', { style: '--a:270deg', text: 'B' })
]);
const dirLabel = el('div', { class: 'dir' });
compass.append(
  el('button', { title: 'Sola çevir (←)', onClick: () => sceneMgr.rotate(-1) }, '⟲'),
  rose, dirLabel,
  el('button', { title: 'Sağa çevir (→)', onClick: () => sceneMgr.rotate(1) }, '⟳')
);
$('#app').append(compass);
let roseAngle = 0;
function renderCompass(step = 0) {
  roseAngle -= step * 90;
  rose.style.setProperty('--r', `${roseAngle}deg`);
  rose.style.transform = `rotate(${roseAngle}deg)`;
  clear(dirLabel);
  dirLabel.append(el('span', { class: 'hint', text: 'Bakış' }), el('b', { text: sceneMgr.directionName }));
}
let lastOrientation = sceneMgr.orientation;
syncCompassUI = () => {
  lastOrientation = sceneMgr.orientation;
  roseAngle = -sceneMgr.orientation * 90;
  rose.style.setProperty('--r', `${roseAngle}deg`);
  rose.style.transform = `rotate(${roseAngle}deg)`;
  clear(dirLabel);
  dirLabel.append(el('span', { class: 'hint', text: 'Bakış' }), el('b', { text: sceneMgr.directionName }));
};
sceneMgr.onRotate((o) => {
  const step = ((o - lastOrientation + 5) % 4) - 1; // +1 / -1
  lastOrientation = o;
  renderCompass(step);
});
syncCompassUI();
if (startupResumeMeta) applyCameraFromMeta(startupResumeMeta.meta);

// Klavye kısayolları
window.addEventListener('keydown', (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
    e.preventDefault();
    saveNow();
    return;
  }
  if (meetingUI.active) return;
  if (modal.open) { if (e.key === 'Escape') modal.close(); return; }
  if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
    e.preventDefault();
    const step = e.key === 'ArrowRight' ? 1 : -1;
    sceneMgr.rotate(step);
    return;
  }
  if (e.key === 'ArrowUp' || e.key === 'ArrowDown') e.preventDefault();
  if (e.key === 'm' || e.key === 'M') audio.toggleMusic();
  if (e.key === 'r' || e.key === 'R') {
    if (buildMode.mode === 'build' && buildMode.kind === 'room') {
      buildPanel.rotate(1);
    } else if (detailPanel.selectedRoomId) {
      const res = systems.facility.rotateRoom(detailPanel.selectedRoomId, 1);
      if (res.ok) {
        bus.emit('notify', { text: `Oda yönü: ${ROTATION_LABELS[res.room.rotation]}.`, level: 'good' });
      } else {
        bus.emit('notify', { text: res.reason, level: 'bad' });
      }
    }
    return;
  }
  if (e.key === 'Escape') buildPanel.setMode('select');
  if (e.key === ' ') { e.preventDefault(); time.setSpeed(time.isPaused() ? 1 : 0); hud.renderSpeeds(); }
  if (e.key === '1') { time.setSpeed(1); hud.renderSpeeds(); }
  if (e.key === '2') { time.setSpeed(2); hud.renderSpeeds(); }
  if (e.key === '3') { time.setSpeed(4); hud.renderSpeeds(); }
});

// --- Eğitsel bilgi kartları: ilk kez yapılan işlemlerde ---
const ROOM_TEACH = {
  animal: 'environment', quarantine: 'quarantine', changing: 'biosecurity',
  cleaning: 'hygiene', ivc: 'ivc', genetics: 'gm_animals',
  classroom: 'certificate', food_storage: 'pest'
};
function maybeTeachCorridor() {
  if (taught.has('corridor')) return;
  if (modal.open || modal.queue.length) return;
  taught.add('corridor');
  modal.show({ title: 'Bilgi Kartı', body: '', knowledge: 'corridor' });
}

function maybeTeach(roomType) {
  const k = ROOM_TEACH[roomType];
  if (!k || taught.has(k)) return;
  // Arka arkaya oda kurulduğunda bilgi kartları üst üste yığılmasın:
  // modal meşgulse kartı işaretlemeden geç, bir sonraki fırsatta gösterilsin.
  if (modal.open || modal.queue.length) return;
  taught.add(k);
  modal.show({ title: 'Bilgi Kartı', body: '', knowledge: k });
}

// --- Sistem olaylarına bağlı modallar ---

bus.on('event:triggered', ({ def, options }) => {
  const body = el('div', {}, [el('p', { text: def.text })]);
  modal.show({
    title: def.title,
    body,
    knowledge: def.knowledge,
    actions: options.map((o, i) => ({
      label: o.cost ? `${o.label} (${money(o.cost)})` : o.label,
      primary: i === 0,
      disabled: !o.available,
      onClick: () => {
        const res = systems.events.resolve(i);
        if (!res) return;
        setTimeout(() => modal.show({
          title: `${def.title} — Sonuç`,
          body: `<p>${res.result}</p><p class="hint">Etki: ${
            Object.entries(res.effects).map(([k, v]) => `${k} ${v > 0 ? '+' : ''}${v}`).join(', ') || 'yok'
          }</p>`
        }), 70);
      }
    }))
  });
});

bus.on('disease:outbreak', ({ room, options }) => {
  modal.show({
    title: 'Hastalık Şüphesi',
    body: `<p><strong>${room.name}</strong> odasında hastalık şüphesi bildirildi. ` +
          'Verilecek karar ekonomiyi, refahı, biyogüvenliği ve itibarı farklı biçimlerde etkiler.</p>',
    knowledge: 'quarantine',
    actions: options.map((o, i) => ({
      label: o.label,
      primary: o.id === 'quarantine',
      danger: o.id === 'continue',
      disabled: !o.available,
      onClick: () => {
        const res = systems.disease.resolveOutbreak(o.id);
        setTimeout(() => modal.show({
          title: 'Karar Sonucu',
          body: `<p>${res.text}</p>` +
                (res.cost ? `<p class="hint">Maliyet: ${money(res.cost)}</p>` : '') +
                `<p class="hint">Etki: ${
                  Object.entries(res.effects).map(([k, v]) => `${k} ${v > 0 ? '+' : ''}${v}`).join(', ') || 'yok'
                }</p>`,
          knowledge: 'biosecurity'
        }), 70);
      }
    }))
  });
});

bus.on('welfare:alarm', ({ level }) => {
  if (state.day - welfareAlarmShown < 45) return;
  welfareAlarmShown = state.day;
  modal.show({
    title: 'Hayvan Refahı Alarmı',
    body: `<p>Tesis genelinde ortalama refah ${Math.round(level)} seviyesine düştü. ` +
          'Raporlar sekmesindeki "Refah Bileşenleri" tablosundan hangi faktörün ' +
          'düşük olduğunu görebilirsiniz.</p>',
    knowledge: 'welfare_five'
  });
});

bus.on('certification:finished', (course) => {
  const r = course.results;
  modal.show({
    title: 'Sertifika Sınavı Sonuçlandı',
    body: `<p>${course.studentCount} kursiyerden <strong>${r.certified}</strong> kişi CERTIFIED, ` +
          `<strong>${r.failed}</strong> kişi FAILED oldu (geçme notu ${r.passMark}).</p>`,
    knowledge: 'certificate'
  });
});

// İlk oda kurulduğunda kamerayı tesise yönelt
bus.on('room:built', (room) => {
  if (focusedOnce) return;
  focusedOnce = true;
  sceneMgr.focusOn(room.x + room.w / 2, room.z + room.d / 2);
});

bus.on('facility:levelUp', (level) => {
  bus.emit('notify', { text: `Tesis seviyesi ${level}'e yükseldi.`, level: 'good' });
  buildPanel.render();
});

bus.on('game:over', ({ reason }) => {
  modal.show({
    title: 'Dönem Sonu Değerlendirmesi',
    body: endGameScreen(state, systems, reason),
    knowledge: 'game_scoring',
    actions: [{ label: 'Yeniden Başla', primary: true, onClick: () => window.location.reload() }]
  });
});

bus.on('staff:changed', () => detailPanel.render());
bus.on('room:rotated', (room) => {
  if (detailPanel.selectedRoomId === room.id) world.setSelection(room);
  detailPanel.render();
});

bus.on('ethics:meetingStarted', () => {
  const mr = state.roomsOfType('meeting_room')[0];
  if (mr) sceneMgr.focusOn(mr.x + mr.w / 2, mr.z + mr.d / 2);
});

// Etik kurul toplantısı: modallar toplantı bitince kaldığı yerden sürer
bus.on('ethics:meetingEnded', (s) => {
  bus.emit('notify', {
    text: `Etik kurul toplantısı bitti: ${s.approved} proje onaylandı, günlük kira +${money(s.dailyRent)}.`,
    level: s.ratio >= 0.5 ? 'good' : 'warn'
  });
});

// --- Açılış brifingi / kayıttan devam ---
function showOpeningBriefing() {
  modal.show({
    title: 'Laboratuvar Hayvanları Yetiştirme Birimi',
    body:
      '<p>Sıfırdan bir deney hayvanları üretim ve kullanım birimi kuracaksınız. ' +
      'Amaç yalnızca kâr etmek değil; <strong>ekonomik sürdürülebilirlik, hayvan refahı, ' +
      'biyogüvenlik, etik uygunluk ve bilimsel kaliteyi</strong> birlikte dengelemektir.</p>' +
      '<h3>İlk adımlar</h3>' +
      '<ol>' +
      '<li>Hayvan Odası, Giyinme Odası, Temizlik Alanı, Karantina ve Teknik Oda inşa edin.</li>' +
      '<li>Personel sekmesinden en az bir Veteriner Hekim ve bir Hayvan Bakıcısı işe alın.</li>' +
      '<li>Sağ panelden çalışma izni başvurusunda bulunun.</li>' +
      '<li>Hayvan Odasına kafes alın ve ilk fare kolonisini kurun.</li>' +
      '<li>Hayvan Refahı Birimi ve HADYEK kurun; araştırma başvuruları gelmeye başlasın.</li>' +
      '</ol>' +
      '<p>HADYEK kurulduktan sonra kurul <strong>her ay toplanır</strong>. Toplantıda başvuru ' +
      'formlarındaki hataları bulun, hatasız projeleri onaylayın; onaylanan projeler tesisinizden ' +
      '<strong>hayvan ve kafes kiralayarak</strong> gelir getirir.</p>' +
      '<p class="hint">🎵 Oyunda müzik ve ses efektleri var; üst çubuktaki düğmeden ya da M tuşuyla ayarlayabilirsiniz.</p>' +
      '<p class="hint">💾 Oyun otomatik kaydedilir; üst çubuktaki 💾 menüsünden veya Ctrl+S ile de kaydedebilirsiniz.</p>' +
      '<p class="hint">Kontroller: ← / → = kamerayı Kuzey·Doğu·Güney·Batı yönüne çevir · ' +
      'W A S D / ↑ ↓ ya da sağ tık sürükle = kaydır · tekerlek = yakınlaş/uzaklaş · ' +
      'Boşluk = duraklat/devam</p>',
    knowledge: 'game_scoring',
    actions: [{ label: 'Başla', primary: true, onClick: () => time.setSpeed(1) }]
  });
}

if (startupResumeMeta) {
  const savedDate = startupResumeMeta.savedAt
    ? new Date(startupResumeMeta.savedAt).toLocaleString('tr-TR', {
        day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit'
      })
    : '';
  modal.show({
    title: 'Kayıtlı Oyun Bulundu',
    body:
      `<p>Kaldığınız yerden devam edebilirsiniz:</p>` +
      `<p><strong>${formatGameDate(state.day)}</strong> · Bütçe: <strong>${money(state.money)}</strong></p>` +
      `<p class="hint">${state.rooms.length} oda · ${state.livingAnimals.length} hayvan · ${state.staff.length} personel` +
      (savedDate ? ` · Kayıt: ${savedDate}` : '') + `</p>`,
    actions: [
      {
        label: 'Kayıttan Devam Et',
        primary: true,
        onClick: () => {
          time.setSpeed(1);
          hud.renderSpeeds();
        }
      },
      {
        label: 'Yeni Oyun Başlat',
        onClick: () => {
          clearSavedGame();
          resetGame(game);
          syncAllAfterReplace({}, { resetCam: true });
          showOpeningBriefing();
        }
      }
    ]
  });
} else {
  showOpeningBriefing();
}

// --- Ana döngü ---
let last = performance.now();
let lastRender = last;
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) {
    last = performance.now();
    lastRender = last;
  }
});

function loop(now) {
  requestAnimationFrame(loop);
  if (document.hidden) {
    last = now;
    lastRender = now;
    return;
  }

  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;

  // Toplantı sürerken oyun saati işlemez ve harita girdisi kilitlenir
  sceneMgr.inputLocked = meetingUI.active;
  if (!meetingUI.active) time.update(dt);

  // 90/120 Hz Android ekranlarda gereksiz çizim ve ısınmayı önlemek için FPS tavanı
  const targetFps = quality.preset.targetFps || 60;
  const minInterval = 1000 / targetFps;
  const elapsedMs = now - lastRender;
  if (elapsedMs >= minInterval - 1.5) {
    const rdt = Math.min(0.1, elapsedMs / 1000);
    lastRender = now;
    meetingUI.update(rdt);
    // Toplantı ekranı tüm pencereyi kaplar; alttaki tesis sahnesi çizilmez
    if (!meetingUI.active) {
      world.animate(rdt, time.speed);
      world.refreshIndicators(rdt);
      sceneMgr.updateWallTransparency();
      sceneMgr.render(rdt);
    }
    quality.recordFrame(rdt);
    hud.update();
  }
}
requestAnimationFrame(loop);

// Panelleri periyodik tazele (her oyun günü değil, 1 sn'de bir yeterli)
setInterval(() => {
  if (!modal.open && !document.hidden) {
    detailPanel.render();
    tabBar.render();
  }
}, 1000);

// Geliştirme kolaylığı: konsoldan erişim
window.__game = { game, state, systems, world, sceneMgr, meetingUI, audio, quality, qualityControl, saveControl };
