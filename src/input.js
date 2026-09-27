import * as THREE from 'three';
import { XRControllerModelFactory } from 'three/addons/webxr/XRControllerModelFactory.js';
import { XRHandModelFactory } from 'three/addons/webxr/XRHandModelFactory.js';

// xr-standard gamepad mapping (Quest Touch Plus): buttons 0 trigger, 1 grip, 3 stick press,
// 4 A/X, 5 B/Y; axes 2/3 thumbstick.
const BTN = { stick: 3, primary: 4, secondary: 5 };

const v = new THREE.Vector3();
const v2 = new THREE.Vector3();

/** One tracked hand/controller: poses, button edges, pointer ray visuals and haptics. */
export class XRSlot {
  constructor(renderer, index, scene, factories) {
    this.index = index;
    this.id = `xr${index}`;
    this.controller = renderer.xr.getController(index); // target-ray space
    this.grip = renderer.xr.getControllerGrip(index);
    this.hand = renderer.xr.getHand(index);
    scene.add(this.controller, this.grip, this.hand);
    this.grip.add(factories.controller.createControllerModel(this.grip));
    this.hand.add(factories.hand.createHandModel(this.hand, 'mesh'));

    this.source = null;
    this.connected = false;
    this.pressed = new Set();   // edge-triggered this frame
    this.released = new Set();
    this.held = new Set();
    this.stick = new THREE.Vector2();
    this.prevButtons = [];

    const on = (type, fn) => this.controller.addEventListener(type, fn);
    on('connected', (e) => { this.source = e.data; this.connected = true; });
    on('disconnected', () => { this.source = null; this.connected = false; this.held.clear(); });
    on('selectstart', () => { this.pressed.add('trigger'); this.held.add('trigger'); });
    on('selectend', () => { this.released.add('trigger'); this.held.delete('trigger'); });
    on('squeezestart', () => { this.pressed.add('grip'); this.held.add('grip'); });
    on('squeezeend', () => { this.released.add('grip'); this.held.delete('grip'); });

    // Pointer ray + hit dot.
    const rayGeo = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, 0, -1)]);
    rayGeo.setAttribute('color', new THREE.Float32BufferAttribute([0.5, 0.9, 1, 0.5, 0.9, 1], 3));
    this.ray = new THREE.Line(rayGeo, new THREE.LineBasicMaterial({
      vertexColors: true, transparent: true, opacity: 0.6, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false,
    }));
    this.ray.visible = false;
    this.controller.add(this.ray);
    this.dot = new THREE.Mesh(new THREE.SphereGeometry(0.006, 12, 8), new THREE.MeshBasicMaterial({ color: '#bff6ff', toneMapped: false }));
    this.dot.visible = false;
    scene.add(this.dot);

    // The grab point: a small ring just in front of the controller.
    this.tip = new THREE.Group();
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.011, 0.0015, 6, 32), new THREE.MeshBasicMaterial({
      color: '#bff6ff', transparent: true, opacity: 0.8, toneMapped: false,
    }));
    this.tipRing = ring;
    this.tip.add(ring, new THREE.Mesh(new THREE.SphereGeometry(0.003, 8, 6), ring.material));
    this.tip.visible = false;
    scene.add(this.tip);
  }

  get isHand() { return !!this.source?.hand; }
  get handedness() { return this.source?.handedness ?? 'none'; }

  /** World position of the grab point. */
  tipWorld(out = new THREE.Vector3()) {
    if (this.isHand) {
      const a = this.hand.joints['index-finger-tip'];
      const b = this.hand.joints['thumb-tip'];
      if (a && b) return out.copy(a.getWorldPosition(v)).add(b.getWorldPosition(v2)).multiplyScalar(0.5);
    }
    return this.controller.localToWorld(out.set(0, -0.01, -0.035));
  }

  /** World pose used to hold the cube. */
  holdMatrix() {
    return this.isHand ? this.controller.matrixWorld : this.grip.matrixWorld;
  }

  rayWorld(origin, direction) {
    this.controller.getWorldPosition(origin);
    direction.set(0, 0, -1).applyQuaternion(this.controller.getWorldQuaternion(new THREE.Quaternion()));
  }

  poll() {
    const gp = this.source?.gamepad;
    if (!gp) { this.stick.set(0, 0); return; }
    this.stick.set(gp.axes[2] ?? 0, gp.axes[3] ?? 0);
    for (const [name, i] of Object.entries(BTN)) {
      const now = !!gp.buttons[i]?.pressed;
      const before = !!this.prevButtons[i];
      if (now && !before) this.pressed.add(name);
      if (!now && before) this.released.add(name);
      this.prevButtons[i] = now;
    }
  }

  endFrame() {
    this.pressed.clear();
    this.released.clear();
  }

  pulse(intensity, ms) {
    const act = this.source?.gamepad?.hapticActuators?.[0];
    try {
      if (act?.pulse) act.pulse(intensity, ms);
      else act?.playEffect?.('dual-rumble', { duration: ms, strongMagnitude: intensity, weakMagnitude: intensity });
    } catch { /* haptics are best-effort */ }
  }

  updateTipVisual(show, near) {
    this.tip.visible = show && this.connected;
    if (!this.tip.visible) return;
    this.tipWorld(this.tip.position);
    this.controller.getWorldQuaternion(this.tip.quaternion);
    this.tipRing.scale.setScalar(near ? 1.6 : 1);
    this.tipRing.material.color.set(near ? '#ffd28a' : '#bff6ff');
  }
}

