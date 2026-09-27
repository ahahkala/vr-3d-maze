// Collision for the carried light, in maze-local "cell units": the cube spans [0, size]^3 and
// cell (x, y, z) has its centre at (x + .5, y + .5, z + .5). Positions are plain [x, y, z] arrays
// so this module runs anywhere (browser, server, tests).
//
// Walls are the faces between cells. A sphere of radius r is free when, inside its cell, it only
// pokes past (0.5 - r) towards open faces, and towards at most one face at a time (so it cannot
// clip wall edges when turning corners). Outside the cube it may only touch the cube through the
// entrance opening.

export function cellOf(maze, p) {
  const x = Math.floor(p[0]), y = Math.floor(p[1]), z = Math.floor(p[2]);
  return maze.inBounds(x, y, z) ? maze.index(x, y, z) : -1;
}

export function cellCenter(maze, cell, out = [0, 0, 0]) {
  const [x, y, z] = maze.coords(cell);
  out[0] = x + 0.5; out[1] = y + 0.5; out[2] = z + 0.5;
  return out;
}

/** A resting spot just outside the entrance, where the light waits before a run. */
export function startPosition(maze, distance = 1.1) {
  const p = cellCenter(maze, maze.entrance.cell);
  const d = maze.entrance.dir;
  p[d >> 1] += ((d & 1) === 0 ? 1 : -1) * distance;
  return p;
}

export function isFree(maze, p, r) {
  const n = maze.size;
  const cx = Math.floor(p[0]), cy = Math.floor(p[1]), cz = Math.floor(p[2]);
  const c = [cx, cy, cz];

  if (maze.inBounds(cx, cy, cz)) {
    const cell = maze.index(cx, cy, cz);
    let outside = 0;
    for (let a = 0; a < 3; a++) {
      const o = p[a] - c[a] - 0.5;
      if (Math.abs(o) > 0.5 - r) {
        const d = a * 2 + (o > 0 ? 0 : 1);
        if (!maze.isOpen(cell, d)) return false;
        outside++;
      }
    }
    return outside <= 1;
  }

  // Outside the cube: free unless the sphere touches the cube's box.
  let d2 = 0;
  for (let a = 0; a < 3; a++) {
    const v = p[a] < 0 ? -p[a] : p[a] > n ? p[a] - n : 0;
    d2 += v * v;
  }
  if (d2 >= r * r) return true;

  // ...or it is lined up with the entrance opening and in front of it.
  const { cell, dir } = maze.entrance;
  const ec = maze.coords(cell);
  const axis = dir >> 1;
  const beyond = (dir & 1) === 0 ? p[axis] >= n : p[axis] <= 0;
  if (!beyond) return false;
  for (let a = 0; a < 3; a++) {
    if (a === axis) continue;
    if (Math.abs(p[a] - ec[a] - 0.5) > 0.5 - r) return false;
  }
  return true;
}

const tmp = [0, 0, 0];

/**
 * Moves `pos` (mutated in place) towards `target`, sliding along walls.
 * Returns true when a wall blocked part of the motion.
 */
export function moveToward(maze, pos, target, r, maxSteps = 400) {
  const dx = target[0] - pos[0], dy = target[1] - pos[1], dz = target[2] - pos[2];
  const len = Math.hypot(dx, dy, dz);
  if (len < 1e-7) return false;
  const stepLen = r * 0.4;
  const steps = Math.min(maxSteps, Math.ceil(len / stepLen));
  const scale = Math.min(len, steps * stepLen) / len / steps;
  const s = [dx * scale, dy * scale, dz * scale];
  let blocked = false;
  for (let i = 0; i < steps; i++) {
    tmp[0] = pos[0] + s[0]; tmp[1] = pos[1] + s[1]; tmp[2] = pos[2] + s[2];
    if (isFree(maze, tmp, r)) {
      pos[0] = tmp[0]; pos[1] = tmp[1]; pos[2] = tmp[2];
      continue;
    }
    blocked = true;
    let moved = false;
    for (let a = 0; a < 3; a++) {
      if (s[a] === 0) continue;
      tmp[0] = pos[0]; tmp[1] = pos[1]; tmp[2] = pos[2];
      tmp[a] += s[a];
      if (isFree(maze, tmp, r)) { pos[a] = tmp[a]; moved = true; }
    }
    if (!moved) break;
  }
  return blocked;
}
