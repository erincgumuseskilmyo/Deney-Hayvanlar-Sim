import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import {
  QualityManager,
  QUALITY_PRESETS,
  detectRecommendedTier
} from '../src/world/QualityManager.js';
import { createGameServer } from '../server.js';

function memoryStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => { map.set(k, String(v)); }
  };
}

function httpGet(port, reqPath, headers = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({
      hostname: '127.0.0.1',
      port,
      path: reqPath,
      method: 'GET',
      headers
    }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({
        status: res.statusCode,
        headers: res.headers,
        body: Buffer.concat(chunks)
      }));
    });
    req.on('error', reject);
    req.end();
  });
}

test('detectRecommendedTier: orta düzey Android için medium döndürür', () => {
  const tier = detectRecommendedTier({
    userAgent: 'Mozilla/5.0 (Linux; Android 13; SM-A546E) AppleWebKit/537.36 Chrome/120.0.0.0 Mobile Safari/537.36',
    deviceMemory: 6,
    hardwareConcurrency: 8,
    coarsePointer: true
  });
  assert.equal(tier, 'medium');
  assert.equal(QUALITY_PRESETS.medium.antialias, false);
  assert.equal(QUALITY_PRESETS.medium.maxPixelRatio, 1.25);
  assert.equal(QUALITY_PRESETS.medium.animalShadows, false);
  assert.equal(QUALITY_PRESETS.medium.backdropBlur, false);
});

test('detectRecommendedTier: düşük bellekli Android için low döndürür', () => {
  const tier = detectRecommendedTier({
    userAgent: 'Mozilla/5.0 (Linux; Android 11; Redmi 9A) Mobile Safari/537.36',
    deviceMemory: 2,
    hardwareConcurrency: 4,
    coarsePointer: true
  });
  assert.equal(tier, 'low');
});

test('detectRecommendedTier: masaüstü için high döndürür', () => {
  const tier = detectRecommendedTier({
    userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120.0.0.0 Safari/537.36',
    deviceMemory: 16,
    hardwareConcurrency: 12,
    coarsePointer: false
  });
  assert.equal(tier, 'high');
});

test('QualityManager: otomatik modda düşük FPS sonrası kademe düşürür', () => {
  const q = new QualityManager({
    env: {
      userAgent: 'Windows NT 10.0',
      deviceMemory: 16,
      hardwareConcurrency: 12,
      coarsePointer: false
    },
    storage: memoryStorage(),
    mode: 'auto'
  });
  assert.equal(q.tier, 'high');

  const events = [];
  q.onChange((preset, _prev, meta) => events.push({ tier: preset.id, auto: meta.auto }));

  // 3.1 saniye boyunca ~16.6 FPS (dt = 0.06)
  for (let i = 0; i < 52; i++) q.recordFrame(0.06);
  assert.equal(q.tier, 'medium');

  for (let i = 0; i < 52; i++) q.recordFrame(0.06);
  assert.equal(q.tier, 'low');

  assert.deepEqual(events, [
    { tier: 'medium', auto: true },
    { tier: 'low', auto: true }
  ]);
});

test('QualityManager: elle seçilen modda otomatik kademe düşürmez', () => {
  const storage = memoryStorage();
  const q = new QualityManager({
    env: { userAgent: 'Android 13', deviceMemory: 6, hardwareConcurrency: 8, coarsePointer: true },
    storage,
    mode: 'medium'
  });
  assert.equal(q.tier, 'medium');
  for (let i = 0; i < 80; i++) q.recordFrame(0.08);
  assert.equal(q.tier, 'medium');
});

test('createGameServer: MIME, gzip sıkıştırma, ETag 304 ve path traversal koruması', async () => {
  const distDir = fs.existsSync(path.resolve('dist/index.html'))
    ? path.resolve('dist')
    : null;

  let tempRoot = null;
  let targetDist = distDir;
  if (!targetDist) {
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'dhbs-srv-'));
    fs.mkdirSync(path.join(tempRoot, 'models'), { recursive: true });
    fs.writeFileSync(path.join(tempRoot, 'index.html'), '<!doctype html><html><body>' + 'ok '.repeat(200) + '</body></html>');
    fs.writeFileSync(path.join(tempRoot, 'models', 'manifest.json'), JSON.stringify({ version: 1, models: {} }).padEnd(400, ' '));
    fs.writeFileSync(path.join(tempRoot, 'models', 'animal_mouse.glb'), Buffer.alloc(1024, 65));
    targetDist = tempRoot;
  }

  const server = createGameServer({ distDir: targetDist });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();

  try {
    const health = await httpGet(port, '/healthz');
    assert.equal(health.status, 200);
    assert.deepEqual(JSON.parse(health.body.toString('utf8')), { ok: true });

    const root = await httpGet(port, '/', { 'Accept-Encoding': 'gzip' });
    assert.equal(root.status, 200);
    assert.match(root.headers['content-type'], /^text\/html/);
    assert.match(root.headers['cache-control'], /no-cache/);
    assert.equal(root.headers['content-encoding'], 'gzip');
    const html = zlib.gunzipSync(root.body).toString('utf8');
    assert.match(html, /<!doctype html>/i);

    const manifest = await httpGet(port, '/models/manifest.json');
    assert.equal(manifest.status, 200);
    assert.match(manifest.headers['content-type'], /^application\/json/);

    const glb = await httpGet(port, '/models/animal_mouse.glb', { 'Accept-Encoding': 'gzip' });
    assert.equal(glb.status, 200);
    assert.equal(glb.headers['content-type'], 'model/gltf-binary');
    assert.equal(glb.headers['content-encoding'], 'gzip');
    assert.ok(glb.headers.etag);

    const glb304 = await httpGet(port, '/models/animal_mouse.glb', { 'If-None-Match': glb.headers.etag });
    assert.equal(glb304.status, 304);

    const traversal = await httpGet(port, '/../package.json');
    assert.ok(traversal.status === 403 || traversal.status === 404);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    if (tempRoot) fs.rmSync(tempRoot, { recursive: true, force: true });
  }
});
