import * as THREE from 'three';
import { BOARD_MEMBERS } from '../data/ethicsBoard.js';

/**
 * Etik kurul toplantı odası — ayrı bir küçük renderer.
 * Üye modelleri Blender'da üretilen GLB dosyalarından yüklenir; dosya
 * bulunamazsa (ör. tek dosyalık derleme) basit prosedürel figürler çizilir.
 * Modeller +Z'ye bakar; baş düğümü adı "_Bas" ile biter ve boyundan pivotludur.
 */

/** Masa etrafındaki oturma düzeni: başkan masanın başında, dördü karşı tarafta */
const SEATS = [
  { x: 1.8, z: 0, rot: -Math.PI / 2 },
  { x: -1.05, z: -0.88, rot: 0 },
  { x: -0.35, z: -0.88, rot: 0 },
  { x: 0.35, z: -0.88, rot: 0 },
  { x: 1.05, z: -0.88, rot: 0 }
];

export class MeetingScene {
  constructor(canvas, quality = null) {
    this.canvas = canvas;
    this.quality = quality;
    const preset = quality?.preset;
    const maxDpr = preset?.maxPixelRatio ?? 2;
    const shadows = preset ? preset.shadows : true;
    const shadowSize = preset?.id === 'high' ? 1024 : 512;

    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: preset ? preset.antialias : true,
      alpha: false,
      powerPreference: 'high-performance'
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, maxDpr));
    this.renderer.shadowMap.enabled = shadows;
    this.renderer.shadowMap.type = preset?.shadowType === 'pcfsoft'
      ? THREE.PCFSoftShadowMap
      : THREE.BasicShadowMap;

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0xe7ebf0);

    // Ana oyunla tutarlı: sabit izometrik ortografik kamera
    this.camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 50);
    const el = Math.atan(1 / Math.SQRT2);
    const az = Math.PI / 4 - 0.2;
    const d = 14;
    this.camera.position.set(d * Math.cos(el) * Math.sin(az), 0.9 + d * Math.sin(el), d * Math.cos(el) * Math.cos(az));
    this.camera.lookAt(0, 0.8, -0.2);

    this.scene.add(new THREE.HemisphereLight(0xffffff, 0xaab4c0, 0.95));
    const sun = new THREE.DirectionalLight(0xfff4e6, 1.1);
    sun.position.set(3, 7, 4);
    sun.castShadow = shadows;
    sun.shadow.mapSize.set(shadowSize, shadowSize);
    Object.assign(sun.shadow.camera, { left: -5, right: 5, top: 5, bottom: -5 });
    sun.shadow.bias = -0.001;
    this.scene.add(sun);
    this.sun = sun;

    this._buildRoom();
    this.members = [];     // { def, root, head, baseRot }
    this.speaker = -1;
    this.reaction = null;  // { type: 'nod'|'shake', t }
    this.time = 0;
    this.ready = this._loadModels();

    if (this.quality) {
      this._unsubscribe = this.quality.onChange((p) => {
        this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, p.maxPixelRatio));
        this.renderer.shadowMap.enabled = p.shadows;
        this.renderer.shadowMap.type = p.shadowType === 'pcfsoft'
          ? THREE.PCFSoftShadowMap
          : THREE.BasicShadowMap;
        this.sun.castShadow = p.shadows;
        const size = p.id === 'high' ? 1024 : 512;
        if (this.sun.shadow.mapSize.x !== size) {
          this.sun.shadow.mapSize.set(size, size);
          if (this.sun.shadow.map) { this.sun.shadow.map.dispose(); this.sun.shadow.map = null; }
        }
        this.renderer.shadowMap.needsUpdate = true;
        this.resize();
      });
    }
  }

  _buildRoom() {
    const floor = new THREE.Mesh(
      new THREE.BoxGeometry(7, 0.1, 5),
      new THREE.MeshLambertMaterial({ color: 0xcdb99c })
    );
    floor.position.y = -0.05;
    floor.receiveShadow = true;
    this.scene.add(floor);
    const rug = new THREE.Mesh(
      new THREE.BoxGeometry(4.4, 0.02, 2.8),
      new THREE.MeshLambertMaterial({ color: 0x5b6f8a })
    );
    rug.position.set(0.2, 0.01, -0.2);
    rug.receiveShadow = true;
    this.scene.add(rug);
    const wallMat = new THREE.MeshLambertMaterial({ color: 0xf1f3f6 });
    const back = new THREE.Mesh(new THREE.BoxGeometry(7, 2.6, 0.12), wallMat);
    back.position.set(0, 1.3, -2.5);
    back.receiveShadow = true;
    const left = new THREE.Mesh(new THREE.BoxGeometry(0.12, 2.6, 5), wallMat);
    left.position.set(-3.5, 1.3, 0);
    left.receiveShadow = true;
    this.scene.add(back, left);

    // Duvardaki HADYEK panosu
    const board = new THREE.Mesh(
      new THREE.BoxGeometry(1.8, 0.8, 0.04),
      new THREE.MeshBasicMaterial({ map: makeBoardTexture() })
    );
    board.position.set(0, 1.6, -2.42);
    this.scene.add(board);
  }

  async _loadModels() {
    const base = (import.meta.env?.BASE_URL ?? '/') + 'models/';
    const fileMode = typeof location !== 'undefined' && location.protocol === 'file:';
    const useExternal = this.quality ? this.quality.preset.useExternalModels : true;
    const castShadows = this.quality ? this.quality.preset.shadows : true;
    let loader = null;
    if (!fileMode && useExternal) {
      const { GLTFLoader } = await import('three/examples/jsm/loaders/GLTFLoader.js');
      loader = new GLTFLoader();
    }
    const load = async (file) => {
      if (!loader) return null;
      try { return (await loader.loadAsync(base + file)).scene; } catch { return null; }
    };

    const table = (await load('ethics_table.glb')) ?? proceduralTable();
    shadows(table, castShadows);
    this.scene.add(table);

    // Oyuncunun boş koltuğu ve önündeki dosya
    const seat = proceduralChair(0x4a7fb5);
    seat.position.set(0, 0, 0.95);
    seat.rotation.y = Math.PI;
    this.scene.add(seat);

    await Promise.all(BOARD_MEMBERS.map(async (def, i) => {
      const root = (await load(`ethics_member_${def.id}.glb`)) ?? proceduralMember(def);
      shadows(root, castShadows);
      const s = SEATS[i];
      root.position.set(s.x, 0, s.z);
      root.rotation.y = s.rot;
      let head = null;
      root.traverse((o) => { if (!head && /_Bas$/.test(o.name)) head = o; });
      this.scene.add(root);
      this.members[i] = { def, root, head, baseRot: head ? head.rotation.clone() : null, phase: i * 1.3 };
    }));
  }

  resize() {
    const w = this.canvas.clientWidth || 1;
    const h = this.canvas.clientHeight || 1;
    this.renderer.setSize(w, h, false);
    const aspect = w / h;
    const half = aspect < 1.1 ? 2.6 / aspect * 1.1 : 2.3;
    this.camera.top = half; this.camera.bottom = -half;
    this.camera.left = -half * aspect; this.camera.right = half * aspect;
    this.camera.updateProjectionMatrix();
  }

  setSpeaker(i) { this.speaker = i; }

  /** Tüm üyeler başını sallar (onay) ya da iki yana çevirir (itiraz) */
  react(type) { this.reaction = { type, t: 0 }; }

  /** Üyenin başının ekran konumu (isim etiketleri için) */
  headScreen(i) {
    const m = this.members[i];
    if (!m) return null;
    const p = new THREE.Vector3();
    (m.head ?? m.root).getWorldPosition(p);
    p.y += m.head ? 0.45 : 1.6;
    p.project(this.camera);
    return {
      x: (p.x * 0.5 + 0.5) * this.canvas.clientWidth,
      y: (-p.y * 0.5 + 0.5) * this.canvas.clientHeight
    };
  }

  render(dt) {
    this.time += dt;
    if (this.reaction) this.reaction.t += dt;
    if (this.reaction && this.reaction.t > 1.6) this.reaction = null;
    const sp = this.members[this.speaker];

    for (const [i, m] of this.members.entries()) {
      if (!m) continue;
      // Nefes alma: gövde hafifçe yükselip alçalır
      m.root.position.y = Math.sin(this.time * 1.8 + m.phase) * 0.004;
      if (!m.head || !m.baseRot) continue;
      let yaw = 0; let pitch = 0;
      if (sp && i !== this.speaker) {
        // Konuşan üyeye dön
        const a = new THREE.Vector3(); const b = new THREE.Vector3();
        m.root.getWorldPosition(a); sp.root.getWorldPosition(b);
        const world = Math.atan2(b.x - a.x, b.z - a.z);
        yaw = THREE.MathUtils.clamp(wrap(world - m.root.rotation.y), -1.0, 1.0);
      }
      if (i === this.speaker) {
        pitch = Math.sin(this.time * 7) * 0.06;
        yaw = Math.sin(this.time * 2.3) * 0.15;
      }
      if (this.reaction) {
        const t = this.reaction.t;
        const env = Math.max(0, 1 - t / 1.6);
        if (this.reaction.type === 'nod') pitch += Math.sin(t * 12) * 0.25 * env;
        else yaw += Math.sin(t * 13) * 0.35 * env;
      }
      m.head.rotation.set(m.baseRot.x + pitch, m.baseRot.y + yaw, m.baseRot.z);
    }
    this.renderer.render(this.scene, this.camera);
  }

  dispose() {
    this._unsubscribe?.();
    this.renderer.dispose();
  }
}

