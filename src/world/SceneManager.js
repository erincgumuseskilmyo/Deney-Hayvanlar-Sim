import * as THREE from 'three';
import { QualityManager } from './QualityManager.js';

/**
 * Sahne, kamera, ışıklar ve kontroller.
 *
 * SABİT İZOMETRİK KAMERA
 * Ortografik kamera gerçek izometrik açıyla (yükseklik ≈ 35,26°) bakar ve
 * serbestçe döndürülemez. Yalnızca dört ana yöne 90°'lik adımlarla çevrilir:
 *   ← / →  : Kuzey · Doğu · Güney · Batı
 *   W A S D / ↑ ↓ ya da sağ tık sürükle : kaydır
 *   Tekerlek : yakınlaş / uzaklaş
 *
 * Pusula tanımı (oyun kararı): "Kuzey" başlangıç bakış yönüdür, yani ekranın
 * yukarısı. Dünya koordinatında kuzey (-x, -z) köşegenidir.
 */
export const DIRECTIONS = ['Kuzey', 'Doğu', 'Güney', 'Batı'];
const ISO_ELEVATION = Math.atan(1 / Math.SQRT2); // 35,26°
const CAM_DISTANCE = 90;
const ZOOM_MIN = 4;
const ZOOM_MAX = 36;

