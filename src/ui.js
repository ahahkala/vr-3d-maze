import * as THREE from 'three';

// Canvas-textured 3D panels with ray/mouse interaction. Each panel redraws itself only when
// invalidated (data changed or hover changed), via a `draw(painter)` callback that both paints
// and registers buttons, so button callbacks always see current state.

export const FONT = "'Space Grotesk', system-ui, sans-serif";
export const INK = {
  text: '#e8f4ff',
  muted: '#8ea3c4',
  faint: 'rgba(142,163,196,0.5)',
  accent: '#7ee8ff',
  violet: '#a88bff',
  gold: '#ffd28a',
  bad: '#ff8a8a',
  line: 'rgba(126,232,255,0.22)',
};

class Painter {
  constructor(panel) {
    this.panel = panel;
    this.ctx = panel.ctx;
    this.W = panel.canvas.width;
    this.H = panel.canvas.height;
  }

  roundRect(x, y, w, h, r) {
    const c = this.ctx;
    c.beginPath();
    c.roundRect(x, y, w, h, r);
  }

  background({ radius = 36, alpha = 0.8 } = {}) {
    const c = this.ctx;
    const pad = 4;
    this.roundRect(pad, pad, this.W - pad * 2, this.H - pad * 2, radius);
    const g = c.createLinearGradient(0, 0, 0, this.H);
    g.addColorStop(0, `rgba(16,22,46,${alpha})`);
    g.addColorStop(1, `rgba(8,10,24,${alpha})`);
    c.fillStyle = g;
    c.fill();
    c.lineWidth = 3;
    const b = c.createLinearGradient(0, 0, this.W, this.H);
    b.addColorStop(0, 'rgba(126,232,255,0.55)');
    b.addColorStop(1, 'rgba(168,139,255,0.35)');
    c.strokeStyle = b;
    c.stroke();
  }

  text(str, x, y, { size = 32, weight = 500, color = INK.text, align = 'left', baseline = 'alphabetic', spacing = 0, maxWidth } = {}) {
    const c = this.ctx;
    c.font = `${weight} ${size}px ${FONT}`;
    c.fillStyle = color;
    c.textAlign = align;
    c.textBaseline = baseline;
    if ('letterSpacing' in c) c.letterSpacing = `${spacing}px`;
    c.fillText(String(str), x, y, maxWidth);
    if ('letterSpacing' in c) c.letterSpacing = '0px';
  }

  line(x1, y1, x2, y2, color = INK.line, width = 2) {
    const c = this.ctx;
    c.beginPath();
    c.moveTo(x1, y1);
    c.lineTo(x2, y2);
    c.strokeStyle = color;
    c.lineWidth = width;
    c.stroke();
  }

  button(id, x, y, w, h, label, { onClick, primary = false, disabled = false, size = 34, radius = 18 } = {}) {
    const c = this.ctx;
    const hot = !disabled && this.panel.hovered.has(id);
    this.roundRect(x, y, w, h, radius);
    if (primary) {
      const g = c.createLinearGradient(x, y, x + w, y + h);
      g.addColorStop(0, hot ? '#b4f4ff' : '#7ee8ff');
      g.addColorStop(1, hot ? '#cdbcff' : '#a88bff');
      c.fillStyle = g;
    } else {
      c.fillStyle = hot ? 'rgba(126,232,255,0.22)' : 'rgba(126,232,255,0.07)';
    }
    c.globalAlpha = disabled ? 0.35 : 1;
    c.fill();
    if (!primary) {
      c.lineWidth = 2;
      c.strokeStyle = hot ? INK.accent : INK.line;
      c.stroke();
    }
    this.text(label, x + w / 2, y + h / 2 + 1, {
      size, weight: primary ? 700 : 500, color: primary ? '#05060d' : INK.text, align: 'center', baseline: 'middle', spacing: 1,
    });
    c.globalAlpha = 1;
    if (!disabled && onClick) this.panel.buttons.push({ id, x, y, w, h, onClick });
  }
}

export class Panel {
  constructor({ width, height, resolution = 1024, draw }) {
    this.width = width;
    this.height = height;
    this.canvas = document.createElement('canvas');
    this.canvas.width = resolution;
    this.canvas.height = Math.round((resolution * height) / width);
    this.ctx = this.canvas.getContext('2d');
    this.texture = new THREE.CanvasTexture(this.canvas);
    this.texture.colorSpace = THREE.SRGBColorSpace;
    this.texture.anisotropy = 4;
    this.mesh = new THREE.Mesh(
      new THREE.PlaneGeometry(width, height),
      new THREE.MeshBasicMaterial({ map: this.texture, transparent: true, depthWrite: false, toneMapped: false }),
    );
    this.mesh.renderOrder = 10;
    this.mesh.userData.panel = this;
    this.draw = draw;
    this.buttons = [];
    this.hovered = new Set();
    this.dirty = true;
  }

  get visible() { return this.mesh.visible; }
  set visible(v) { this.mesh.visible = v; }

  invalidate() { this.dirty = true; }

  render() {
    if (!this.dirty || !this.mesh.visible) return;
    this.dirty = false;
    this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    this.buttons = [];
    this.draw(new Painter(this));
    this.texture.needsUpdate = true;
  }

  buttonAt(uv) {
    const x = uv.x * this.canvas.width;
    const y = (1 - uv.y) * this.canvas.height;
    return this.buttons.find((b) => x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h) ?? null;
  }
}

export class UIManager {
  constructor(audio) {
    this.audio = audio;
    this.panels = [];
    this.raycaster = new THREE.Raycaster();
    this.hits = new Map(); // pointer id -> { panel, button, point, distance } | null
  }

  add(panel) {
    this.panels.push(panel);
    return panel;
  }

  isVisible(panel) {
    let o = panel.mesh;
    while (o) {
      if (!o.visible) return false;
      o = o.parent;
    }
    return true;
  }

  /** Casts a pointer ray; returns the hit (or null). */
  point(id, origin, direction) {
    this.raycaster.set(origin, direction);
    const meshes = this.panels.filter((p) => this.isVisible(p)).map((p) => p.mesh);
    const hit = this.raycaster.intersectObjects(meshes, false)[0];
    let result = null;
    if (hit) {
      const panel = hit.object.userData.panel;
      result = { panel, button: panel.buttonAt(hit.uv), point: hit.point, distance: hit.distance };
    }
    const prev = this.hits.get(id);
    if (result?.button && result.button.id !== prev?.button?.id) this.audio?.hover();
    this.hits.set(id, result);
    return result;
  }

  clear(id) { this.hits.set(id, null); }

  /** Returns true when the press landed on a panel (and so should not reach the game). */
  press(id) {
    const hit = this.hits.get(id);
    if (!hit) return false;
    if (hit.button) {
      this.audio?.click();
      hit.button.onClick();
    }
    return true;
  }

  update() {
    const hovered = new Map(this.panels.map((p) => [p, new Set()]));
    for (const hit of this.hits.values()) if (hit?.button) hovered.get(hit.panel)?.add(hit.button.id);
    for (const p of this.panels) {
      const now = hovered.get(p);
      if (now.size !== p.hovered.size || [...now].some((id) => !p.hovered.has(id))) {
        p.hovered = now;
        p.invalidate();
      }
      p.render();
    }
  }
}
