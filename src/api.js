// Leaderboard client. Talks to the LUMEN server; when it is unreachable (e.g. a static host)
// it falls back to boards built from this device's own runs, flagged with `offline: true`.

const BASE = (import.meta.env.VITE_API_BASE ?? '').replace(/\/$/, '');
// Static builds (e.g. GitHub Pages) without an API: skip the network and use local boards.
const OFFLINE_BUILD = !!import.meta.env.VITE_OFFLINE && !import.meta.env.VITE_API_BASE;

async function request(path, options = {}) {
  if (OFFLINE_BUILD) throw new Error('offline build');
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 5000);
  try {
    const res = await fetch(`${BASE}/api${path}`, {
      ...options,
      signal: ctrl.signal,
      headers: { 'content-type': 'application/json', ...(options.headers ?? {}) },
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw Object.assign(new Error(data.error ?? res.statusText), { status: res.status, data });
    return data;
  } finally {
    clearTimeout(timer);
  }
}

// A 4xx/422 is a real answer from the server; network failures, a missing API (404 from a
// static host) and server errors switch to offline.
const isNetworkError = (err) => !err.status || err.status === 404 || err.status >= 500;

export class Api {
  constructor(profile) {
    this.profile = profile;
    this.online = null;
  }

  async #try(fn, fallback) {
    try {
      const out = await fn();
      this.online = true;
      return out;
    } catch (err) {
      if (!isNetworkError(err)) throw err;
      this.online = false;
      return { ...fallback(), offline: true };
    }
  }

  levelBoard(level) {
    return this.#try(
      () => request(`/level/${level}?player=${encodeURIComponent(this.profile.id)}`),
      () => this.#localLevel(level),
    );
  }

  globalBoard() {
    return this.#try(
      () => request(`/leaderboard?player=${encodeURIComponent(this.profile.id)}`),
      () => this.#localGlobal(),
    );
  }

  async record(level) {
    try {
      return (await request(`/level/${level}/record`)).record;
    } catch {
      return null;
    }
  }

  submit(level, run) {
    return this.#try(
      () => request(`/level/${level}/score`, {
        method: 'POST',
        body: JSON.stringify({ playerId: this.profile.id, name: this.profile.name, ...run }),
      }),
      () => ({ accepted: true, personalBest: null, points: run.points, board: this.#localLevel(level) }),
    );
  }

  #localLevel(level) {
    const best = this.profile.best(level);
    const row = best && { rank: 1, name: this.profile.name, timeMs: best.timeMs, hints: best.hints ?? 0, points: best.points, you: true };
    return { level, total: best ? 1 : 0, top: row ? [row] : [], you: row };
  }

  #localGlobal() {
    const entries = Object.entries(this.profile.bests);
    const points = entries.reduce((s, [, b]) => s + (b.points ?? 0), 0);
    const row = entries.length && { rank: 1, name: this.profile.name, points, levels: entries.length, best: this.profile.highestCleared, you: true };
    return { total: row ? 1 : 0, top: row ? [row] : [], you: row || null };
  }
}
