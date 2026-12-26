#!/usr/bin/env node
// File Sweep — local file triage server (zero dependencies)
// Run: node server.js  →  http://localhost:4321

const runAgent = require('./agent');
const http = require('http');
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const os = require('os');
const { execFile } = require('child_process');

const PORT = process.env.PORT || 4321;
const HOST = '127.0.0.1';
const CONFIG_PATH = path.join(__dirname, 'config.json');
const PUBLIC_DIR = path.join(__dirname, 'public');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.gif': 'image/gif', '.webp': 'image/webp', '.svg': 'image/svg+xml',
  '.avif': 'image/avif', '.bmp': 'image/bmp', '.ico': 'image/x-icon',
  '.heic': 'image/heic',
  '.mp4': 'video/mp4', '.webm': 'video/webm', '.mov': 'video/quicktime',
  '.m4v': 'video/mp4',
  '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.m4a': 'audio/mp4',
  '.ogg': 'audio/ogg', '.flac': 'audio/flac', '.aac': 'audio/aac',
  '.pdf': 'application/pdf',
};

const IMAGE_EXT = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.svg', '.avif', '.bmp', '.ico', '.heic']);
const VIDEO_EXT = new Set(['.mp4', '.webm', '.mov', '.m4v']);
const AUDIO_EXT = new Set(['.mp3', '.wav', '.m4a', '.ogg', '.flac', '.aac']);
const TEXT_EXT = new Set(['.txt', '.md', '.json', '.js', '.ts', '.jsx', '.tsx', '.css', '.html', '.xml',
  '.yml', '.yaml', '.csv', '.log', '.sh', '.py', '.rb', '.go', '.rs', '.java', '.c', '.cpp', '.h',
  '.ini', '.toml', '.env', '.sql']);

function previewKind(ext) {
  if (IMAGE_EXT.has(ext)) return 'image';
  if (VIDEO_EXT.has(ext)) return 'video';
  if (AUDIO_EXT.has(ext)) return 'audio';
  if (ext === '.pdf') return 'pdf';
  if (TEXT_EXT.has(ext)) return 'text';
  return 'none';
}

// ---------- config ----------
function loadConfig() {
  try {
    return JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'));
  } catch {
    return { destinations: [], lastDir: '' };
  }
}
function saveConfig(cfg) {
  fs.writeFileSync(CONFIG_PATH, JSON.stringify(cfg, null, 2));
}

// ---------- helpers ----------
function json(res, code, data) {
  const body = JSON.stringify(data);
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(body);
}

function expandHome(p) {
  if (p.startsWith('~')) return path.join(os.homedir(), p.slice(1));
  return p;
}

async function readBody(req) {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  const raw = Buffer.concat(chunks).toString('utf8');
  return raw ? JSON.parse(raw) : {};
}

function trashFile(filePath) {
  // Move to macOS Trash via Finder (recoverable), fallback to sidecar trash dir
  return new Promise((resolve, reject) => {
    if (process.platform === 'darwin') {
      execFile('osascript', [path.join(__dirname, 'trash.applescript'), filePath],
        (err, stdout) => err ? reject(new Error('Trash failed: ' + err.message))
          : resolve(stdout.replace(/\n$/, '')));
    } else {
      const trashDir = path.join(os.homedir(), '.file-sweep-trash');
      fs.mkdirSync(trashDir, { recursive: true });
      const dest = path.join(trashDir, Date.now() + '-' + path.basename(filePath));
      fs.rename(filePath, dest, (err) => err ? reject(err) : resolve(dest));
    }
  });
}

async function moveFile(src, destDir) {
  const base = path.basename(src);
  let dest = path.join(destDir, base);
  // avoid overwriting: append (1), (2), ...
  const ext = path.extname(base);
  const stem = base.slice(0, base.length - ext.length);
  let i = 1;
  while (fs.existsSync(dest)) {
    dest = path.join(destDir, `${stem} (${i})${ext}`);
    i++;
  }
  try {
    await fsp.rename(src, dest);
  } catch (err) {
    if (err.code === 'EXDEV') { // cross-volume
      await fsp.copyFile(src, dest);
      await fsp.unlink(src);
    } else throw err;
  }
  return dest;
}

