import * as THREE from 'three';

/**
 * ODA TİPİNE ÖZEL LOW-POLY 3B EKİPMANLAR
 *
 * Her oda tipi için kanonik oda boyutunda ([-baseW/2..+baseW/2], [-baseD/2..+baseD/2],
 * zemin üstü y = 0.12) hafif prosedürel ekipman üretir.
 *
 * - Paylaşılan malzemeler `userData.shared = true` taşır; oda yıkıldığında veya
 *   döndürüldüğünde `disposeTree` bunları bozmaz.
 * - Barındırma odalarında (animal, quarantine, post_op, experimental, ivc, specialized)
 *   -z duvarı kafes rafı alanı olduğundan ekipmanlar +z köşelerine (kapı boşluğu
 *   x ∈ [-0.65, +0.65] dışında kalacak şekilde) yerleştirilir.
 */

const FLOOR_Y = 0.12;
const matCache = new Map();

function mat(color, opts = {}) {
  const key = `${color}|${opts.opacity ?? 1}|${opts.basic ? 'b' : 'l'}`;
  let m = matCache.get(key);
  if (!m) {
    m = opts.basic
      ? new THREE.MeshBasicMaterial({ color, transparent: opts.opacity !== undefined && opts.opacity < 1, opacity: opts.opacity ?? 1 })
      : new THREE.MeshLambertMaterial({ color, transparent: opts.opacity !== undefined && opts.opacity < 1, opacity: opts.opacity ?? 1 });
    m.userData.shared = true;
    matCache.set(key, m);
  }
  return m;
}

function box(g, w, h, d, color, x, y, z, opts = {}) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat(color, opts));
  m.position.set(x, FLOOR_Y + y + h / 2, z);
  if (opts.ry) m.rotation.y = opts.ry;
  if (opts.rx) m.rotation.x = opts.rx;
  if (opts.rz) m.rotation.z = opts.rz;
  g.add(m);
  return m;
}

function cyl(g, rt, rb, h, seg, color, x, y, z, opts = {}) {
  const m = new THREE.Mesh(new THREE.CylinderGeometry(rt, rb, h, seg), mat(color, opts));
  m.position.set(x, FLOOR_Y + y + h / 2, z);
  if (opts.rx) m.rotation.x = opts.rx;
  if (opts.rz) m.rotation.z = opts.rz;
  g.add(m);
  return m;
}

function addDesk(g, x, z, w = 1.0, d = 0.52, topColor = 0xd2b99a) {
  box(g, w, 0.05, d, topColor, x, 0.42, z);
  const lx = w / 2 - 0.06;
  const lz = d / 2 - 0.06;
  for (const sx of [-lx, lx]) {
    for (const sz of [-lz, lz]) {
      box(g, 0.045, 0.42, 0.045, 0x5c6672, x + sx, 0, z + sz);
    }
  }
}

function addChair(g, x, z, color = 0x4a6b8a) {
  box(g, 0.3, 0.04, 0.3, color, x, 0.24, z);
  box(g, 0.28, 0.26, 0.04, color, x, 0.28, z - 0.13);
  cyl(g, 0.03, 0.03, 0.24, 6, 0x3b424c, x, 0, z);
  box(g, 0.26, 0.025, 0.26, 0x3b424c, x, 0, z);
}

function addMonitor(g, x, z, ry = 0) {
  const grp = new THREE.Group();
  grp.position.set(x, FLOOR_Y + 0.47, z);
  grp.rotation.y = ry;
  const base = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.02, 0.1), mat(0x3a404a));
  base.position.y = 0.01;
  const stand = new THREE.Mesh(new THREE.BoxGeometry(0.035, 0.08, 0.03), mat(0x3a404a));
  stand.position.set(0, 0.06, -0.02);
  const screen = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.2, 0.025), mat(0x2d3642));
  screen.position.set(0, 0.18, -0.02);
  const glow = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.16, 0.008), mat(0x7fb3d5, { basic: true }));
  glow.position.set(0, 0.18, -0.004);
  grp.add(base, stand, screen, glow);
  g.add(grp);
}

function addSteelTable(g, x, z, w = 1.1, d = 0.55, h = 0.48) {
  box(g, w, 0.04, d, 0xbec7d0, x, h, z);
  const lx = w / 2 - 0.06;
  const lz = d / 2 - 0.06;
  for (const sx of [-lx, lx]) {
    for (const sz of [-lz, lz]) {
      box(g, 0.04, h, 0.04, 0x8f9aa6, x + sx, 0, z + sz);
    }
  }
}

