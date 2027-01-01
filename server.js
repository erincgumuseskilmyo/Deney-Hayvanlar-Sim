/**
 * Bağımlılıksız Node.js üretim sunucusu (yalnız yerleşik modüller).
 *
 * Kullanım:
 *   npm start                  # dist/ derler ve http://0.0.0.0:8080 başlatır
 *   node server.js             # hazır dist/ klasörünü sunar
 *   node server.js --port 9000 # farklı port
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_DIST = path.join(__dirname, 'dist');
const DEFAULT_PORT = Number(process.env.PORT) || 8080;
const DEFAULT_HOST = process.env.HOST || '0.0.0.0';

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.wasm': 'application/wasm',
  '.glb': 'model/gltf-binary',
  '.txt': 'text/plain; charset=utf-8'
};

const COMPRESSIBLE_EXTS = new Set([
  '.html', '.js', '.mjs', '.css', '.json', '.webmanifest', '.svg', '.glb', '.txt'
]);

const MAX_CACHE_ENTRIES = 64;
const MAX_CACHE_FILE_BYTES = 8 * 1024 * 1024;

function cacheControlFor(relPath) {
  const norm = relPath.replace(/\\/g, '/').replace(/^\/+/, '');
  if (norm === 'index.html' || norm === 'manifest.webmanifest' || norm === 'models/manifest.json') {
    return 'no-cache, no-store, must-revalidate';
  }
  if (norm.startsWith('assets/')) {
    return 'public, max-age=31536000, immutable';
  }
  if (norm.startsWith('models/') && norm.endsWith('.glb')) {
    return 'public, max-age=3600';
  }
  return 'public, max-age=300';
}

function makeEtag(stat) {
  return `"${stat.size.toString(16)}-${Math.trunc(stat.mtimeMs).toString(16)}"`;
}

function pickEncoding(acceptEncoding) {
  if (!acceptEncoding) return null;
  if (/\bbr\b/i.test(acceptEncoding)) return 'br';
  if (/\bgzip\b/i.test(acceptEncoding)) return 'gzip';
  return null;
}

function getLocalIPv4Addresses() {
  const out = [];
  const nets = os.networkInterfaces();
  for (const list of Object.values(nets)) {
    for (const info of list ?? []) {
      if (info.family === 'IPv4' && !info.internal) out.push(info.address);
    }
  }
  return out;
}

function sendJson(res, status, payload) {
  const body = Buffer.from(JSON.stringify(payload));
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-cache, no-store, must-revalidate',
    'Content-Length': body.length
  });
  res.end(body);
}

/**
 * Oyun üretim sunucusunu oluşturur.
 * @param {object} [opts]
 * @param {string} [opts.distDir]
 * @param {number} [opts.port]
 * @param {string} [opts.host]
 */
