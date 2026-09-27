// LUMEN leaderboard server + static file host. Zero dependencies; data lives in a JSON file.
//   PORT      (default 8787)
//   DATA_DIR  (default server/data)
// Serves ./dist when it exists (after `npm run build`), so one process runs the whole game.

import http from 'node:http';
import { readFile, writeFile, rename, mkdir } from 'node:fs/promises';
import { createReadStream, existsSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  generateMaze, validatePath, scoreFor, minPlausibleTimeMs, isValidLevel, HINT_PENALTY_MS, GENERATOR_VERSION,
} from '../shared/maze.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.env.PORT) || 8787;
const DATA_DIR = process.env.DATA_DIR || path.join(ROOT, 'server', 'data');
const DB_FILE = path.join(DATA_DIR, 'db.json');
const DIST = path.join(ROOT, 'dist');
const MAX_BODY = 256 * 1024;
const MAX_PATH_CELLS = 20_000;

// db.levels[level][playerId] = { timeMs, hints, points, at, path }
// db.players[playerId] = { name, since }
let db = { version: GENERATOR_VERSION, levels: {}, players: {} };
let globalCache = null;

async function load() {
  try {
    const data = JSON.parse(await readFile(DB_FILE, 'utf8'));
    if (data.version === GENERATOR_VERSION) db = data;
    else console.warn(`db.json is for generator v${data.version}; starting fresh leaderboards for v${GENERATOR_VERSION}`);
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
  }
}

let saveTimer = null;
function scheduleSave() {
  globalCache = null;
  clearTimeout(saveTimer);
  saveTimer = setTimeout(async () => {
    await mkdir(DATA_DIR, { recursive: true });
    const tmp = `${DB_FILE}.tmp`;
    await writeFile(tmp, JSON.stringify(db));
    await rename(tmp, DB_FILE);
  }, 400);
}

const mazeCache = new Map();
function mazeFor(level) {
  let m = mazeCache.get(level);
  if (!m) {
    m = generateMaze(level);
    mazeCache.set(level, m);
    if (mazeCache.size > 64) mazeCache.delete(mazeCache.keys().next().value);
  }
  return m;
}

const cleanName = (name) =>
  String(name ?? '').toUpperCase().replace(/[^A-Z0-9 _-]/g, '').replace(/\s+/g, ' ').trim().slice(0, 16) || 'ANON';
const validPlayerId = (id) => typeof id === 'string' && /^[A-Za-z0-9-]{8,64}$/.test(id);
const nameOf = (pid) => db.players[pid]?.name ?? 'ANON';

function levelBoard(level, playerId, limit = 10) {
  const entries = Object.entries(db.levels[level] ?? {})
    .map(([pid, e]) => ({ pid, ...e }))
    .sort((a, b) => a.timeMs - b.timeMs || a.at - b.at);
  const row = (e, i) => ({ rank: i + 1, name: nameOf(e.pid), timeMs: e.timeMs, hints: e.hints, points: e.points, you: e.pid === playerId });
  const yi = entries.findIndex((e) => e.pid === playerId);
  return {
    level,
    total: entries.length,
    top: entries.slice(0, limit).map(row),
    you: yi >= 0 ? row(entries[yi], yi) : null,
  };
}

function globalBoard(playerId, limit = 10) {
  if (!globalCache) {
    const totals = new Map();
    for (const runs of Object.values(db.levels)) {
      for (const [pid, e] of Object.entries(runs)) {
        const t = totals.get(pid) ?? { pid, points: 0, levels: 0, best: 0 };
        t.points += e.points;
        t.levels += 1;
        totals.set(pid, t);
      }
    }
    for (const [level, runs] of Object.entries(db.levels)) {
      for (const pid of Object.keys(runs)) {
        const t = totals.get(pid);
        t.best = Math.max(t.best, Number(level));
      }
    }
    globalCache = [...totals.values()].sort((a, b) => b.points - a.points || b.levels - a.levels);
  }
  const row = (t, i) => ({ rank: i + 1, name: nameOf(t.pid), points: t.points, levels: t.levels, best: t.best, you: t.pid === playerId });
  const yi = globalCache.findIndex((t) => t.pid === playerId);
  return { total: globalCache.length, top: globalCache.slice(0, limit).map(row), you: yi >= 0 ? row(globalCache[yi], yi) : null };
}