export class XRInput {
  constructor(renderer, scene) {
    const factories = { controller: new XRControllerModelFactory(), hand: new XRHandModelFactory() };
    this.slots = [0, 1].map((i) => new XRSlot(renderer, i, scene, factories));
  }

  poll() { for (const s of this.slots) s.poll(); }
  endFrame() { for (const s of this.slots) s.endFrame(); }
}

/** Keyboard + mouse for playing in a normal browser window. */
export class DesktopInput {
  constructor(dom) {
    this.keys = new Set();
    this.pressed = new Set();
    this.pointer = new THREE.Vector2();
    this.pointerInside = false;
    this.clicked = false;
    let down = null;

    const typing = (e) => e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement;
    window.addEventListener('keydown', (e) => {
      if (typing(e)) return;
      if (!this.keys.has(e.code)) this.pressed.add(e.code);
      this.keys.add(e.code);
      if (e.code === 'Space') e.preventDefault();
    });
    window.addEventListener('keyup', (e) => this.keys.delete(e.code));
    window.addEventListener('blur', () => this.keys.clear());

    dom.addEventListener('pointermove', (e) => {
      const r = dom.getBoundingClientRect();
      this.pointer.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
      this.pointerInside = true;
    });
    dom.addEventListener('pointerleave', () => { this.pointerInside = false; });
    dom.addEventListener('pointerdown', (e) => { down = [e.clientX, e.clientY]; });
    dom.addEventListener('pointerup', (e) => {
      if (down && Math.hypot(e.clientX - down[0], e.clientY - down[1]) < 6) this.clicked = true;
      down = null;
    });
  }

  axis(neg, pos) {
    return (this.keys.has(pos[0]) || this.keys.has(pos[1]) ? 1 : 0) - (this.keys.has(neg[0]) || this.keys.has(neg[1]) ? 1 : 0);
  }

  get moveForward() { return this.axis(['KeyS', 'ArrowDown'], ['KeyW', 'ArrowUp']); }
  get moveRight() { return this.axis(['KeyA', 'ArrowLeft'], ['KeyD', 'ArrowRight']); }
  get moveUp() { return this.axis(['ShiftLeft', 'KeyQ'], ['Space', 'KeyE']); }

  endFrame() {
    this.pressed.clear();
    this.clicked = false;
  }
}