function addCart(g, x, z, color = 0xc9d1da) {
  const w = 0.46; const d = 0.34;
  box(g, w, 0.03, d, color, x, 0.44, z);
  box(g, w, 0.03, d, color, x, 0.16, z);
  for (const sx of [-0.2, 0.2]) {
    for (const sz of [-0.14, 0.14]) {
      box(g, 0.025, 0.48, 0.025, 0x7e8a96, x + sx, 0.04, z + sz);
      cyl(g, 0.03, 0.03, 0.025, 6, 0x3b424c, x + sx, 0, z + sz, { rx: Math.PI / 2 });
    }
  }
}

function addMicroscope(g, x, y, z) {
  box(g, 0.14, 0.03, 0.18, 0x454f5b, x, y, z);
  box(g, 0.04, 0.2, 0.05, 0xd8dee5, x, y + 0.03, z - 0.05);
  box(g, 0.1, 0.015, 0.1, 0x2c343d, x, y + 0.1, z + 0.01);
  cyl(g, 0.02, 0.02, 0.1, 6, 0x333c46, x, y + 0.18, z - 0.01, { rx: 0.4 });
}

function addWallPanel(g, x, z, w = 0.42, h = 0.32, color = 0x5d8aa8) {
  box(g, w, h, 0.04, 0xe8edf2, x, 0.72, z);
  box(g, w * 0.8, h * 0.55, 0.02, color, x, 0.79, z + 0.025, { basic: true });
}

function addHepaVent(g, x, z) {
  box(g, 0.58, 0.24, 0.05, 0xd5dce3, x, 0.96, z);
  for (let i = 0; i < 4; i++) {
    box(g, 0.5, 0.02, 0.06, 0x7e8d9c, x, 0.99 + i * 0.055, z + 0.01);
  }
}

function addGasCylinder(g, x, z, bodyColor = 0x3f7fb5) {
  cyl(g, 0.075, 0.075, 0.62, 8, bodyColor, x, 0, z);
  cyl(g, 0.03, 0.075, 0.08, 8, bodyColor, x, 0.62, z);
  cyl(g, 0.022, 0.022, 0.07, 6, 0xc9a646, x, 0.7, z);
}

/** Toplantı Salonunda 5 HADYEK üyesinin kanonik oturma koordinatları */
export const MEETING_SEATS = [
  { x: 1.24, z: 0.08, rot: -Math.PI / 2 }, // Başkan (veteriner hekim)
  { x: -0.78, z: -0.66, rot: 0 },          // Bilim insanı
  { x: -0.26, z: -0.66, rot: 0 },          // İstatistikçi
  { x: 0.26, z: -0.66, rot: 0 },           // Sivil üye
  { x: 0.78, z: -0.66, rot: 0 }            // Hukukçu
];

// ---------- 18 ODA TİPİ ÜRETİCİLERİ ----------