function submit(level, body) {
  const { playerId, name, timeMs, hints, path: cells } = body ?? {};
  if (!validPlayerId(playerId)) return [400, { error: 'invalid playerId' }];
  if (!Number.isFinite(timeMs) || !Number.isInteger(hints) || hints < 0 || hints > 999) return [400, { error: 'invalid run' }];
  if (!Array.isArray(cells) || cells.length > MAX_PATH_CELLS) return [400, { error: 'invalid path' }];

  const maze = mazeFor(level);
  const problem = validatePath(maze, cells);
  if (problem) return [422, { error: problem }];
  const moveMs = timeMs - hints * HINT_PENALTY_MS;
  if (moveMs < minPlausibleTimeMs(maze)) return [422, { error: 'implausibly fast' }];

  const now = Date.now();
  db.players[playerId] = { name: cleanName(name), since: db.players[playerId]?.since ?? now };
  const runs = (db.levels[level] ??= {});
  const previous = runs[playerId];
  const points = scoreFor(maze, timeMs);
  const personalBest = !previous || timeMs < previous.timeMs;
  if (personalBest) runs[playerId] = { timeMs: Math.round(timeMs), hints, points, at: now, path: cells };
  scheduleSave();

  const board = levelBoard(level, playerId);
  return [200, { accepted: true, personalBest, points, previousMs: previous?.timeMs ?? null, board }];
}

function record(level) {
  const entries = Object.entries(db.levels[level] ?? {}).sort(([, a], [, b]) => a.timeMs - b.timeMs || a.at - b.at);
  if (!entries.length) return null;
  const [pid, e] = entries[0];
  return { name: nameOf(pid), timeMs: e.timeMs, path: e.path };
}

// --- tiny rate limiter for score submissions ---
const buckets = new Map();
function allow(ip) {
  const now = Date.now();
  const b = buckets.get(ip) ?? { tokens: 20, at: now };
  b.tokens = Math.min(20, b.tokens + ((now - b.at) / 60_000) * 20);
  b.at = now;
  buckets.set(ip, b);
  if (b.tokens < 1) return false;
  b.tokens -= 1;
  return true;
}

function send(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'access-control-allow-origin': '*',
  });
  res.end(body);
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > MAX_BODY) { reject(Object.assign(new Error('too large'), { status: 413 })); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => {
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')); }
      catch { reject(Object.assign(new Error('bad json'), { status: 400 })); }
    });
    req.on('error', reject);
  });
}

async function api(req, res, url) {
  if (req.method === 'OPTIONS') {
    res.writeHead(204, {
      'access-control-allow-origin': '*',
      'access-control-allow-methods': 'GET, POST, OPTIONS',
      'access-control-allow-headers': 'content-type',
    });
    return res.end();
  }
  const player = url.searchParams.get('player') ?? '';
  const parts = url.pathname.split('/').filter(Boolean); // ['api', ...]

  if (parts[1] === 'health') return send(res, 200, { ok: true, version: GENERATOR_VERSION });
  if (parts[1] === 'leaderboard' && req.method === 'GET') return send(res, 200, globalBoard(player));

  if (parts[1] === 'level' && parts[2]) {
    const level = Number(parts[2]);
    if (!isValidLevel(level)) return send(res, 400, { error: 'invalid level' });
    if (!parts[3] && req.method === 'GET') return send(res, 200, levelBoard(level, player));
    if (parts[3] === 'record' && req.method === 'GET') return send(res, 200, { record: record(level) });
    if (parts[3] === 'score' && req.method === 'POST') {
      const ip = req.socket.remoteAddress ?? '?';
      if (!allow(ip)) return send(res, 429, { error: 'slow down' });
      const [status, data] = submit(level, await readJson(req));
      return send(res, status, data);
    }
  }
  send(res, 404, { error: 'not found' });
}

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon',
  '.webmanifest': 'application/manifest+json', '.woff2': 'font/woff2', '.glb': 'model/gltf-binary',
};

function serveStatic(req, res, url) {
  if (!existsSync(DIST)) {
    res.writeHead(404, { 'content-type': 'text/plain' });
    return res.end('No build found. Run `npm run build`, or use `npm run dev` for development.');
  }
  let file = path.normalize(path.join(DIST, decodeURIComponent(url.pathname)));
  if (!file.startsWith(DIST)) { res.writeHead(403); return res.end(); }
  if (!existsSync(file) || statSync(file).isDirectory()) file = path.join(DIST, 'index.html');
  const ext = path.extname(file);
  res.writeHead(200, {
    'content-type': TYPES[ext] ?? 'application/octet-stream',
    'cache-control': file.includes(`${path.sep}assets${path.sep}`) ? 'public, max-age=31536000, immutable' : 'no-cache',
  });
  createReadStream(file).pipe(res);
}

await load();
http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  try {
    if (url.pathname.startsWith('/api/')) await api(req, res, url);
    else serveStatic(req, res, url);
  } catch (err) {
    console.error(err);
    if (!res.headersSent) send(res, err.status ?? 500, { error: err.status ? err.message : 'server error' });
  }
}).listen(PORT, () => console.log(`LUMEN server on http://localhost:${PORT}`));
