import * as THREE from 'three';
import { generateMaze, parTimeMs, scoreFor, HINT_PENALTY_MS, isValidLevel } from '../shared/maze.js';
import { moveToward, cellOf, startPosition, cellCenter } from '../shared/physics.js';
import { MazeView } from './maze-view.js';
import { LightOrb, LIGHT_RADIUS } from './light-orb.js';
import { Trail, RouteLine } from './trail.js';
import { UIManager } from './ui.js';
import { createScreens } from './screens.js';
import { XRInput, DesktopInput } from './input.js';
import { Burst } from './effects.js';
import { randomName } from './profile.js';

const MENU = 'menu', PLAY = 'play', PAUSE = 'pause', RESULT = 'result';

// Stage layout (metres), relative to a standing viewer at the origin looking down -Z.
const CUBE_POS = new THREE.Vector3(0, 1.3, -0.8);
const PREVIEW_SIZE = 0.55; // cube edge length while browsing levels
const KEY_SPEED = 3.2;     // cells per second when steering with the keyboard

const _v = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _m = new THREE.Matrix4();
const UP = new THREE.Vector3(0, 1, 0);

export class Game {
  constructor({ renderer, scene, camera, controls, audio, profile, api, env }) {
    Object.assign(this, { renderer, scene, camera, controls, audio, profile, api, env });
    this.state = MENU;
    this.xrMode = null; // null | 'immersive-vr' | 'immersive-ar'
    this.selectedLevel = Math.max(1, profile.lastLevel);
    this.boardLevel = this.selectedLevel;
    this.boards = { global: null, level: null };
    this.run = null;
    this.result = null;
    this.xray = 1; // x-ray on by default: walls far from the light fade back
    this.holder = null; // XRSlot | 'keys' | null
    this.userScale = 1;
    this.previewFactor = 1;
    this.levelInfoCache = new Map();

    // Everything menu-related hangs off the stage so it can be re-centred on the player.
    this.stage = new THREE.Group();
    scene.add(this.stage);

    this.view = new MazeView();
    scene.add(this.view.root);
    this.light = new LightOrb();
    this.trail = new Trail();
    this.recordLine = new RouteLine('#ffc163', 0.75);
    this.view.content.add(this.light.group, this.trail.line, this.recordLine.line);

    this.burst = new Burst();
    scene.add(this.burst.points);

    this.tether = new THREE.Line(
      new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(new Float32Array(6), 3)),
      new THREE.LineBasicMaterial({ color: '#bff6ff', transparent: true, opacity: 0.7, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }),
    );
    this.tether.frustumCulled = false;
    this.tether.visible = false;
    scene.add(this.tether);

    this.ui = new UIManager(audio);
    this.screens = createScreens(this);
    for (const p of Object.values(this.screens)) this.ui.add(p);
    const s = this.screens;
    this.stage.add(s.title.mesh, s.menu.mesh, s.global.mesh, s.level.mesh);
    scene.add(s.hud.mesh, s.pause.mesh, s.result.mesh);
    s.title.mesh.position.set(0, 1.84, -0.98);
    s.menu.mesh.position.set(0, 0.87, -0.52);
    s.menu.mesh.rotation.x = -0.5;
    s.global.mesh.position.set(-0.84, 1.3, -0.56);
    s.global.mesh.rotation.y = 0.62;
    s.level.mesh.position.set(0.84, 1.3, -0.56);
    s.level.mesh.rotation.y = -0.62;

    this.xr = new XRInput(renderer, scene);
    this.desk = new DesktopInput(renderer.domElement);
    this.raycaster = new THREE.Raycaster();

    this.cubeTarget = null; // { pos, quat } animation target
    this.camDist = null;    // desktop camera distance being eased towards
    controls.addEventListener('start', () => { this.camDist = null; });
    this.cubeGrab = null;
    this.lastScrape = 0;
    this.lastHud = '';

