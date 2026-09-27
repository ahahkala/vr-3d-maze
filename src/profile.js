// Local player profile: identity, name, progress and personal-best routes (for ghost lines).

import { GENERATOR_VERSION } from '../shared/maze.js';

const KEY = 'lumen.profile.v1';

const ADJ = ['NEON', 'VOID', 'LUNAR', 'ION', 'PRISM', 'ECHO', 'NOVA', 'ZERO', 'QUARK', 'HALO', 'DRIFT', 'ORBIT', 'PIXEL', 'SOLAR', 'FLUX', 'COSMO', 'AURA', 'EMBER'];
const NOUN = ['OTTER', 'FOX', 'MOTH', 'LYNX', 'RAVEN', 'KOI', 'WREN', 'ORCA', 'HARE', 'IBIS', 'MANTA', 'GECKO', 'OWL', 'YAK'];

export function randomName() {
  const pick = (a) => a[Math.floor(Math.random() * a.length)];
  return `${pick(ADJ)}-${pick(NOUN)}-${Math.floor(Math.random() * 90 + 10)}`;
}

export function cleanName(name) {
  return String(name ?? '').toUpperCase().replace(/[^A-Z0-9 _-]/g, '').replace(/\s+/g, ' ').trim().slice(0, 16);
}

function randomId() {
  if (crypto.randomUUID) return crypto.randomUUID();
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('');
}

function read() {
  try { return JSON.parse(localStorage.getItem(KEY)) ?? {}; } catch { return {}; }
}

export class Profile {
  constructor() {
    const d = read();
    this.id = d.id ?? randomId();
    this.name = cleanName(d.name) || randomName();
    // Progress belongs to one maze generator; a new generator means new mazes.
    if (d.generator !== GENERATOR_VERSION) { d.highestCleared = 0; d.lastLevel = 1; d.bests = {}; }
    this.highestCleared = d.highestCleared ?? 0;
    this.lastLevel = d.lastLevel ?? 1;
    this.bests = d.bests ?? {}; // level -> { timeMs, points, path }
    this.save();
  }

  save() {
    try {
      localStorage.setItem(KEY, JSON.stringify({
        generator: GENERATOR_VERSION, id: this.id, name: this.name, highestCleared: this.highestCleared, lastLevel: this.lastLevel, bests: this.bests,
      }));
    } catch { /* storage unavailable (private mode) — progress lasts for this session only */ }
  }

  setName(name) {
    this.name = cleanName(name) || this.name;
    this.save();
  }

  best(level) { return this.bests[level] ?? null; }

  /** Records a finished run; returns true when it is a new personal best. */
  recordRun(level, run) {
    this.highestCleared = Math.max(this.highestCleared, level);
    const prev = this.bests[level];
    const isBest = !prev || run.timeMs < prev.timeMs;
    if (isBest) this.bests[level] = { timeMs: run.timeMs, points: run.points, hints: run.hints, path: run.path };
    this.save();
    return isBest;
  }
}