export const EQUIPMENT_BUILDERS = {
  // 3×3 İdari Birim
  administration(g, bw, bd) {
    const zBack = -bd / 2 + 0.34;
    addDesk(g, -0.45, -0.45, 1.15, 0.56);
    addMonitor(g, -0.45, -0.52);
    addChair(g, -0.45, 0.06, 0x3f6587);
    // Dosya dolabı
    box(g, 0.52, 0.88, 0.38, 0x9aa6b2, bw / 2 - 0.52, 0, zBack);
    for (let i = 0; i < 3; i++) {
      box(g, 0.44, 0.24, 0.02, 0xbfc8d2, bw / 2 - 0.52, 0.06 + i * 0.27, zBack + 0.195);
    }
    // Duvar panosu + misafir sandalyesi
    addWallPanel(g, -0.45, -bd / 2 + 0.16, 0.85, 0.42, 0xe8f0f6);
    addChair(g, 0.55, 0.45, 0x6f8193);
  },

  // 4×3 Toplantı Salonu (HADYEK aylık toplantı odası)
  meeting_room(g, bw, bd) {
    // Orta halı
    box(g, 2.95, 0.015, 2.05, 0x5b6f8a, 0.08, 0, 0.08);
    // Ahşap toplantı masası
    box(g, 2.05, 0.055, 0.88, 0xa3825f, 0, 0.42, 0.08);
    for (const lx of [-0.9, 0.9]) {
      for (const lz of [-0.32, 0.32]) {
        box(g, 0.06, 0.42, 0.06, 0x7c6044, lx, 0, 0.08 + lz);
      }
    }
    // Masa üstünde başvuru dosyaları ve su bardakları
    box(g, 0.26, 0.02, 0.18, 0xe8eef4, -0.58, 0.475, -0.1);
    box(g, 0.26, 0.02, 0.18, 0xf2e8d5, 0.05, 0.475, 0.02);
    box(g, 0.26, 0.02, 0.18, 0xe8eef4, 0.65, 0.475, 0.08);
    cyl(g, 0.028, 0.024, 0.06, 6, 0xa8d0e6, -0.32, 0.475, -0.14, { opacity: 0.7 });
    cyl(g, 0.028, 0.024, 0.06, 6, 0xa8d0e6, 0.32, 0.475, -0.14, { opacity: 0.7 });

    // 5 HADYEK üyesi sandalyesi + 1 koordinatör sandalyesi
    for (const s of MEETING_SEATS) {
      const grp = new THREE.Group();
      grp.position.set(s.x, 0, s.z);
      grp.rotation.y = s.rot;
      addChair(grp, 0, 0, 0x46566b);
      g.add(grp);
    }
    const coord = new THREE.Group();
    coord.position.set(0, 0, 0.82);
    coord.rotation.y = Math.PI;
    addChair(coord, 0, 0, 0x4a7fb5);
    g.add(coord);

    // Duvarda HADYEK panosu (-z)
    box(g, 1.4, 0.56, 0.04, 0x23303f, 0, 0.66, -bd / 2 + 0.17);
    box(g, 1.18, 0.08, 0.02, 0x9bb2c9, 0, 1.0, -bd / 2 + 0.195, { basic: true });
    box(g, 0.96, 0.05, 0.02, 0xd8e2ec, 0, 0.84, -bd / 2 + 0.195, { basic: true });
  },

  // 3×2 Personel Dinlenme Odası
  staff(g, bw, bd) {
    const zBack = -bd / 2 + 0.35;
    // Kanepe
    box(g, 1.25, 0.22, 0.48, 0x6d8e78, -0.55, 0, zBack + 0.08);
    box(g, 1.25, 0.32, 0.12, 0x5d7d68, -0.55, 0.22, zBack - 0.1);
    box(g, 0.1, 0.16, 0.48, 0x5d7d68, -1.125, 0.22, zBack + 0.08);
    box(g, 0.1, 0.16, 0.48, 0x5d7d68, 0.025, 0.22, zBack + 0.08);
    // Orta sehpa + kupalar
    box(g, 0.65, 0.04, 0.36, 0xcab08c, -0.55, 0.2, 0.22);
    box(g, 0.06, 0.2, 0.06, 0x9e8462, -0.8, 0, 0.22);
    box(g, 0.06, 0.2, 0.06, 0x9e8462, -0.3, 0, 0.22);
    cyl(g, 0.035, 0.03, 0.06, 6, 0xf2f4f7, -0.64, 0.24, 0.2);
    cyl(g, 0.035, 0.03, 0.06, 6, 0xd87b5a, -0.46, 0.24, 0.24);
    // Mini tezgâh + kahve makinesi + mini buzdolabı
    box(g, 0.65, 0.46, 0.42, 0xd8dfe6, bw / 2 - 0.52, 0, zBack);
    box(g, 0.22, 0.24, 0.2, 0x3b444f, bw / 2 - 0.64, 0.46, zBack);
    box(g, 0.34, 0.64, 0.38, 0xedf1f5, bw / 2 - 0.36, 0, 0.36);
  },

  // 2×3 Soyunma / Duş Odası
  changing(g, bw, bd) {
    // Soyunma dolapları sırası
    for (let i = 0; i < 3; i++) {
      box(g, 0.32, 0.96, 0.34, i % 2 === 0 ? 0x8ea3b8 : 0x9cb0c4, -bw / 2 + 0.34, 0, -0.65 + i * 0.35);
    }
    // Oturma bankı
    box(g, 0.24, 0.04, 0.95, 0xc3a27a, 0.02, 0.22, -0.25);
    box(g, 0.05, 0.22, 0.05, 0x5c6672, 0.02, 0, -0.6);
    box(g, 0.05, 0.22, 0.05, 0x5c6672, 0.02, 0, 0.1);
    // Duş kabini
    box(g, 0.64, 0.06, 0.64, 0xe8edf2, bw / 2 - 0.48, 0, -bd / 2 + 0.48);
    box(g, 0.03, 0.98, 0.64, 0xa8d0e6, bw / 2 - 0.8, 0.06, -bd / 2 + 0.48, { opacity: 0.45 });
    box(g, 0.64, 0.98, 0.03, 0xa8d0e6, bw / 2 - 0.48, 0.06, -bd / 2 + 0.8, { opacity: 0.45 });
    cyl(g, 0.08, 0.03, 0.05, 8, 0x8d99a6, bw / 2 - 0.48, 0.92, -bd / 2 + 0.3);
    // Lavabo
    box(g, 0.38, 0.4, 0.32, 0xeff3f7, bw / 2 - 0.42, 0, 0.48);
  },

  // 3×2 Sistem Kontrol (Mekanik) Odası
  utility(g, bw, bd) {
    const zBack = -bd / 2 + 0.42;
    // HVAC ünitesi + havalandırma kanalı
    box(g, 1.05, 0.78, 0.54, 0x8c97a3, -0.68, 0, zBack);
    cyl(g, 0.18, 0.18, 0.08, 10, 0x505a64, -0.92, 0.32, zBack + 0.26, { rx: Math.PI / 2 });
    box(g, 1.35, 0.18, 0.22, 0xb0bac4, -0.45, 0.78, zBack);
    // Elektrik / alarm kontrol panosu
    box(g, 0.56, 0.88, 0.26, 0xd0d6dc, 0.25, 0, zBack - 0.06);
    box(g, 0.1, 0.08, 0.02, 0x4f9d69, 0.15, 0.68, zBack + 0.08, { basic: true });
    box(g, 0.1, 0.08, 0.02, 0xd79b3c, 0.32, 0.68, zBack + 0.08, { basic: true });
    // Yedek güç / kazan ünitesi
    cyl(g, 0.24, 0.24, 0.76, 10, 0x7e8a98, bw / 2 - 0.52, 0, zBack + 0.06);
    cyl(g, 0.06, 0.06, 0.26, 6, 0x5c6672, bw / 2 - 0.52, 0.76, zBack + 0.06);
  },

  // 3×2 Yem ve Altlık Deposu (ayrı depolama — s. 49)
  food_storage(g, bw, bd) {
    const zBack = -bd / 2 + 0.36;
    // Sol: yem paleti + yem çuvalları
    box(g, 0.92, 0.07, 0.66, 0xb89668, -0.78, 0, zBack + 0.08);
    const bagColors = [0xd4b679, 0xc9a96c, 0xdcc084];
    for (let i = 0; i < 3; i++) {
      box(g, 0.26, 0.24, 0.42, bagColors[i], -1.04 + i * 0.27, 0.07, zBack + 0.08);
    }
    box(g, 0.52, 0.22, 0.36, 0xc9a96c, -0.78, 0.31, zBack + 0.08);
    // Sağ: ayrı istiflenmiş altlık balyaları
    box(g, 0.88, 0.07, 0.64, 0xa8865c, bw / 2 - 0.66, 0, zBack + 0.08);
    box(g, 0.38, 0.28, 0.44, 0xe8dcc0, bw / 2 - 0.86, 0.07, zBack + 0.08);
    box(g, 0.38, 0.28, 0.44, 0xdfd0ad, bw / 2 - 0.44, 0.07, zBack + 0.08);
    box(g, 0.44, 0.26, 0.4, 0xeadfb8, bw / 2 - 0.65, 0.35, zBack + 0.08);
    // Sıcaklık/nem izleme paneli
    addWallPanel(g, 0.02, -bd / 2 + 0.16, 0.36, 0.24, 0x5c9e79);
  },

  // 3×3 Yıkama ve Sterilizasyon Odası
  cleaning(g, bw, bd) {
    const zBack = -bd / 2 + 0.44;
    // Otoklav / sterilizatör
    box(g, 0.72, 0.88, 0.62, 0xbfc8d2, -0.76, 0, zBack);
    cyl(g, 0.22, 0.22, 0.06, 10, 0x7c8a98, -0.76, 0.38, zBack + 0.32, { rx: Math.PI / 2 });
    cyl(g, 0.08, 0.08, 0.04, 6, 0x3b444f, -0.76, 0.48, zBack + 0.36, { rx: Math.PI / 2 });
    // Kafes yıkama kabini
    box(g, 0.82, 0.94, 0.66, 0xb0bcc8, 0.18, 0, zBack);
    box(g, 0.64, 0.46, 0.03, 0x7ea5bd, 0.18, 0.32, zBack + 0.335, { opacity: 0.6 });
    // Çift gözlü çelik yıkama tezgâhı
    addSteelTable(g, bw / 2 - 0.56, 0.36, 0.56, 1.0, 0.46);
    box(g, 0.36, 0.04, 0.34, 0x6f7f8f, bw / 2 - 0.56, 0.49, 0.16);
    box(g, 0.36, 0.04, 0.34, 0x6f7f8f, bw / 2 - 0.56, 0.49, 0.58);
    // Kurutma arabası
    addCart(g, -0.68, 0.48, 0xd8e0e8);
  },

  // 2×2 Geçici Atık Deposu
  waste_store(g, bw, bd) {
    const zBack = -bd / 2 + 0.42;
    // Kırmızı tıbbi atık kovası
    cyl(g, 0.2, 0.17, 0.48, 8, 0xc84b44, -0.36, 0, zBack);
    cyl(g, 0.21, 0.21, 0.05, 8, 0xa83832, -0.36, 0.48, zBack);
    // Sarı tehlikeli atık kutusu
    box(g, 0.36, 0.44, 0.34, 0xd9a738, 0.34, 0, zBack);
    box(g, 0.38, 0.05, 0.36, 0xb88924, 0.34, 0.44, zBack);
    // Mühürlü atık poşeti
    cyl(g, 0.14, 0.19, 0.34, 7, 0x4b535c, -0.36, 0, 0.34);
    // Duvar egzoz fanı
    addHepaVent(g, 0, -bd / 2 + 0.17);
  },

  // 4×4 Üretim ve Barındırma Odası (-z raf alanı boş; ekipmanlar +z kapı yanlarında)
  animal(g, bw, bd) {
    const zFront = bd / 2 - 0.44;
    addCart(g, bw / 2 - 0.56, bd / 2 - 0.52, 0xcfd7e0);
    // El dezenfektan standı
    cyl(g, 0.09, 0.11, 0.03, 6, 0x7a8794, -bw / 2 + 0.44, 0, zFront);
    cyl(g, 0.025, 0.025, 0.52, 6, 0x9aa6b2, -bw / 2 + 0.44, 0.03, zFront);
    box(g, 0.1, 0.14, 0.08, 0xe8f4f8, -bw / 2 + 0.44, 0.55, zFront);
    // Dijital iklim paneli + HEPA menfez (+z duvarı, kapının iki yanında)
    box(g, 0.38, 0.24, 0.04, 0xe8edf2, -1.15, 0.72, bd / 2 - 0.18);
    box(g, 0.30, 0.13, 0.02, 0x4f9d69, -1.15, 0.79, bd / 2 - 0.205, { basic: true });
    addHepaVent(g, 1.15, bd / 2 - 0.18);
  },

  // 3×3 Kabul ve Karantina Odası (-z raf alanı boş; ekipmanlar +z kapı yanında)
  quarantine(g, bw, bd) {
    // Dezenfektan paspas (kapı girişinde, alçak)
    box(g, 0.72, 0.025, 0.38, 0x5c8ab0, 0, 0, bd / 2 - 0.42);
    // Çelik muayene masası (ön sol köşe)
    addSteelTable(g, -bw / 2 + 0.58, bd / 2 - 0.48, 0.78, 0.44, 0.46);
    // İzolasyon izleme panosu + HEPA menfez (+z duvarı, kapı yanları)
    box(g, 0.44, 0.28, 0.04, 0xe8edf2, -1.02, 0.72, bd / 2 - 0.18);
    box(g, 0.35, 0.15, 0.02, 0xd79b3c, -1.02, 0.79, bd / 2 - 0.205, { basic: true });
    addHepaVent(g, 1.0, bd / 2 - 0.18);
  },

  // 3×2 Basit Girişim Odası
  simple_procedure(g, bw, bd) {
    const zBack = -bd / 2 + 0.42;
    // Otopsi / girişim masası
    addSteelTable(g, -0.52, 0.08, 1.05, 0.52, 0.46);
    // Tanı tezgâhı + mikroskop
    addSteelTable(g, bw / 2 - 0.62, zBack, 0.86, 0.46, 0.46);
    addMicroscope(g, bw / 2 - 0.62, 0.5, zBack);
    // Küçük malzeme dolabı + tıbbi atık kovası
    box(g, 0.44, 0.78, 0.32, 0xe5ebf0, -bw / 2 + 0.38, 0, zBack);
    cyl(g, 0.12, 0.1, 0.3, 7, 0xc84b44, 0.12, 0, 0.44);
  },

  // 3×3 Operasyon Odası (s. 53)
  operation(g, bw, bd) {
    const zBack = -bd / 2 + 0.34;
    // Operasyon masası (merkez)
    cyl(g, 0.14, 0.2, 0.38, 8, 0x8f9aa6, 0, 0, 0);
    box(g, 1.15, 0.06, 0.54, 0xcad3dc, 0, 0.38, 0);
    box(g, 0.96, 0.03, 0.42, 0x6ea39f, 0, 0.44, 0);
    // Kollu operasyon lambası
    cyl(g, 0.025, 0.025, 0.55, 6, 0xd8dfe6, 0, 0.92, -0.15);
    cyl(g, 0.26, 0.2, 0.07, 10, 0xf2f5f8, 0, 0.88, 0);
    cyl(g, 0.2, 0.2, 0.02, 10, 0xfff8d6, 0, 0.865, 0, { basic: true });
    // Mobil anestezi cihazı + oksijen tüpü
    box(g, 0.34, 0.58, 0.32, 0xe0e6ec, -0.86, 0, -0.2);
    addGasCylinder(g, -0.94, 0.14, 0x3b86b8);
    // Cerrahi set arabası + monitör + HEPA filtre
    addCart(g, 0.88, 0.22, 0xc8d2dc);
    addMonitor(g, 0.72, zBack, 0);
    addHepaVent(g, -0.45, -bd / 2 + 0.17);
  },

  // 3×2 Reanimasyon / Post-operatif Bakım (-z raf alanı boş; ekipmanlar +z kapı yanlarında)
  post_op(g, bw, bd) {
    const zFront = bd / 2 - 0.42;
    // Isıtmalı uyanma kabini (ön sol)
    box(g, 0.64, 0.48, 0.4, 0xeaf0f5, -bw / 2 + 0.52, 0, zFront);
    box(g, 0.52, 0.28, 0.03, 0x99d0e6, -bw / 2 + 0.52, 0.12, zFront - 0.205, { opacity: 0.5 });
    // Oksijen tüpü (kapı sol kenarı dışında) + ağrı kesici/ilaç arabası (ön sağ)
    addGasCylinder(g, -0.56, bd / 2 - 0.38, 0x3b86b8);
    addCart(g, bw / 2 - 0.52, zFront, 0xd8e6e2);
  },

  // 4×3 Araştırma / Deney Odası (-z raf alanı boş; tezgâh ve bilgisayar +z köşelerinde)
  experimental(g, bw, bd) {
    const zFront = bd / 2 - 0.48;
    addSteelTable(g, -1.24, zFront, 1.12, 0.48, 0.46);
    addMicroscope(g, -1.55, 0.5, zFront);
    // Hassas terazi
    box(g, 0.24, 0.06, 0.22, 0xe8edf2, -1.02, 0.5, zFront);
    cyl(g, 0.075, 0.075, 0.015, 8, 0xbec7d0, -1.02, 0.56, zFront);
    // Veri kayıt bilgisayarı (ön sağ)
    addDesk(g, 1.3, zFront, 0.84, 0.46, 0xd8dfe6);
    addMonitor(g, 1.3, zFront, Math.PI);
  },

  // 4×3 Eğitim Sınıfı
  classroom(g, bw, bd) {
    const zBack = -bd / 2 + 0.18;
    // Yazı tahtası / sunum perdesi
    box(g, 1.9, 0.68, 0.05, 0x304a3e, 0, 0.54, zBack);
    box(g, 2.0, 0.05, 0.07, 0xb89668, 0, 0.51, zBack + 0.01);
    // Eğitmen kürsüsü
    box(g, 0.44, 0.58, 0.34, 0x9c7b57, -1.18, 0, -bd / 2 + 0.55);
    // İki sıra öğrenci masası ve sandalyeleri
    for (const rz of [0.02, 0.78]) {
      for (const rx of [-0.88, 0.88]) {
        addDesk(g, rx, rz, 1.15, 0.42, 0xd9c2a3);
        addChair(g, rx - 0.28, rz + 0.34, 0x5c7591);
        addChair(g, rx + 0.28, rz + 0.34, 0x5c7591);
      }
    }
  },

  // 4×3 Genotiplendirme Laboratuvarı
  genetics(g, bw, bd) {
    const zBack = -bd / 2 + 0.42;
    // Ana laboratuvar tezgâhı + PCR + jel elektroforez + santrifüj
    addSteelTable(g, -0.58, zBack, 1.75, 0.52, 0.46);
    box(g, 0.28, 0.18, 0.24, 0x4b6a8a, -1.12, 0.5, zBack); // PCR termal döngü
    box(g, 0.3, 0.11, 0.22, 0x9ccbe0, -0.58, 0.5, zBack, { opacity: 0.65 }); // jel tankı
    cyl(g, 0.11, 0.12, 0.15, 8, 0xe8edf2, -0.05, 0.5, zBack); // mikrosantrifüj
    // Biyogüvenlik (laminar) kabini
    box(g, 0.96, 0.88, 0.52, 0xe6edf2, bw / 2 - 0.78, 0, zBack);
    box(g, 0.84, 0.38, 0.03, 0x9ad0e6, bw / 2 - 0.78, 0.36, zBack + 0.265, { opacity: 0.48 });
    // -80 °C derin dondurucu + bilgisayar istasyonu
    box(g, 0.62, 0.94, 0.56, 0xd8e2ec, -bw / 2 + 0.52, 0, 0.55);
    addDesk(g, 0.72, 0.55, 0.88, 0.46, 0xd8dfe6);
    addMonitor(g, 0.72, 0.5, 0);
  },

  // 4×4 IVC Odası (-z raf alanı boş; kule ve istasyon +z köşelerinde)
  ivc(g, bw, bd) {
    const zFront = bd / 2 - 0.52;
    // IVC hava üfleme / HEPA kulesi
    box(g, 0.66, 1.06, 0.5, 0x6f93bd, -bw / 2 + 0.58, 0, zFront);
    box(g, 0.46, 0.18, 0.03, 0x89d0a2, -bw / 2 + 0.58, 0.76, zFront - 0.26, { basic: true });
    // Laminar kafes değiştirme istasyonu
    box(g, 0.86, 0.86, 0.5, 0xe2eaf0, bw / 2 - 0.72, 0, zFront);
    box(g, 0.74, 0.34, 0.03, 0xa8d0e6, bw / 2 - 0.72, 0.42, zFront - 0.255, { opacity: 0.48 });
    addHepaVent(g, 1.15, bd / 2 - 0.18);
  },

  // 4×3 Özel Hayvan Odası (-z raf alanı boş; ekipmanlar +z köşelerinde)
  specialized(g, bw, bd) {
    const zFront = bd / 2 - 0.42;
    // Soğutma / iklim ünitesi (tavşan için 11–21 °C)
    box(g, 0.68, 0.82, 0.42, 0x99b6cc, -bw / 2 + 0.58, 0, zFront);
    box(g, 0.54, 0.18, 0.03, 0x5c7f99, -bw / 2 + 0.58, 0.56, zFront - 0.22);
    // Kompakt yem / otluk rafı
    box(g, 0.76, 0.64, 0.36, 0xcab08c, bw / 2 - 0.66, 0, zFront);
    box(g, 0.66, 0.16, 0.26, 0xd8d090, bw / 2 - 0.66, 0.34, zFront);
    // Dijital termometre paneli (+z duvarı, kapı solunda)
    box(g, 0.42, 0.26, 0.04, 0xe8edf2, -1.18, 0.72, bd / 2 - 0.18);
    box(g, 0.34, 0.14, 0.02, 0x4f9d69, -1.18, 0.79, bd / 2 - 0.205, { basic: true });
  }
};

/**
 * Verilen oda tipi için ekipman grubu üretir.
 * Bilinmeyen oda tipinde boş bir Group döner.
 */
export function buildRoomEquipment(typeId, baseW, baseD) {
  const group = new THREE.Group();
  group.name = `equipment:${typeId}`;
  const builder = EQUIPMENT_BUILDERS[typeId];
  if (builder) builder(group, baseW, baseD);
  return group;
}