    this.#buildLevel(this.selectedLevel);
    this.#placeCubeHome(false);
    this.#setState(MENU);
    this.refreshBoards();
    document.fonts?.ready.then(() => Object.values(this.screens).forEach((p) => p.invalidate()));
  }

  // ---------------------------------------------------------------- level + state

  levelInfo(level) {
    let info = this.levelInfoCache.get(level);
    if (!info) {
      const m = level === this.maze?.level ? this.maze : generateMaze(level);
      info = { size: m.size, shortest: m.shortest, par: parTimeMs(m) };
      this.levelInfoCache.set(level, info);
    }
    return info;
  }

  #buildLevel(level) {
    this.maze = generateMaze(level);
    this.view.build(this.maze);
    this.light.setPosition(startPosition(this.maze));
    this.trail.reset();
    this.recordLine.hide();
    this.holder = null;
  }

  #setState(state) {
    this.state = state;
    const s = this.screens;
    const menu = state === MENU;
    for (const p of [s.title, s.menu, s.global, s.level]) p.visible = menu;
    s.hud.visible = state === PLAY || state === PAUSE;
    s.pause.visible = state === PAUSE;
    s.result.visible = state === RESULT;
    this.audio.pause(state === PAUSE);
    for (const p of Object.values(s)) p.invalidate();
  }

  selectLevel(level) {
    level = Math.max(1, Math.floor(level));
    if (!isValidLevel(level)) return;
    this.selectedLevel = level;
    this.#buildLevel(level);
    this.screens.menu.invalidate();
    clearTimeout(this.boardTimer);
    this.boardTimer = setTimeout(() => this.refreshLevelBoard(level), 250);
  }

  rerollName() {
    this.profile.setName(randomName());
    const input = document.getElementById('name');
    if (input) input.value = this.profile.name;
    this.screens.menu.invalidate();
  }

  play(level) {
    if (level !== this.maze.level) this.#buildLevel(level);
    else {
      this.light.setPosition(startPosition(this.maze));
      this.trail.reset();
      this.recordLine.hide();
      this.view.reveal();
    }
    this.selectedLevel = level;
    this.profile.lastLevel = level;
    this.profile.save();
    this.holder = null;
    this.result = null;
    this.run = {
      level, started: false, startTime: 0, elapsedMs: 0, hints: 0, pausedAt: 0, pausedTotal: 0,
      cells: [], lastCell: -1, message: this.xrMode ? 'Pull the trigger on the light and carry it into the portal' : 'WASD + Space/Shift steer the light into the portal',
    };
    this.view.clearHint();
    this.#setState(PLAY);
    this.#orientCubeToViewer();
    this.camDist = this.view.baseSize * this.userScale * 1.9 + 0.5;
    this.audio.click();
  }

  pause() {
    if (this.state !== PLAY) return;
    this.run.pausedAt = performance.now();
    this.holder = null;
    this.#setState(PAUSE);
    this.#placeInFront(this.screens.pause.mesh, this.xrMode ? 0.55 : 1.1, -0.12);
  }

  resume() {
    if (this.state !== PAUSE) return;
    this.run.pausedTotal += performance.now() - this.run.pausedAt;
    this.#setState(PLAY);
  }

  toMenu() {
    this.run = null;
    this.holder = null;
    this.selectedLevel = this.maze.level;
    this.#setState(MENU);
    this.light.setPosition(startPosition(this.maze));
    this.trail.reset();
    this.recordLine.hide();
    this.#placeCubeHome(true);
    this.camDist = 2.3;
    this.refreshBoards();
  }

  async refreshBoards() {
    this.refreshLevelBoard(this.selectedLevel);
    try {
      this.boards.global = await this.api.globalBoard();
    } catch {
      this.boards.global = { top: [], total: 0, you: null };
    }
    this.screens.global.invalidate();
    this.screens.menu.invalidate();
  }

  async refreshLevelBoard(level) {
    this.boardLevel = level;
    this.screens.level.invalidate();
    try {
      const data = await this.api.levelBoard(level);
      if (level === this.boardLevel) this.boards.level = data;
    } catch { /* keep previous */ }
    this.screens.level.invalidate();
  }

  // ---------------------------------------------------------------- XR session hooks

  onSessionStart(mode) {
    this.xrMode = mode;
    this.env.setAR(mode === 'immersive-ar');
    this.controls.enabled = false;
    this.recenterIn = 8; // wait a few frames for a valid head pose
    this.lastHead = null;
    if (this.run) this.run.message = 'Pull the trigger on the light and carry it into the portal';
    for (const p of Object.values(this.screens)) p.invalidate();
  }

  /** Flip between passthrough (AR) and the virtual space (VR) inside the running session. */
  setViewMode(mode) {
    this.xrMode = mode;
    this.env.setAR(mode === 'immersive-ar');
    for (const p of Object.values(this.screens)) p.invalidate();
  }

  /** The headset's native "reset view" moved the world origin: re-anchor in front of the player. */
  onViewReset() {
    this.recenterIn = 2;
  }

  onSessionEnd() {
    this.xrMode = null;
    this.env.setAR(false);
    this.controls.enabled = true;
    this.stage.position.set(0, 0, 0);
    this.stage.rotation.set(0, 0, 0);
    this.holder = null;
    this.camera.position.set(0, 1.62, 1.45);
    this.#placeCubeHome(false);
    if (this.state === PLAY) this.pause();
    for (const p of Object.values(this.screens)) p.invalidate();
  }

  /** Re-anchors the stage (menu + cube home) in front of wherever the player is now. */
  recenter() {
    const head = this.camera.getWorldPosition(new THREE.Vector3());
    const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(this.camera.getWorldQuaternion(_q));
    fwd.y = 0;
    if (fwd.lengthSq() < 1e-4) fwd.set(0, 0, -1);
    fwd.normalize();
    this.stage.position.set(head.x, head.y - 1.55, head.z);
    this.stage.rotation.set(0, Math.atan2(-fwd.x, -fwd.z), 0);
    this.stage.updateMatrixWorld(true);
    // A room-sized cube brought "home" would swallow the player; shrink it back to normal.
    if (this.userScale > 1.5) this.userScale = 1;
    this.#placeCubeHome(true);
    if (this.state === PLAY) this.#orientCubeToViewer();
    if (this.state === PAUSE) this.#placeInFront(this.screens.pause.mesh, this.xrMode ? 0.55 : 1.1, -0.12);
    if (this.state === RESULT) this.#placeResult();
  }

  // ---------------------------------------------------------------- cube placement

  #placeCubeHome(animate) {
    this.stage.updateMatrixWorld(true);
    const pos = this.stage.localToWorld(CUBE_POS.clone());
    const quat = this.stage.getWorldQuaternion(new THREE.Quaternion());
    if (animate) this.cubeTarget = { pos, quat };
    else {
      this.view.root.position.copy(pos);
      this.view.root.quaternion.copy(quat);
      this.cubeTarget = null;
    }
  }

  /** Turn the cube so its entrance faces the player. */
  #orientCubeToViewer() {
    const root = this.view.root;
    const n = this.view.entranceNormal.clone(); // content axes == root axes
    // Keep any move already under way (e.g. recenter bringing the cube home).
    const pos = (this.cubeTarget?.pos ?? root.position).clone();
    const toCam = this.camera.getWorldPosition(new THREE.Vector3()).sub(pos);
    toCam.y = 0;
    if (toCam.lengthSq() < 1e-4) toCam.set(0, 0, 1);
    toCam.normalize();
    let quat;
    if (Math.abs(n.y) > 0.5) {
      // Entrance on top or bottom: tip that face towards the viewer.
      const target = n.clone().multiplyScalar(0.55).addScaledVector(toCam, 0.8).normalize();
      quat = new THREE.Quaternion().setFromUnitVectors(n, target);
    } else {
      const yaw = Math.atan2(toCam.x, toCam.z) - Math.atan2(n.x, n.z);
      quat = new THREE.Quaternion().setFromAxisAngle(UP, yaw);
      // A slight forward tilt shows a little of the top face for depth.
      const right = new THREE.Vector3().crossVectors(UP, toCam).normalize();
      quat.premultiply(new THREE.Quaternion().setFromAxisAngle(right, 0.18));
    }
    this.cubeTarget = { pos, quat };
  }

  #placeInFront(mesh, dist, dy, dx = 0) {
    const head = this.camera.getWorldPosition(new THREE.Vector3());
    const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(this.camera.getWorldQuaternion(_q));
    fwd.y = 0;
    fwd.normalize();
    const right = new THREE.Vector3().crossVectors(fwd, UP);
    mesh.position.copy(head).addScaledVector(fwd, dist).addScaledVector(right, dx);
    mesh.position.y += dy;
    mesh.rotation.set(0, Math.atan2(-fwd.x, -fwd.z), 0);
  }

  #placeResult() {
    // Beside the cube, on the side facing the player, so the routes stay visible.
    const root = this.cubeTarget?.pos ?? this.view.root.position;
    const head = this.camera.getWorldPosition(new THREE.Vector3());
    const toHead = head.clone().sub(root).setY(0).normalize();
    const right = new THREE.Vector3().crossVectors(UP, toHead);
    const half = this.#cubeHalfWorld();
    const mesh = this.screens.result.mesh;
    mesh.position.copy(root).addScaledVector(right, -(half + 0.36)).addScaledVector(toHead, 0.25);
    mesh.position.y = Math.max(root.y, head.y - 0.3);
    const look = head.clone().sub(mesh.position);
    mesh.rotation.set(0, Math.atan2(look.x, look.z), 0);
  }

  #cubeHalfWorld() {
    return (this.view.baseSize * this.view.root.scale.x) / 2;
  }

  #cellWorld() {
    return (this.view.baseSize / this.maze.size) * this.view.root.scale.x;
  }

  // ---------------------------------------------------------------- per-frame

  update(dt, t) {
    const now = performance.now();
    if (this.xrMode) this.#detectViewReset();
    if (this.recenterIn > 0 && --this.recenterIn === 0) this.recenter();

    this.xr.poll();
    const slots = this.xrMode ? this.xr.slots.filter((s) => s.connected) : [];

    this.#handleButtons(slots);
    this.#handlePointers(slots);
    this.#handleCubeManipulation(slots, dt);
    if (this.state === PLAY) this.#handleLight(slots, dt, now);
    this.#animateCube(dt, t);

    // Timer + HUD.
    const run = this.run;
    if (run && this.state === PLAY && run.started) {
      run.elapsedMs = now - run.startTime - run.pausedTotal + run.hints * HINT_PENALTY_MS;
    }
    if (run && this.screens.hud.visible) {
      const key = `${Math.floor(run.elapsedMs / 100)}|${run.hints}|${run.message}|${run.started}`;
      if (key !== this.lastHud) { this.lastHud = key; this.screens.hud.invalidate(); }
      const hud = this.screens.hud.mesh;
      const root = this.view.root.position;
      hud.position.copy(root);
      hud.position.y += this.#cubeHalfWorld() + 0.1;
      const look = this.camera.getWorldPosition(_v).sub(hud.position);
      hud.rotation.set(0, Math.atan2(look.x, look.z), 0);
    }

    // Shader + visuals.
    const cam = this.camera.getWorldPosition(new THREE.Vector3());
    this.view.root.updateMatrixWorld(true);
    this.view.setViewer(cam);
    const held = !!this.holder;
    const lightLocal = _v2.set(...this.light.pos);
    this.view.update(dt, t, {
      lightLocal,
      // Menu and results show the whole maze; in play the player controls the fade.
      xray: this.state === MENU ? 0.25 : this.state === RESULT ? 0.45 : this.xray,
      cut: this.state === PLAY && this.run?.started ? 1 : this.state === PLAY ? 0.5 : 0,
      fade: this.state === PAUSE ? 0 : 1,
      arMode: this.xrMode === 'immersive-ar',
    });
    this.light.group.visible = this.state !== PAUSE;
    this.light.update(dt, t, { held, speed: this.lightSpeed ?? 0, strain: this.strain ?? 0 });
    this.trail.line.visible = this.state !== PAUSE;
    this.burst.update(dt);
    this.env.update(t);

    const lightWorld = this.view.content.localToWorld(lightLocal.clone());
    this.audio.update(this.camera.matrixWorld, this.state === PAUSE ? null : lightWorld, (this.lightSpeed ?? 0) * this.#cellWorld(), held);

    if (this.state === MENU && !this.cubeGrab && !this.cubeTarget) {
      this.view.root.rotateOnWorldAxis(UP, dt * 0.12);
    }

    this.ui.update();
    this.xr.endFrame();
    this.desk.endFrame();
  }

  /**
   * Fallback for runtimes that re-base the world on "reset view" without firing the reference
   * space's reset event: a head jump no human neck can make in one frame means the origin moved.
   */
  #detectViewReset() {
    const pos = this.camera.position;
    const fwd = _v.set(0, 0, -1).applyQuaternion(this.camera.quaternion);
    const flat = Math.hypot(fwd.x, fwd.z);
    const yaw = flat > 0.3 ? Math.atan2(fwd.x, fwd.z) : null;
    const last = this.lastHead;
    if (last && !(this.recenterIn > 0)) {
      let turn = 0;
      if (yaw !== null && last.yaw !== null) {
        turn = Math.abs(yaw - last.yaw);
        if (turn > Math.PI) turn = 2 * Math.PI - turn;
      }
      if (pos.distanceTo(last.pos) > 0.35 || turn > 0.5) this.recenterIn = 2;
    }
    this.lastHead = { pos: pos.clone(), yaw };
  }

  #handleButtons(slots) {
    const k = this.desk.pressed;
    for (const s of slots) {
      if (s.pressed.has('secondary')) this.state === PAUSE ? this.resume() : this.pause();
      if (s.pressed.has('primary') && this.state === PLAY) this.hint();
      if (s.pressed.has('stick')) this.recenter();
      // Thumbstick: ↕ x-ray, ↔ spin the cube.
      const { x, y } = s.stick;
      if (Math.abs(y) > 0.25 && Math.abs(y) > Math.abs(x)) this.xray = THREE.MathUtils.clamp(this.xray - y * 0.02, 0, 1);
      if (Math.abs(x) > 0.25 && Math.abs(x) > Math.abs(y) && !this.cubeGrab) {
        this.view.root.rotateOnWorldAxis(UP, x * 0.03);
        this.cubeTarget = null;
      }
    }
    if (k.has('Escape')) this.state === PAUSE ? this.resume() : this.pause();
    if (k.has('KeyX')) this.xray = this.xray > 0.5 ? 0 : 1;
    if (k.has('KeyH') && this.state === PLAY) this.hint();
    if (k.has('KeyR')) {
      // Desktop: reset the orbit camera.
      this.camera.position.set(0, 1.62, 1.45);
      this.camDist = this.state === MENU ? 2.3 : this.view.baseSize * this.userScale * 1.9 + 0.5;
    }
    if (k.has('Enter')) {
      if (this.state === MENU) this.play(this.selectedLevel);
      else if (this.state === RESULT) this.play(this.result.level + 1);
    }
  }

  #handlePointers(slots) {
    const interactive = this.state !== PLAY;
    // XR rays.
    for (const s of slots) {
      let hit = null;
      if (interactive) {
        s.rayWorld(_v, _v2);
        hit = this.ui.point(s.id, _v, _v2);
      } else this.ui.clear(s.id);
      s.ray.visible = interactive;
      if (interactive) s.updateTipVisual(false);
      s.ray.scale.z = hit ? hit.distance : 0.35;
      s.ray.material.opacity = hit ? 0.8 : 0.25;
      s.dot.visible = !!hit;
      if (hit) s.dot.position.copy(hit.point);
      if (s.pressed.has('trigger') && interactive && this.ui.press(s.id)) {
        s.pressed.delete('trigger');
        s.pulse(0.25, 20);
      }
    }
    // Mouse.
    if (!this.xrMode && this.desk.pointerInside) {
      this.raycaster.setFromCamera(this.desk.pointer, this.camera);
      const hit = this.ui.point('mouse', this.raycaster.ray.origin, this.raycaster.ray.direction);
      this.renderer.domElement.style.cursor = hit?.button ? 'pointer' : '';
      if (this.desk.clicked) this.ui.press('mouse');
    } else this.ui.clear('mouse');
  }

  #handleCubeManipulation(slots, dt) {
    if (this.state === PAUSE) { this.cubeGrab = null; return; }
    const grabbing = slots.filter((s) => s.held.has('grip'));
    const key = grabbing.map((s) => s.id).join();
    const root = this.view.root;
    if (!grabbing.length) { this.cubeGrab = null; return; }
    this.cubeTarget = null;

    if (!this.cubeGrab || this.cubeGrab.key !== key) {
      // (Re)start a grab with the current set of hands.
      root.updateMatrixWorld(true);
      if (grabbing.length === 1) {
        this.cubeGrab = { key, offset: _m.copy(grabbing[0].holdMatrix()).invert().multiply(root.matrixWorld).clone() };
      } else {
        const a = new THREE.Vector3().setFromMatrixPosition(grabbing[0].holdMatrix());
        const b = new THREE.Vector3().setFromMatrixPosition(grabbing[1].holdMatrix());
        this.cubeGrab = {
          key,
          dist: a.distanceTo(b),
          vec: b.clone().sub(a).normalize(),
          mid: a.clone().add(b).multiplyScalar(0.5),
          pos: root.position.clone(),
          quat: root.quaternion.clone(),
          scale: this.userScale,
        };
      }
      grabbing.forEach((s) => s.pulse(0.2, 25));
    }

    const g = this.cubeGrab;
    if (grabbing.length === 1) {
      _m.copy(grabbing[0].holdMatrix()).multiply(g.offset);
      _m.decompose(root.position, root.quaternion, _v);
    } else {
      const a = new THREE.Vector3().setFromMatrixPosition(grabbing[0].holdMatrix());
      const b = new THREE.Vector3().setFromMatrixPosition(grabbing[1].holdMatrix());
      // Scaling only applies in play; in the menu two hands just turn the preview.
      const ratio = a.distanceTo(b) / Math.max(1e-3, g.dist);
      const scale = this.state === MENU ? g.scale : THREE.MathUtils.clamp(g.scale * ratio, 0.35, 8);
      const k2 = scale / g.scale;
      const rot = new THREE.Quaternion().setFromUnitVectors(g.vec, b.clone().sub(a).normalize());
      const mid = a.clone().add(b).multiplyScalar(0.5);
      root.quaternion.copy(rot).multiply(g.quat);
      root.position.copy(mid).add(g.pos.clone().sub(g.mid).applyQuaternion(rot).multiplyScalar(k2));
      this.userScale = scale;
    }
  }

  #animateCube(dt, t) {
    const root = this.view.root;
    // Preview size in the menu, player-chosen size in play.
    const preview = PREVIEW_SIZE / this.view.baseSize;
    const want = this.state === MENU ? preview : 1;
    this.previewFactor += (want - this.previewFactor) * Math.min(1, dt * 4);
    const scale = this.previewFactor * (this.state === MENU ? 1 : this.userScale);
    root.scale.setScalar(scale);

    if (this.cubeTarget) {
      const k = Math.min(1, dt * 5);
      root.position.lerp(this.cubeTarget.pos, k);
      root.quaternion.slerp(this.cubeTarget.quat, k);
      if (root.position.distanceTo(this.cubeTarget.pos) < 1e-3 && root.quaternion.angleTo(this.cubeTarget.quat) < 1e-3) {
        this.cubeTarget = null;
      }
    }
    // On desktop the orbit camera follows the cube and eases to a comfortable distance.
    if (!this.xrMode) {
      this.controls.target.lerp(root.position, Math.min(1, dt * 4));
      if (this.camDist) {
        const offset = this.camera.position.clone().sub(this.controls.target);
        const d = offset.length();
        const next = d + (this.camDist - d) * Math.min(1, dt * 3);
        this.camera.position.copy(this.controls.target).addScaledVector(offset.normalize(), next);
        if (Math.abs(next - this.camDist) < 0.01) this.camDist = null;
      }
      this.controls.update();
    }
  }

  // ---------------------------------------------------------------- carrying the light

  #handleLight(slots, dt, now) {
    const run = this.run;
    const content = this.view.content;
    const cellW = this.#cellWorld();
    const lightWorld = content.localToWorld(_v.set(...this.light.pos));
    const grabRadius = Math.max(0.05, cellW * 0.9);
    const breakDist = Math.max(0.07, cellW * 1.7);
    const before = [...this.light.pos];

    // Grab / release with the trigger.
    for (const s of slots) {
      const tip = s.tipWorld(new THREE.Vector3());
      const near = tip.distanceTo(lightWorld) < grabRadius;
      s.updateTipVisual(true, near && this.holder !== s);
      if (s.pressed.has('trigger') && !this.holder && near) {
        this.holder = s;
        s.pulse(0.4, 30);
        this.audio.grab();
        if (!run.started) run.message = 'Carry it through the portal — the clock starts inside';
      }
      if (s.released.has('trigger') && this.holder === s) {
        this.holder = null;
        this.audio.release();
      }
    }
    if (this.holder && this.holder !== 'keys' && !this.holder.connected) this.holder = null;

    let blocked = false;
    this.strain = 0;
    if (this.holder && this.holder !== 'keys') {
      const s = this.holder;
      const tip = s.tipWorld(new THREE.Vector3());
      const target = content.worldToLocal(tip.clone());
      blocked = moveToward(this.maze, this.light.pos, target.toArray(), LIGHT_RADIUS);
      const lw = content.localToWorld(new THREE.Vector3(...this.light.pos));
      const gap = tip.distanceTo(lw);
      this.strain = THREE.MathUtils.clamp((gap - breakDist * 0.3) / (breakDist * 0.7), 0, 1);
      const pos = this.tether.geometry.attributes.position;
      pos.setXYZ(0, tip.x, tip.y, tip.z);
      pos.setXYZ(1, lw.x, lw.y, lw.z);
      pos.needsUpdate = true;
      this.tether.material.color.setRGB(0.75 + this.strain * 0.25, 0.96 - this.strain * 0.5, 1 - this.strain * 0.55);
      this.tether.visible = gap > 0.004;
      if (gap > breakDist) {
        this.holder = null;
        this.audio.snap();
        s.pulse(0.9, 90);
        run.message = 'Slipped! Reach in and grab the light again';
      }
    } else {
      this.tether.visible = false;
    }

    if (this.demo) {
      blocked = this.#demoMove(dt);
    } else if (!this.xrMode) {
      // Keyboard steering (desktop).
      const f = this.desk.moveForward, r = this.desk.moveRight, u = this.desk.moveUp;
      if (f || r || u) {
        if (this.holder !== 'keys') {
          this.holder = 'keys';
          if (!run.started) run.message = 'Steer through the portal — the clock starts inside';
        }
        blocked = this.#keyboardMove(f, r, u, dt);
      }
    }

    if (blocked && now - this.lastScrape > 90) {
      this.lastScrape = now;
      this.audio.scrape();
      if (this.holder?.pulse) this.holder.pulse(0.25, 18);
    }

    this.light.sync();
    this.lightSpeed = Math.hypot(this.light.pos[0] - before[0], this.light.pos[1] - before[1], this.light.pos[2] - before[2]) / Math.max(dt, 1e-3);

    // Route tracking, timer start and goal.
    const cell = cellOf(this.maze, this.light.pos);
    if (cell !== run.lastCell) {
      if (cell >= 0) {
        if (!run.started) {
          run.started = true;
          run.startTime = performance.now();
          run.message = 'Find the golden core';
          this.audio.runStart();
        }
        if (run.cells[run.cells.length - 1] !== cell) {
          run.cells.push(cell);
          this.audio.cell();
        }
      }
      run.lastCell = cell;
    }
    if (this.holder) {
      const pace = run.started ? run.elapsedMs / parTimeMs(this.maze) : 0;
      this.trail.add(this.light.pos, pace, 0.04);
    }
    if (run.started) {
      const g = cellCenter(this.maze, this.maze.goal);
      if (Math.hypot(this.light.pos[0] - g[0], this.light.pos[1] - g[1], this.light.pos[2] - g[2]) < 0.4) this.#finish();
    }
  }

  /** Keyboard directions are snapped to the maze axes nearest the camera's view, with gentle centring. */
  #keyboardMove(f, r, u, dt) {
    const content = this.view.content;
    const inv = _m.copy(content.matrixWorld).invert();
    const camFwd = new THREE.Vector3(0, 0, -1).applyQuaternion(this.camera.quaternion).setY(0).normalize();
    const camRight = new THREE.Vector3().crossVectors(camFwd, UP);
    const snap = (worldDir) => {
      const d = worldDir.clone().transformDirection(inv);
      const a = [Math.abs(d.x), Math.abs(d.y), Math.abs(d.z)];
      const axis = a[0] > a[1] ? (a[0] > a[2] ? 0 : 2) : a[1] > a[2] ? 1 : 2;
      const out = [0, 0, 0];
      out[axis] = Math.sign(d.getComponent(axis));
      return out;
    };
    const move = [0, 0, 0];
    for (const [amount, dir] of [[f, camFwd], [r, camRight], [u, UP]]) {
      if (!amount) continue;
      const s = snap(dir);
      for (let i = 0; i < 3; i++) move[i] += s[i] * amount;
    }
    const len = Math.hypot(...move) || 1;
    const p = this.light.pos;
    const target = [...p];
    for (let i = 0; i < 3; i++) {
      target[i] += (move[i] / len) * KEY_SPEED * dt;
      // Drift towards the corridor centre on axes we are not moving along.
      if (move[i] === 0) {
        const c = Math.floor(p[i]) + 0.5;
        target[i] += (c - p[i]) * Math.min(1, dt * 5);
      }
    }
    return moveToward(this.maze, p, target, LIGHT_RADIUS);
  }

  /** ?demo=1 — the light finds its own way along the shortest route. */
  #demoMove(dt) {
    this.holder = 'keys';
    const p = this.light.pos;
    const cell = cellOf(this.maze, p);
    const route = this.maze.route(cell < 0 ? this.maze.entrance.cell : cell);
    const next = cell < 0 ? route[0] : route[1] ?? route[0];
    const c = cellCenter(this.maze, next);
    const d = [c[0] - p[0], c[1] - p[1], c[2] - p[2]];
    const len = Math.hypot(...d);
    if (len < 1e-4) return false;
    const step = Math.min(len, KEY_SPEED * dt);
    return moveToward(this.maze, p, d.map((v, i) => p[i] + (v / len) * step), LIGHT_RADIUS);
  }

  hint() {
    const run = this.run;
    if (!run || this.hintCooldown > performance.now()) return;
    this.hintCooldown = performance.now() + 2500;
    let from = cellOf(this.maze, this.light.pos);
    if (from < 0) from = this.maze.entrance.cell;
    const route = this.maze.route(from);
    const ahead = from === this.maze.entrance.cell && !run.started ? route : route.slice(1);
    this.view.showHint(ahead.slice(0, 7));
    this.view.wave(new THREE.Vector3(...this.light.pos));
    if (run.started) {
      run.hints += 1;
      run.message = `Sonar: follow the golden beads (+${HINT_PENALTY_MS / 1000} s)`;
    } else run.message = 'Sonar is free before the clock starts';
    this.audio.ping();
    for (const s of this.xr.slots) s.pulse(0.3, 40);
  }

  // ---------------------------------------------------------------- finishing

  #finish() {
    const run = this.run;
    const level = run.level;
    const timeMs = Math.round(run.elapsedMs);
    const points = scoreFor(this.maze, timeMs);
    const previousBest = this.profile.best(level);
    const localBest = this.profile.recordRun(level, { timeMs, points, hints: run.hints, path: run.cells.slice(0, 5000) });

    this.holder = null;
    this.tether.visible = false;
    this.result = {
      level, timeMs, points, hints: run.hints, personalBest: localBest,
      previousBestMs: previousBest?.timeMs ?? null, submitting: true, board: null,
    };
    this.#setState(RESULT);
    this.#placeResult();

    const goalWorld = this.view.content.localToWorld(new THREE.Vector3(...cellCenter(this.maze, this.maze.goal)));
    this.burst.fire(goalWorld, Math.max(0.3, this.#cellWorld() * 4));
    this.view.wave(new THREE.Vector3(...cellCenter(this.maze, this.maze.goal)));
    this.audio.win();
    for (const s of this.xr.slots) s.pulse(0.7, 160);

    this.api.submit(level, { timeMs, hints: run.hints, path: run.cells }).then(
      (res) => {
        Object.assign(this.result, { submitting: false, board: res.board, offline: !!res.offline });
        if (res.personalBest === false && this.result.personalBest) this.result.personalBest = false;
        this.screens.result.invalidate();
        return this.api.record(level);
      },
      (err) => {
        Object.assign(this.result, { submitting: false, error: err.message });
        this.screens.result.invalidate();
        return null;
      },
    ).then((record) => {
      if (this.state !== RESULT || this.result?.level !== level) return;
      if (record?.path?.length) {
        this.recordLine.show(this.maze, record.path, new THREE.Vector3(...startPosition(this.maze, 0.6)));
        this.result.showRecordRoute = true;
        this.screens.result.invalidate();
      }
    });
  }
}
