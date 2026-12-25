# LUMEN — a cube maze for WebXR

Carry a floating light through the portal of a glass cube and find your way to the golden core at its heart. Every level is a procedurally generated 3D maze. Level *n* is always the same maze, and there is no last level. The clock starts when the light enters the cube. Fastest times go on a per-level board, and total points go on the global **Top Pilots** board.

Runs on **Meta Quest 3** (VR and passthrough AR, with Touch Plus controllers or hand tracking) and in any desktop browser.

## Quick start

```bash
npm install
npm run dev        # leaderboard API on :8787 + Vite on https://localhost:5173
npm test           # determinism, solvability and collision checks for the shared maze code
```

### Playing on a Quest 3

1. Put the PC and the headset on the same network and run `npm run dev`. Vite prints a `Network:` URL, for example `https://192.168.1.20:5173`.
2. Open that URL in the **Meta Quest Browser**. It uses a self-signed certificate, so choose *Advanced → Proceed*. WebXR only works over HTTPS.
3. Press **Enter VR**, or **Enter AR · passthrough** to put the maze in your room. On devices that support AR, both buttons start the same passthrough-capable session, so you can switch between them in the headset without leaving it.

If you prefer a USB cable: `adb reverse tcp:5173 tcp:5173`, run `HTTP=1 npm run dev`, then open `http://localhost:5173` on the headset. `localhost` counts as a secure context.

On the desktop you can also use the [Immersive Web Emulator](https://chromewebstore.google.com/detail/immersive-web-emulator/cgffilbpcibhmcfbgggfhfolhkfbhmik) extension.

## Controls

| Quest | Action |
|---|---|
| **Trigger** near the light | Pick up and carry the light (release to let go) |
| **Grip** | Hold the cube to move and turn it |
| **Both grips** | Turn and scale the cube, from palm-sized up to room-sized (walk inside it in AR) |
| **Thumbstick ↕** | X-ray amount (on by default): walls far from the light fade back |
| **Thumbstick ↔** | Spin the cube |
| **Thumbstick click** or the headset’s own **reset view** (hold the Meta button) | Bring the cube and menus back in front of you |
| **A / X** | Sonar hint: shows the next steps as golden beads (+10 s once the clock runs) |
| **B / Y** | Pause. The maze hides while the clock is stopped. |
| Menu / pause buttons | **Switch to AR/VR** instantly (passthrough on/off inside the same session), **Exit VR**, and **Edit** name (exits to the page with the name field focused) |
| Pinch (hand tracking) | Grab the light and press buttons |

Desktop: drag to orbit, scroll to zoom, **WASD / arrows** + **Space/E** (up) and **Shift/Q** (down) steer the light. Moves snap to the maze axis nearest your view. **X** x-ray, **H** hint, **Esc** pause, **Enter** play or next level, **R** reset the camera.

Deep links: `?level=42` selects a level, `&play=1` starts it, and `&demo=1` lets the light solve it by itself.

## How it plays

- **Buzz-wire tension.** The light collides with the walls and slides along them. Haptics and a scrape sound tell you when you hit one. If your hand pulls too far from the light, the tether snaps, the light stays where it is, and you reach into the cube to grab it again.
- **Seeing inside.** The walls are frosted glass lit by the light you carry. A soft tunnel always opens between your eyes and the light, the goal glows through every wall like a beacon, and x-ray fades distant walls. You can also turn the cube in your hands, or scale it up and put your head inside.
- **Your path** is drawn as a thin line whose colour shows your pace: cyan when fast, magenta at par, red when slow. After a finish, the record holder's route appears as a dashed gold line.
- **Scoring.** Time runs from entering the cube to reaching the core, plus 10 s per hint. Points = (shortest route + 5) × 10 × clamp(par ÷ time, 0.2, 3). Bigger mazes are worth more, and beating par multiplies your points up to ×3. The global board adds up each pilot's best run on every level.
- **Difficulty curve.** The cube grows by one cell every 5 levels: 3³ for levels 1–5, 4³ for 6–10, and so on up to 12³ from level 46. Within each size the maze gets more branchy. From 5³ on, a few dead ends are braided into loops, so there can be a faster route than the first one you find. Each level generates 6 seeded candidates and keeps the one whose route length is closest to a target for that level.

## Architecture

```
shared/maze.js      Deterministic generator (seeded PRNG, growing-tree carve, braiding, goal
                    placement), route solver, path validation, scoring. Used by client + server.
shared/physics.js   Sphere-vs-maze collision in cell units with wall sliding, and the entrance tunnel.
server/server.js    Zero-dependency Node server: JSON-file leaderboards + serves dist/.
src/game.js         State machine (menu → play ⇄ pause → result), carrying, cube manipulation, timing.
src/maze-view.js    Instanced wall panels with a custom shader (light falloff, see-through tunnel,
                    x-ray, sonar wave, build-in sweep), portal, goal beacon, hint beads.
src/input.js        Quest controllers / hands (events, gamepad, haptics) and keyboard + mouse.
src/ui.js           Canvas-textured 3D panels with ray/mouse hit-testing.
src/screens.js      Menu, leaderboards, HUD, pause and result panels.
src/audio.js        Fully procedural Web Audio: drone, spatial hum that follows the light, one-shots.
src/environment.js  Baked nebula backdrop, dust, floor halo, lights (hidden in AR).
```

**Replayable levels.** `seedForLevel(n)` hashes a versioned string, so any positive integer gives a stable seed. Changing the generator means bumping `GENERATOR_VERSION`, and that intentionally starts fresh leaderboards.

**Leaderboard integrity.** A client submits its time together with the list of cells it visited. The server regenerates the maze and rejects paths that go through walls, don't run from the entrance to the goal, or are faster than physically plausible. It also rate-limits submissions per IP. This is enough to stop casual cheating. It is not a guarantee against a determined client that fakes plausible times.

**Offline.** If the API can't be reached, for example on a static host, the game keeps working and shows boards built from this device's own runs.

## Deploying

### Cloudflare (static, no server)

`npm run deploy` runs the tests, builds with leaderboards kept on each player's device, and publishes to <https://lumen.ahahkala.com>. Settings are in `wrangler.jsonc`.

### GitHub Pages (static, no server)

`.github/workflows/pages.yml` runs the tests, builds, and publishes to GitHub Pages on every push to `main`. It is published at `https://<user>.github.io/<repo>/`. Pages serves HTTPS, so the Quest can enter VR/AR there directly.

- One-time setup: go to repository **Settings → Pages → Build and deployment → Source** and choose **GitHub Actions**.
- Pages has no server, so this build keeps leaderboards on each player's device (`VITE_OFFLINE=1`).
- For shared leaderboards, host the Node server below somewhere with HTTPS. Then set a repository variable `VITE_API_BASE` (**Settings → Secrets and variables → Actions → Variables**) to its URL and re-run the workflow.

### Full server (shared leaderboards)

```bash
npm run build
PORT=8787 DATA_DIR=/var/lib/lumen npm start
```

Put the server behind an HTTPS reverse proxy (Caddy, nginx, a PaaS), because the headset needs HTTPS for WebXR. To host the client separately, for example as static files on a CDN, build it with `VITE_API_BASE=https://your-api.example npm run build`. The API allows cross-origin requests.