// ---------- API ----------
const routes = {
  'GET /api/config': async (req, res) => {
    json(res, 200, loadConfig());
  },

  'POST /api/destinations': async (req, res) => {
    const { dir } = await readBody(req);
    const abs = path.resolve(expandHome(dir));
    if (!fs.existsSync(abs)) fs.mkdirSync(abs, { recursive: true });
    if (!fs.statSync(abs).isDirectory()) return json(res, 400, { error: 'Not a directory' });
    const cfg = loadConfig();
    if (!cfg.destinations.includes(abs)) cfg.destinations.push(abs);
    saveConfig(cfg);
    json(res, 200, cfg);
  },

  'POST /api/destinations/remove': async (req, res) => {
    const { dir } = await readBody(req);
    const cfg = loadConfig();
    cfg.destinations = cfg.destinations.filter(d => d !== dir);
    saveConfig(cfg);
    json(res, 200, cfg);
  },

  'GET /api/browse': async (req, res, url) => {
    const dir = path.resolve(expandHome(url.searchParams.get('dir') || os.homedir()));
    const entries = await fsp.readdir(dir, { withFileTypes: true });
    const folders = entries
      .filter(e => e.isDirectory() && !e.name.startsWith('.'))
      .map(e => e.name)
      .sort((a, b) => a.localeCompare(b));
    json(res, 200, { dir, parent: path.dirname(dir), folders });
  },

  'GET /api/files': async (req, res, url) => {
    const dir = path.resolve(expandHome(url.searchParams.get('dir') || ''));
    const stat = await fsp.stat(dir);
    if (!stat.isDirectory()) return json(res, 400, { error: 'Not a directory' });
    const entries = await fsp.readdir(dir, { withFileTypes: true });
    const files = [];
    for (const e of entries) {
      if (!e.isFile() || e.name.startsWith('.')) continue;
      const full = path.join(dir, e.name);
      let s;
      try { s = await fsp.stat(full); } catch { continue; }
      const ext = path.extname(e.name).toLowerCase();
      files.push({
        name: e.name,
        path: full,
        size: s.size,
        mtime: s.mtimeMs,
        btime: s.birthtimeMs,
        ext,
        preview: previewKind(ext),
      });
    }
    files.sort((a, b) => a.name.localeCompare(b.name));
    const cfg = loadConfig();
    cfg.lastDir = dir;
    saveConfig(cfg);
    json(res, 200, { dir, files });
  },

  'GET /api/preview': async (req, res, url) => {
    const filePath = url.searchParams.get('path');
    const stat = await fsp.stat(filePath);
    if (!stat.isFile()) return json(res, 400, { error: 'Not a file' });
    const ext = path.extname(filePath).toLowerCase();
    const kind = previewKind(ext);

    if (kind === 'text') {
      const fd = await fsp.open(filePath, 'r');
      const buf = Buffer.alloc(Math.min(stat.size, 20000));
      await fd.read(buf, 0, buf.length, 0);
      await fd.close();
      res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
      return res.end(buf.toString('utf8'));
    }

    const mime = MIME[ext] || 'application/octet-stream';
    const range = req.headers.range;
    if (range) { // needed for video seeking
      const m = /bytes=(\d*)-(\d*)/.exec(range);
      let start = m[1] ? parseInt(m[1]) : 0;
      let end = m[2] ? parseInt(m[2]) : stat.size - 1;
      end = Math.min(end, stat.size - 1);
      res.writeHead(206, {
        'Content-Type': mime,
        'Content-Range': `bytes ${start}-${end}/${stat.size}`,
        'Accept-Ranges': 'bytes',
        'Content-Length': end - start + 1,
      });
      fs.createReadStream(filePath, { start, end }).pipe(res);
    } else {
      res.writeHead(200, { 'Content-Type': mime, 'Content-Length': stat.size, 'Accept-Ranges': 'bytes' });
      fs.createReadStream(filePath).pipe(res);
    }
  },

  'POST /api/agent': async (req, res) => {
    const host = req.headers.host;
    if (![HOST, 'localhost'].some(h => host === h + ':' + PORT) ||
        req.headers.origin !== 'http://' + host || req.headers['content-type'] !== 'application/json') {
      return json(res, 403, { error: 'Use File Sweep on localhost.' });
    }
    const controller = new AbortController();
    res.on('close', () => controller.abort());
    const body = await readBody(req);
    json(res, 200, await runAgent(body, controller.signal));
  },

  'POST /api/action': async (req, res) => {
    const { action, filePath, newName, dest, identity, createFolder } = await readBody(req);
    const stat = await fsp.stat(filePath);
    if (!stat.isFile()) return json(res, 400, { error: 'Not a file' });

    if (action === 'delete') {
      const newPath = await trashFile(filePath);
      return json(res, 200, { ok: true, newPath, identity: stat.dev + ':' + stat.ino });
    }
    if (action === 'rename') {
      if (!newName || newName.includes('/') || newName.includes('\0')) {
        return json(res, 400, { error: 'Invalid name' });
      }
      const newPath = path.join(path.dirname(filePath), newName);
      if (fs.existsSync(newPath)) return json(res, 409, { error: 'A file with that name already exists' });
      await fsp.rename(filePath, newPath);
      return json(res, 200, { ok: true, newPath });
    }
    if (action === 'move') {
      const destAbs = path.resolve(expandHome(dest));
      if (createFolder === true) {
        if (req.headers.origin !== 'http://' + req.headers.host || req.headers['content-type'] !== 'application/json') {
          return json(res, 403, { error: 'Use File Sweep on localhost.' });
        }
        if (destAbs === path.dirname(filePath)) return json(res, 400, { error: 'File is already in this folder' });
        await fsp.mkdir(destAbs, { recursive: true });
      }
      if (!fs.existsSync(destAbs) || !fs.statSync(destAbs).isDirectory()) {
        return json(res, 400, { error: 'Destination is not a directory' });
      }
      const newPath = await moveFile(filePath, destAbs);
      return json(res, 200, { ok: true, newPath });
    }
    if (['undo-move', 'undo-rename', 'undo-delete'].includes(action)) {
      if (action === 'undo-delete' && identity !== stat.dev + ':' + stat.ino) {
        return json(res, 409, { error: 'The item in Trash has changed' });
      }
      // filePath = current location, dest = original full path
      if (fs.lstatSync(dest, { throwIfNoEntry: false })) return json(res, 409, { error: 'Original path is occupied' });
      try {
        await fsp.rename(filePath, dest);
      } catch (err) {
        if (err.code !== 'EXDEV') throw err;
        await fsp.copyFile(filePath, dest, fs.constants.COPYFILE_EXCL);
        await fsp.unlink(filePath);
      }
      return json(res, 200, { ok: true });
    }
    json(res, 400, { error: 'Unknown action' });
  },
};

// ---------- server ----------
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  const key = `${req.method} ${url.pathname}`;

  try {
    if (routes[key]) return await routes[key](req, res, url);

    // static
    let file = url.pathname === '/' ? '/index.html' : url.pathname;
    const abs = path.join(PUBLIC_DIR, path.normalize(file));
    if (!abs.startsWith(PUBLIC_DIR)) { res.writeHead(403); return res.end(); }
    if (fs.existsSync(abs) && fs.statSync(abs).isFile()) {
      res.writeHead(200, { 'Content-Type': MIME[path.extname(abs)] || 'application/octet-stream' });
      return fs.createReadStream(abs).pipe(res);
    }
    res.writeHead(404); res.end('Not found');
  } catch (err) {
    json(res, 500, { error: err.message });
  }
});

server.listen(PORT, HOST, () => {
  console.log(`\n  🔥 File Sweep running → http://localhost:${PORT}\n`);
});