export function createGameServer(opts = {}) {
  const distDir = path.resolve(opts.distDir ?? DEFAULT_DIST);
  const compCache = new Map(); // key -> Buffer

  function cacheGet(key) {
    return compCache.get(key) ?? null;
  }
  function cacheSet(key, buf) {
    if (compCache.size >= MAX_CACHE_ENTRIES) {
      const oldest = compCache.keys().next().value;
      if (oldest !== undefined) compCache.delete(oldest);
    }
    compCache.set(key, buf);
  }

  function compressBuffer(raw, encoding, cacheKey) {
    const cached = cacheGet(cacheKey);
    if (cached) return cached;
    const out = encoding === 'br'
      ? zlib.brotliCompressSync(raw, {
          params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 5 }
        })
      : zlib.gzipSync(raw, { level: 6 });
    cacheSet(cacheKey, out);
    return out;
  }

  const server = http.createServer((req, res) => {
    const method = req.method || 'GET';
    if (method !== 'GET' && method !== 'HEAD') {
      res.writeHead(405, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Method Not Allowed');
      return;
    }

    let urlPath;
    try {
      const parsed = new URL(req.url || '/', 'http://localhost');
      urlPath = decodeURIComponent(parsed.pathname);
    } catch {
      res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Bad Request');
      return;
    }

    if (urlPath === '/healthz') {
      sendJson(res, 200, { ok: true });
      return;
    }

    // Path traversal koruması: ham yolda ".." içeren istekleri reddet
    const normalized = path.posix.normalize(urlPath.replace(/\\/g, '/'));
    if (normalized.split('/').includes('..')) {
      res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Forbidden');
      return;
    }

    let relPath = normalized.replace(/^\/+/, '');
    if (!relPath || relPath.endsWith('/')) relPath += 'index.html';

    const filePath = path.resolve(distDir, relPath);
    if (filePath !== distDir && !filePath.startsWith(distDir + path.sep)) {
      res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Forbidden');
      return;
    }

    let stat;
    try {
      stat = fs.statSync(filePath);
    } catch {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not Found');
      return;
    }

    if (stat.isDirectory()) {
      const idxPath = path.join(filePath, 'index.html');
      try {
        stat = fs.statSync(idxPath);
        relPath = path.posix.join(relPath, 'index.html');
      } catch {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Not Found');
        return;
      }
    }

    const finalPath = path.resolve(distDir, relPath);
    const ext = path.extname(finalPath).toLowerCase();
    const contentType = MIME_TYPES[ext] ?? 'application/octet-stream';
    const etag = makeEtag(stat);
    const cacheControl = cacheControlFor(relPath);

    const headers = {
      'Content-Type': contentType,
      'Cache-Control': cacheControl,
      'ETag': etag,
      'Vary': 'Accept-Encoding',
      'X-Content-Type-Options': 'nosniff'
    };

    const ifNoneMatch = req.headers['if-none-match'];
    if (ifNoneMatch && ifNoneMatch === etag) {
      res.writeHead(304, headers);
      res.end();
      return;
    }

    const encoding = COMPRESSIBLE_EXTS.has(ext) && stat.size > 256 && stat.size <= MAX_CACHE_FILE_BYTES
      ? pickEncoding(req.headers['accept-encoding'])
      : null;

    if (encoding) {
      const cacheKey = `${finalPath}|${etag}|${encoding}`;
      const cached = cacheGet(cacheKey);
      const body = cached ?? compressBuffer(fs.readFileSync(finalPath), encoding, cacheKey);
      headers['Content-Encoding'] = encoding;
      headers['Content-Length'] = body.length;
      res.writeHead(200, headers);
      if (method === 'HEAD') res.end();
      else res.end(body);
      return;
    }

    headers['Content-Length'] = stat.size;
    res.writeHead(200, headers);
    if (method === 'HEAD') {
      res.end();
      return;
    }
    fs.createReadStream(finalPath).pipe(res);
  });

  return server;
}

function parsePortArg(argv) {
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--port' && argv[i + 1]) {
      const p = Number(argv[i + 1]);
      if (Number.isFinite(p) && p > 0) return p;
    }
    if (argv[i].startsWith('--port=')) {
      const p = Number(argv[i].slice('--port='.length));
      if (Number.isFinite(p) && p > 0) return p;
    }
  }
  return DEFAULT_PORT;
}

const normFile = (p) => (process.platform === 'win32' ? path.resolve(p).toLowerCase() : path.resolve(p));
const isMain = process.argv[1] && normFile(process.argv[1]) === normFile(fileURLToPath(import.meta.url));
if (isMain) {
  if (!fs.existsSync(path.join(DEFAULT_DIST, 'index.html'))) {
    console.error('[server] dist/index.html bulunamadı. Önce "npm run build" çalıştırın.');
    process.exit(1);
  }
  const port = parsePortArg(process.argv.slice(2));
  const server = createGameServer({ distDir: DEFAULT_DIST, port, host: DEFAULT_HOST });
  server.listen(port, DEFAULT_HOST, () => {
    console.log('');
    console.log('  Laboratuvar Hayvanları Yetiştirme Birimi sunucusu çalışıyor');
    console.log('  ---------------------------------------------------------');
    console.log(`  Bu bilgisayar : http://localhost:${port}`);
    const ips = getLocalIPv4Addresses();
    if (ips.length) {
      for (const ip of ips) {
        console.log(`  Android / Ağ  : http://${ip}:${port}`);
      }
      console.log('');
      console.log('  Android telefondan aynı Wi-Fi ağına bağlanıp yukarıdaki');
      console.log('  "Android / Ağ" adresini Chrome tarayıcıda açın.');
    } else {
      console.log('  Android / Ağ  : Aktif Wi-Fi/Ethernet IPv4 adresi bulunamadı.');
    }
    console.log('  Durdurmak için: Ctrl+C');
    console.log('');
  });
}