export class SceneManager {
  constructor(canvas, gridSize, quality = null) {
    this.gridSize = gridSize;
    this.canvas = canvas;
    this.quality = quality ?? new QualityManager();
    this.touchPaintMode = false;
    this.wasTouchGesture = false;
    this._wallsDirty = true;
    this._lastWallAzimuth = NaN;
    this._shadowMapSize = 0;

    const preset = this.quality.preset;
    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: preset.antialias,
      powerPreference: 'high-performance'
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, preset.maxPixelRatio));
    this.renderer.shadowMap.enabled = preset.shadows;
    this.renderer.shadowMap.type = preset.shadowType === 'pcfsoft'
      ? THREE.PCFSoftShadowMap
      : THREE.BasicShadowMap;

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0xeef1f5);
    // Ortografik kamera sabit uzaklıkta durduğu için sis, derinliğe göre
    // yalnızca arsanın uzak kenarını yumuşatır.
    this._fog = new THREE.Fog(0xeef1f5, CAM_DISTANCE + 25, CAM_DISTANCE + 90);
    this.scene.fog = preset.fog ? this._fog : null;

    this.camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.5, 400);
    const c = gridSize * 0.38;
    this.target = new THREE.Vector3(c, 0, c);
    this.zoom = 8.5;            // görünen alanın yarı yüksekliği (birim)
    this.zoomGoal = this.zoom;
    this.orientation = 0;       // 0 Kuzey, 1 Doğu, 2 Güney, 3 Batı
    this.azimuth = this._azimuthFor(0);
    this.azimuthGoal = this.azimuth;
    this.focusTarget = null;
    this.keys = new Set();
    this.listeners = new Set();

    this._setupLights();
    this._setupGround();
    this._setupInput();
    this.applyQuality(preset);

    this.quality.onChange((p) => this.applyQuality(p));

    this.raycaster = new THREE.Raycaster();
    this.pointer = new THREE.Vector2();
    this.groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);

    window.addEventListener('resize', () => this.resize());
    this.resize();
    this._placeCamera();
  }

  /** Kalite kademesi değiştiğinde renderer, gölge ve sis ayarlarını uygular. */
  applyQuality(preset) {
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, preset.maxPixelRatio));
    this.resize();

    this.renderer.shadowMap.enabled = preset.shadows;
    this.renderer.shadowMap.type = preset.shadowType === 'pcfsoft'
      ? THREE.PCFSoftShadowMap
      : THREE.BasicShadowMap;

    if (this.sun) {
      this.sun.castShadow = preset.shadows;
      if (this._shadowMapSize !== preset.shadowMapSize) {
        this._shadowMapSize = preset.shadowMapSize;
        this.sun.shadow.mapSize.set(preset.shadowMapSize, preset.shadowMapSize);
        if (this.sun.shadow.map) {
          this.sun.shadow.map.dispose();
          this.sun.shadow.map = null;
        }
      }
    }
    this.renderer.shadowMap.needsUpdate = true;
    this.scene.fog = preset.fog ? this._fog : null;
  }

  /** Odalar eklendiğinde/silindiğinde duvar saydamlığını yeniden hesaplatır. */
  markWallsDirty() {
    this._wallsDirty = true;
  }

  // ---------- yön ----------

  /** Kuzey bakışında kamera güneydoğu köşesinde (+x,+z) durur. */
  _azimuthFor(index) {
    return Math.PI / 4 - index * (Math.PI / 2);
  }

  get directionName() { return DIRECTIONS[this.orientation]; }

  /** @param {number} step +1 saat yönünde (sağ ok), -1 tersi (sol ok) */
  rotate(step) {
    this.orientation = (this.orientation + step + 4) % 4;
    this.azimuthGoal -= step * (Math.PI / 2);
    for (const fn of this.listeners) fn(this.orientation);
  }

  onRotate(fn) { this.listeners.add(fn); }

  /** Ekranın yukarısının dünya yönü (zemin düzleminde) */
  _screenAxes() {
    const fwd = new THREE.Vector3(-Math.sin(this.azimuth), 0, -Math.cos(this.azimuth));
    const right = new THREE.Vector3(-fwd.z, 0, fwd.x);
    return { fwd, right };
  }

  // ---------- girdi ----------

  _setupInput() {
    const canvas = this.canvas;
    let drag = null;
    const touches = new Map(); // pointerId -> { x, y, startX, startY }
    let pinchPrevDist = null;
    let pinchPrevMid = null;
    let singlePanning = false;

    const panBy = (dx, dy) => {
      const h = canvas.clientHeight || window.innerHeight || 1;
      const unit = (this.zoom * 2) / h;
      const { fwd, right } = this._screenAxes();
      // Dikey ekran hareketi zeminde 1/sin(yükseklik) kadar uzar
      this.target.addScaledVector(right, -dx * unit);
      this.target.addScaledVector(fwd, (dy * unit) / Math.sin(ISO_ELEVATION));
      this._clampTarget();
      this.focusTarget = null;
    };

    const pinchState = () => {
      const pts = [...touches.values()];
      if (pts.length < 2) return null;
      const [a, b] = pts;
      return {
        dist: Math.hypot(b.x - a.x, b.y - a.y),
        midX: (a.x + b.x) / 2,
        midY: (a.y + b.y) / 2
      };
    };

    canvas.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'touch') {
        touches.set(e.pointerId, { x: e.clientX, y: e.clientY, startX: e.clientX, startY: e.clientY });
        if (touches.size === 1) {
          this.wasTouchGesture = false;
          singlePanning = false;
          pinchPrevDist = null;
          pinchPrevMid = null;
        } else if (touches.size >= 2) {
          this.wasTouchGesture = true;
          singlePanning = false;
          const st = pinchState();
          pinchPrevDist = st ? st.dist : null;
          pinchPrevMid = st ? { x: st.midX, y: st.midY } : null;
        }
        canvas.setPointerCapture?.(e.pointerId);
        return;
      }
      if (e.button === 2 || e.button === 1) {
        drag = { x: e.clientX, y: e.clientY };
        canvas.setPointerCapture?.(e.pointerId);
      }
    });

    canvas.addEventListener('pointermove', (e) => {
      if (e.pointerType === 'touch') {
        const t = touches.get(e.pointerId);
        if (!t) return;
        const dx = e.clientX - t.x;
        const dy = e.clientY - t.y;
        t.x = e.clientX;
        t.y = e.clientY;

        if (touches.size >= 2) {
          const st = pinchState();
          if (st && pinchPrevDist && pinchPrevDist > 10 && st.dist > 10) {
            const ratio = pinchPrevDist / st.dist;
            this.zoomGoal = THREE.MathUtils.clamp(this.zoomGoal * ratio, ZOOM_MIN, ZOOM_MAX);
          }
          if (st && pinchPrevMid) {
            panBy(st.midX - pinchPrevMid.x, st.midY - pinchPrevMid.y);
          }
          if (st) {
            pinchPrevDist = st.dist;
            pinchPrevMid = { x: st.midX, y: st.midY };
          }
          this.wasTouchGesture = true;
          return;
        }

        if (touches.size === 1 && !this.touchPaintMode) {
          if (!singlePanning && Math.hypot(t.x - t.startX, t.y - t.startY) > 8) {
            singlePanning = true;
            this.wasTouchGesture = true;
          }
          if (singlePanning) panBy(dx, dy);
        }
        return;
      }

      if (!drag) return;
      const dx = e.clientX - drag.x;
      const dy = e.clientY - drag.y;
      drag = { x: e.clientX, y: e.clientY };
      panBy(dx, dy);
    });

    const end = (e) => {
      if (e?.pointerType === 'touch') {
        touches.delete(e.pointerId);
        if (touches.size < 2) {
          pinchPrevDist = null;
          pinchPrevMid = null;
        }
        if (touches.size === 0) singlePanning = false;
        return;
      }
      drag = null;
    };
    canvas.addEventListener('pointerup', end);
    canvas.addEventListener('pointercancel', end);
    canvas.addEventListener('wheel', (e) => {
      e.preventDefault();
      const f = Math.exp(e.deltaY * 0.0012);
      this.zoomGoal = THREE.MathUtils.clamp(this.zoomGoal * f, ZOOM_MIN, ZOOM_MAX);
    }, { passive: false });

    window.addEventListener('keydown', (e) => {
      if (e.target?.closest?.('input, textarea, select')) return;
      this.keys.add(e.key.toLowerCase());
    });
    window.addEventListener('keyup', (e) => this.keys.delete(e.key.toLowerCase()));
    window.addEventListener('blur', () => { this.keys.clear(); touches.clear(); });
  }

  /** Klavye ile kaydırma; kareden kareye çağrılır */
  _keyboardPan(dt) {
    if (this.inputLocked || !this.keys.size) return;
    const k = this.keys;
    let f = 0; let r = 0;
    if (k.has('w') || k.has('arrowup')) f += 1;
    if (k.has('s') || k.has('arrowdown')) f -= 1;
    if (k.has('d')) r += 1;
    if (k.has('a')) r -= 1;
    if (!f && !r) return;
    const speed = this.zoom * 1.6 * dt;
    const { fwd, right } = this._screenAxes();
    this.target.addScaledVector(fwd, f * speed);
    this.target.addScaledVector(right, r * speed);
    this._clampTarget();
    this.focusTarget = null;
  }

  _clampTarget() {
    const g = this.gridSize;
    this.target.x = THREE.MathUtils.clamp(this.target.x, -4, g + 4);
    this.target.z = THREE.MathUtils.clamp(this.target.z, -4, g + 4);
  }

  // ---------- sahne ----------

  _setupLights() {
    const hemi = new THREE.HemisphereLight(0xffffff, 0xb9c2cc, 0.85);
    this.scene.add(hemi);

    const sun = new THREE.DirectionalLight(0xfff6e8, 1.0);
    sun.position.set(this.gridSize * 0.7, 42, this.gridSize * 0.4);
    const mapSize = this.quality.preset.shadowMapSize;
    this._shadowMapSize = mapSize;
    sun.castShadow = this.quality.preset.shadows;
    sun.shadow.mapSize.set(mapSize, mapSize);
    const s = this.gridSize * 0.75;
    sun.shadow.camera.left = -s; sun.shadow.camera.right = s;
    sun.shadow.camera.top = s; sun.shadow.camera.bottom = -s;
    sun.shadow.camera.far = 120;
    sun.shadow.bias = -0.0009;
    this.scene.add(sun);
    this.sun = sun;

    this.scene.add(new THREE.AmbientLight(0xffffff, 0.28));
  }

  _setupGround() {
    const g = this.gridSize;
    const groundGeo = new THREE.PlaneGeometry(g, g);
    const groundMat = new THREE.MeshLambertMaterial({ color: 0xcfd8c8 });
    const ground = new THREE.Mesh(groundGeo, groundMat);
    ground.rotation.x = -Math.PI / 2;
    ground.position.set(g / 2, 0, g / 2);
    ground.receiveShadow = true;
    ground.name = 'ground';
    this.scene.add(ground);
    this.ground = ground;

    const outer = new THREE.Mesh(
      new THREE.PlaneGeometry(g * 3, g * 3),
      new THREE.MeshLambertMaterial({ color: 0xc2cfba })
    );
    outer.rotation.x = -Math.PI / 2;
    outer.position.set(g / 2, -0.05, g / 2);
    outer.receiveShadow = true;
    this.scene.add(outer);

    const grid = new THREE.GridHelper(g, g, 0x9fb0a0, 0xb8c4b4);
    grid.position.set(g / 2, 0.02, g / 2);
    grid.material.opacity = 0.55;
    grid.material.transparent = true;
    this.scene.add(grid);
    this.grid = grid;

    this.roomsGroup = new THREE.Group(); this.roomsGroup.name = 'rooms';
    this.cagesGroup = new THREE.Group(); this.cagesGroup.name = 'cages';
    this.animalsGroup = new THREE.Group(); this.animalsGroup.name = 'animals';
    this.corridorsGroup = new THREE.Group(); this.corridorsGroup.name = 'corridors';
    this.ghostGroup = new THREE.Group(); this.ghostGroup.name = 'ghost';
    this.scene.add(this.roomsGroup, this.cagesGroup, this.animalsGroup,
                   this.corridorsGroup, this.ghostGroup);
  }

  resize() {
    const w = window.innerWidth;
    const h = window.innerHeight;
    this.renderer.setSize(w, h, false);
    this._updateFrustum();
  }

  _updateFrustum() {
    const aspect = window.innerWidth / window.innerHeight;
    const cam = this.camera;
    cam.top = this.zoom; cam.bottom = -this.zoom;
    cam.left = -this.zoom * aspect; cam.right = this.zoom * aspect;
    cam.updateProjectionMatrix();
  }

  _placeCamera() {
    const ce = Math.cos(ISO_ELEVATION);
    this.camera.position.set(
      this.target.x + CAM_DISTANCE * ce * Math.sin(this.azimuth),
      this.target.y + CAM_DISTANCE * Math.sin(ISO_ELEVATION),
      this.target.z + CAM_DISTANCE * ce * Math.cos(this.azimuth)
    );
    this.camera.lookAt(this.target);
  }

  /** Ekran koordinatını grid hücresine çevirir */
  pointerToGrid(clientX, clientY) {
    this._setPointer(clientX, clientY);
    const hit = new THREE.Vector3();
    if (!this.raycaster.ray.intersectPlane(this.groundPlane, hit)) return null;
    return { gx: Math.floor(hit.x), gz: Math.floor(hit.z), point: hit };
  }

  /** İmleç altındaki nesneleri döndürür (oda/kafes seçimi için) */
  pick(clientX, clientY, objects) {
    this._setPointer(clientX, clientY);
    return this.raycaster.intersectObjects(objects, true);
  }

  _setPointer(clientX, clientY) {
    const rect = this.canvas.getBoundingClientRect();
    this.pointer.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    this.pointer.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    this.raycaster.setFromCamera(this.pointer, this.camera);
  }

  /** Kamerayı belirli bir grid noktasına yumuşakça yöneltir. */
  focusOn(gx, gz) {
    this.focusTarget = { x: gx, z: gz };
  }

  /** @param {number} dt saniye */
  render(dt = 1 / 60) {
    this._keyboardPan(dt);
    const k = 1 - Math.pow(0.0001, dt); // kare hızından bağımsız yumuşatma

    if (this.focusTarget) {
      this.target.x += (this.focusTarget.x - this.target.x) * k;
      this.target.z += (this.focusTarget.z - this.target.z) * k;
      if (Math.hypot(this.focusTarget.x - this.target.x, this.focusTarget.z - this.target.z) < 0.05) {
        this.focusTarget = null;
      }
    }
    if (Math.abs(this.azimuthGoal - this.azimuth) > 1e-4) {
      this.azimuth += (this.azimuthGoal - this.azimuth) * k;
    } else {
      this.azimuth = this.azimuthGoal;
    }
    if (Math.abs(this.zoomGoal - this.zoom) > 1e-3) {
      this.zoom += (this.zoomGoal - this.zoom) * k;
      this._updateFrustum();
    }
    this._placeCamera();
    this.renderer.render(this.scene, this.camera);
  }

  /**
   * Kameraya bakan (ön) duvarlar alçaltılıp saydamlaştırılır; böylece
   * hangi yöne bakılırsa bakılsın oda içleri görünür kalır.
   */
  updateWallTransparency() {
    if (!this._wallsDirty && Math.abs(this.azimuth - this._lastWallAzimuth) <= 1e-4) {
      return { azimuth: this.azimuth };
    }
    this._wallsDirty = false;
    this._lastWallAzimuth = this.azimuth;

    const cx = Math.sin(this.azimuth);
    const cz = Math.cos(this.azimuth);
    const applyWall = (obj) => {
      const n = obj.userData.wallNormal;
      if (!n) return;
      const front = n.x * cx + n.z * cz > 0.25;
      const s = front ? 0.18 : 1;
      if (obj.scale.y !== s) {
        obj.scale.y = s;
        obj.position.y = obj.userData.wallBaseY - (1 - s) * obj.userData.wallHeight / 2;
      }
      if (obj.material) {
        obj.material.opacity = front ? 0.55 : 0.97;
        obj.material.transparent = true;
      }
      // Ön duvara takılı pencere/çerçeve duvarla birlikte gizlenir
      for (const att of obj.userData.attachments ?? []) att.visible = !front;
    };

    for (const roomMesh of this.roomsGroup.children) {
      const walls = roomMesh.userData?.walls;
      if (walls) {
        for (const w of walls) applyWall(w);
      } else {
        roomMesh.traverse(applyWall);
      }
    }
    return { azimuth: this.azimuth };
  }
}