function wrap(a) {
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

function shadows(obj, enabled = true) {
  obj.traverse((o) => { if (o.isMesh) { o.castShadow = enabled; o.receiveShadow = enabled; } });
}

function makeBoardTexture() {
  const c = document.createElement('canvas');
  c.width = 512; c.height = 228;
  const g = c.getContext('2d');
  g.fillStyle = '#23303f'; g.fillRect(0, 0, 512, 228);
  g.fillStyle = '#ffffff';
  g.font = 'bold 64px Segoe UI, sans-serif';
  g.textAlign = 'center';
  g.fillText('HADYEK', 256, 100);
  g.font = '26px Segoe UI, sans-serif';
  g.fillStyle = '#b9c7d6';
  g.fillText('Hayvan Deneyleri Yerel Etik Kurulu', 256, 160);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

// ---------- modeller yüklenemezse kullanılan prosedürel yedekler ----------

function lambert(color) { return new THREE.MeshLambertMaterial({ color }); }

function proceduralTable() {
  const g = new THREE.Group();
  const top = new THREE.Mesh(new THREE.BoxGeometry(3, 0.06, 1.2), lambert(0xa3825f));
  top.position.y = 0.74;
  g.add(top);
  for (const x of [-1.35, 1.35]) for (const z of [-0.45, 0.45]) {
    const leg = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.72, 0.08), lambert(0x8a6a4f));
    leg.position.set(x, 0.36, z);
    g.add(leg);
  }
  return g;
}

function proceduralChair(color) {
  const g = new THREE.Group();
  const seat = new THREE.Mesh(new THREE.BoxGeometry(0.48, 0.07, 0.48), lambert(color));
  seat.position.y = 0.44;
  const back = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.52, 0.06), lambert(color));
  back.position.set(0, 0.78, -0.25);
  g.add(seat, back);
  for (const x of [-0.19, 0.19]) for (const z of [-0.2, 0.2]) {
    const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 0.41, 6), lambert(0x2b333d));
    leg.position.set(x, 0.205, z);
    g.add(leg);
  }
  return g;
}

function proceduralMember(def) {
  const g = proceduralChair(0x46566b);
  const body = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.56, 0.26), lambert(def.color));
  body.position.set(0, 0.78, 0.02);
  g.add(body);
  const head = new THREE.Group();
  head.name = `Uye_${def.id}_Bas`;
  head.position.set(0, 1.08, 0.02);
  const skull = new THREE.Mesh(new THREE.IcosahedronGeometry(0.13, 1), lambert(0xe0b894));
  skull.position.y = 0.15;
  head.add(skull);
  g.add(head);
  return g;
}
