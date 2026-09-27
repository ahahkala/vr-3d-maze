// Deterministic, dependency-free maze generation shared by the client and the server.
// Level n always produces the same maze (for a given GENERATOR_VERSION), for any positive integer n.
// Bump GENERATOR_VERSION only together with a leaderboard reset: it changes every level.

export const GENERATOR_VERSION = 2;
export const HINT_PENALTY_MS = 10_000;
export const MAX_SIZE = 12;

// Direction d: axis = d >> 1, positive when (d & 1) === 0. Opposite direction is d ^ 1.
export const DIRS = [
  [1, 0, 0], [-1, 0, 0],
  [0, 1, 0], [0, -1, 0],
  [0, 0, 1], [0, 0, -1],
];

export function isValidLevel(level) {
  return Number.isSafeInteger(level) && level >= 1;
}

export function seedForLevel(level, attempt = 0) {
  // FNV-1a over a versioned string, then a murmur3 finalizer: works for arbitrarily large levels.
  const s = `lumen-maze/v${GENERATOR_VERSION}/${level}/${attempt}`;
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  h ^= h >>> 16; h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13; h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return h >>> 0;
}

export function createRng(seed) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    next,
    int: (n) => Math.floor(next() * n),
    pick: (arr) => arr[Math.floor(next() * arr.length)],
  };
}

export const LEVELS_PER_SIZE = 5;

/**
 * Difficulty curve. The cube grows one cell every LEVELS_PER_SIZE levels (3³ at levels 1–5,
 * 4³ at 6–10, … 12³ from level 46). Within a size, later levels branch more; from 5³ on, some
 * dead ends are braided into loops so there can be faster routes than the first one found.
 */
export function levelParams(level) {
  const tier = Math.floor((level - 1) / LEVELS_PER_SIZE);
  const size = Math.min(3 + tier, MAX_SIZE);
  const step = (level - 1) % LEVELS_PER_SIZE; // 0..4 within the current size
  // Growing-tree bias: 1 = pure depth-first (long rivers), lower = more branching and dead ends.
  const newestBias = size >= MAX_SIZE ? 0.82 : 1 - step * 0.04;
  // Probability that a dead end is knocked through into a loop, creating alternative routes.
  const braid = tier < 2 ? 0 : Math.min(0.08, 0.002 * (level - 10));
  return { size, newestBias, braid };
}

export class Maze {
  constructor(level, size) {
    this.level = level;
    this.size = size;
    this.cellCount = size * size * size;
    this.open = new Uint8Array(this.cellCount); // bit d set => passage towards direction d
    this.entrance = null; // { cell, dir } — dir points out of the cube
    this.goal = -1;
    this.shortest = 0; // cells between entrance cell and goal along the shortest route
  }

  index(x, y, z) { return x + this.size * (y + this.size * z); }

  coords(i) {
    const n = this.size;
    return [i % n, Math.floor(i / n) % n, Math.floor(i / (n * n))];
  }

  inBounds(x, y, z) {
    const n = this.size;
    return x >= 0 && y >= 0 && z >= 0 && x < n && y < n && z < n;
  }

  neighbor(i, d) {
    const [x, y, z] = this.coords(i);
    const [dx, dy, dz] = DIRS[d];
    return this.inBounds(x + dx, y + dy, z + dz) ? this.index(x + dx, y + dy, z + dz) : -1;
  }

  isOpen(i, d) { return (this.open[i] & (1 << d)) !== 0; }

  carve(i, d) {
    const n = this.neighbor(i, d);
    this.open[i] |= 1 << d;
    if (n >= 0) this.open[n] |= 1 << (d ^ 1);
  }

  directionBetween(a, b) {
    for (let d = 0; d < 6; d++) if (this.neighbor(a, d) === b) return d;
    return -1;
  }

  /** Breadth-first distances (in cells) and parents from a start cell, following open passages. */
  bfs(start) {
    const dist = new Int32Array(this.cellCount).fill(-1);
    const prev = new Int32Array(this.cellCount).fill(-1);
    const queue = new Int32Array(this.cellCount);
    let head = 0, tail = 0;
    queue[tail++] = start;
    dist[start] = 0;
    while (head < tail) {
      const c = queue[head++];
      for (let d = 0; d < 6; d++) {
        if (!this.isOpen(c, d)) continue;
        const n = this.neighbor(c, d);
        if (n < 0 || dist[n] >= 0) continue;
        dist[n] = dist[c] + 1;
        prev[n] = c;
        queue[tail++] = n;
      }
    }
    return { dist, prev };
  }

  /** Shortest route as a list of cell indices, from `from` to `to` inclusive. */
  route(from, to = this.goal) {
    const { prev } = this.bfs(from);
    const path = [to];
    while (path[path.length - 1] !== from) {
      const p = prev[path[path.length - 1]];
      if (p < 0) return [];
      path.push(p);
    }
    return path.reverse();
  }
}

function shuffleInPlace(arr, rng) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = rng.int(i + 1);
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
}

/** Candidates generated per level; the one whose route length is closest to the target wins. */
const ATTEMPTS = 6;

/** Desired shortest-route length: grows with the cube and a little within each size tier. */
export function targetRouteLength(level) {
  const { size } = levelParams(level);
  const step = (level - 1) % LEVELS_PER_SIZE;
  return Math.round(1.4 * size * size * (1 + step * 0.08));
}

