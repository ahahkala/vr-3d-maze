// Sanity checks for the shared maze + physics code: `npm test`
import assert from 'node:assert/strict';
import { generateMaze, validatePath, scoreFor, parTimeMs, levelParams, formatTime } from '../shared/maze.js';
import { isFree, moveToward, startPosition, cellCenter, cellOf } from '../shared/physics.js';

const R = 0.22;
let checked = 0;

function signature(m) {
  let h = 2166136261;
  for (const b of m.open) h = Math.imul(h ^ b, 16777619);
  return `${m.size}:${m.entrance.cell}:${m.entrance.dir}:${m.goal}:${h >>> 0}`;
}

function carryAlongRoute(maze) {
  const pos = startPosition(maze);
  assert.ok(isFree(maze, pos, R), 'start position must be free');
  const route = maze.route(maze.entrance.cell);
  const visited = [];
  for (const cell of route) {
    const target = cellCenter(maze, cell);
    for (let i = 0; i < 20 && Math.hypot(pos[0] - target[0], pos[1] - target[1], pos[2] - target[2]) > 1e-3; i++) {
      moveToward(maze, pos, target, R);
    }
    const c = cellOf(maze, pos);
    assert.equal(c, cell, `light should reach cell ${cell} on level ${maze.level}`);
    if (visited[visited.length - 1] !== c) visited.push(c);
  }
  return visited;
}

for (const level of [1, 2, 3, 4, 7, 12, 19, 25, 60, 250, 1000, 123456789, 2 ** 40]) {
  const a = generateMaze(level);
  const b = generateMaze(level);
  assert.equal(signature(a), signature(b), `level ${level} must be deterministic`);
  assert.equal(a.size, levelParams(level).size);

  // Every cell reachable; perfect mazes have exactly cellCount - 1 passages.
  const { dist } = a.bfs(a.entrance.cell);
  assert.ok(dist.every((d) => d >= 0), `level ${level}: all cells reachable`);
  let passages = 0;
  for (let i = 0; i < a.cellCount; i++) for (let d = 0; d < 6; d += 2) if (a.isOpen(i, d) && a.neighbor(i, d) >= 0) passages++;
  if (levelParams(level).braid === 0) assert.equal(passages, a.cellCount - 1, `level ${level}: perfect maze`);

  // Goal is inside the cube, not on the shell.
  const g = a.coords(a.goal);
  if (a.size >= 3) assert.ok(g.every((v) => v >= 1 && v <= a.size - 2), `level ${level}: goal inside`);

  // The light can be carried along the solution, and that recorded path validates.
  const cells = carryAlongRoute(a);
  assert.equal(validatePath(a, cells), null, `level ${level}: carried path is valid`);
  assert.notEqual(validatePath(a, [a.entrance.cell, a.goal]), null, `level ${level}: teleport rejected`);

  // Flying straight from the start to the goal must be stopped by walls.
  const pos = startPosition(a);
  moveToward(a, pos, cellCenter(a, a.goal), R);
  assert.notEqual(cellOf(a, pos), a.goal, `level ${level}: walls block the direct line`);

  assert.ok(scoreFor(a, parTimeMs(a)) > 0);
  checked++;
}

// Levels differ from each other.
assert.notEqual(signature(generateMaze(5)), signature(generateMaze(6)));
assert.equal(formatTime(83_456), '1:23.4');

console.log(`selftest ok — ${checked} levels checked`);
for (const level of [1, 5, 10, 20, 50]) {
  const m = generateMaze(level);
  console.log(`  level ${level}: ${m.size}³ cube, shortest route ${m.shortest} cells, par ${formatTime(parTimeMs(m))}`);
}