export function generateMaze(level) {
  if (!isValidLevel(level)) throw new RangeError('level must be a positive safe integer');
  const target = targetRouteLength(level);
  let best = null;
  for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
    const m = generateCandidate(level, seedForLevel(level, attempt));
    if (!best || Math.abs(m.shortest - target) < Math.abs(best.shortest - target)) best = m;
  }
  return best;
}

function generateCandidate(level, seed) {
  const { size, newestBias, braid } = levelParams(level);
  const rng = createRng(seed);
  const maze = new Maze(level, size);

  // Entrance: a random cell on a random face of the cube.
  const face = rng.int(6);
  const axis = face >> 1;
  const ec = [0, 0, 0];
  const others = [0, 1, 2].filter((k) => k !== axis);
  ec[axis] = (face & 1) === 0 ? size - 1 : 0;
  ec[others[0]] = rng.int(size);
  ec[others[1]] = rng.int(size);
  const entranceCell = maze.index(ec[0], ec[1], ec[2]);
  maze.entrance = { cell: entranceCell, dir: face };
  maze.open[entranceCell] |= 1 << face;

  // Growing tree carve starting at the entrance: a perfect maze (exactly one route between cells).
  const visited = new Uint8Array(maze.cellCount);
  const active = [entranceCell];
  visited[entranceCell] = 1;
  const order = [0, 1, 2, 3, 4, 5];
  while (active.length) {
    const k = rng.next() < newestBias ? active.length - 1 : rng.int(active.length);
    const cell = active[k];
    shuffleInPlace(order, rng);
    let carved = false;
    for (const d of order) {
      const n = maze.neighbor(cell, d);
      if (n >= 0 && !visited[n]) {
        maze.carve(cell, d);
        visited[n] = 1;
        active.push(n);
        carved = true;
        break;
      }
    }
    if (!carved) active.splice(k, 1);
  }

  // Braiding: turn some dead ends into loops.
  if (braid > 0) {
    for (let i = 0; i < maze.cellCount; i++) {
      if (i === entranceCell) continue;
      let degree = 0;
      for (let d = 0; d < 6; d++) if (maze.isOpen(i, d)) degree++;
      if (degree !== 1 || rng.next() >= braid) continue;
      const options = [];
      for (let d = 0; d < 6; d++) if (!maze.isOpen(i, d) && maze.neighbor(i, d) >= 0) options.push(d);
      if (options.length) maze.carve(i, rng.pick(options));
    }
  }

  // Goal: deep inside the cube (not on the outer shell) and far from the entrance.
  const { dist } = maze.bfs(entranceCell);
  const lo = size >= 3 ? 1 : 0;
  const hi = size >= 3 ? size - 2 : size - 1;
  const candidates = [];
  let maxDist = 0;
  for (let z = lo; z <= hi; z++) {
    for (let y = lo; y <= hi; y++) {
      for (let x = lo; x <= hi; x++) {
        const i = maze.index(x, y, z);
        candidates.push(i);
        maxDist = Math.max(maxDist, dist[i]);
      }
    }
  }
  const threshold = Math.floor(maxDist * 0.8);
  const pool = candidates.filter((i) => dist[i] >= threshold);
  maze.goal = pool[rng.int(pool.length)];
  maze.shortest = dist[maze.goal];
  return maze;
}

/** Checks a recorded list of visited cells. Returns null when valid, otherwise a reason string. */
export function validatePath(maze, cells) {
  if (!Array.isArray(cells) || cells.length < 1) return 'empty path';
  if (cells[0] !== maze.entrance.cell) return 'path must start at the entrance';
  let prev = cells[0];
  for (let i = 1; i < cells.length; i++) {
    const c = cells[i];
    if (!Number.isInteger(c) || c < 0 || c >= maze.cellCount) return 'invalid cell in path';
    if (c === prev) continue;
    const d = maze.directionBetween(prev, c);
    if (d < 0 || !maze.isOpen(prev, d)) return `path passes through a wall at step ${i}`;
    prev = c;
  }
  if (prev !== maze.goal) return 'path must end at the goal';
  return null;
}

/** Par time in milliseconds: a relaxed pace along the shortest route. */
export function parTimeMs(maze) {
  return Math.round(4000 + maze.shortest * 1200);
}

/** Faster than this is not humanly possible (≈16 cells per second along the shortest route). */
export function minPlausibleTimeMs(maze) {
  return Math.round(maze.shortest * 60);
}

/** Points for a finished run. Bigger mazes are worth more; beating par multiplies up to ×3. */
export function scoreFor(maze, totalTimeMs) {
  const ratio = Math.min(3, Math.max(0.2, parTimeMs(maze) / Math.max(1, totalTimeMs)));
  return Math.round((maze.shortest + 5) * 10 * ratio);
}

export function formatTime(ms) {
  if (!Number.isFinite(ms) || ms < 0) return '--:--.-';
  const totalTenths = Math.floor(ms / 100);
  const tenths = totalTenths % 10;
  const s = Math.floor(totalTenths / 10) % 60;
  const m = Math.floor(totalTenths / 600);
  return `${m}:${String(s).padStart(2, '0')}.${tenths}`;
}
