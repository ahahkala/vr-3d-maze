import * as THREE from 'three';
import { cellCenter } from '../shared/physics.js';

const tmpColor = new THREE.Color();

/** A thin glowing polyline in maze-local units. Colour encodes pace: cyan early, magenta at par, red beyond. */
export class Trail {
  constructor(maxPoints = 30000) {
    this.max = maxPoints;
    this.count = 0;
    this.positions = new Float32Array(maxPoints * 3);
    this.colors = new Float32Array(maxPoints * 3);
    const geo = new THREE.BufferGeometry();
    this.posAttr = new THREE.BufferAttribute(this.positions, 3).setUsage(THREE.DynamicDrawUsage);
    this.colAttr = new THREE.BufferAttribute(this.colors, 3).setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('position', this.posAttr);
    geo.setAttribute('color', this.colAttr);
    geo.setDrawRange(0, 0);
    this.line = new THREE.Line(geo, new THREE.LineBasicMaterial({
      vertexColors: true, transparent: true, opacity: 0.95, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false,
    }));
    this.line.frustumCulled = false;
    this.line.renderOrder = 4;
    this.last = new THREE.Vector3(Infinity, 0, 0);
  }

  reset() {
    this.count = 0;
    this.last.set(Infinity, 0, 0);
    this.line.geometry.setDrawRange(0, 0);
  }

  /** pace: 0 at start, 1 at par time. */
  add(p, pace, minStep = 0.05) {
    if (this.count >= this.max) return;
    const x = p[0], y = p[1], z = p[2];
    if (this.last.x !== Infinity && Math.hypot(x - this.last.x, y - this.last.y, z - this.last.z) < minStep) return;
    this.last.set(x, y, z);
    const i = this.count++;
    this.positions.set([x, y, z], i * 3);
    const hue = pace <= 1 ? 0.52 + pace * 0.34 : Math.min(1.0, 0.86 + (pace - 1) * 0.14);
    tmpColor.setHSL(hue % 1, 0.9, 0.62);
    this.colors.set([tmpColor.r, tmpColor.g, tmpColor.b], i * 3);
    // Ranges accumulate until the renderer uploads them (it clears them afterwards).
    for (const a of [this.posAttr, this.colAttr]) {
      a.addUpdateRange(i * 3, 3);
      a.needsUpdate = true;
    }
    this.line.geometry.setDrawRange(0, this.count);
  }
}

/** A static route through cell centres, e.g. the record holder's path. */
export class RouteLine {
  constructor(color, opacity = 0.7) {
    this.line = new THREE.Line(
      new THREE.BufferGeometry(),
      new THREE.LineDashedMaterial({
        color, dashSize: 0.18, gapSize: 0.12, transparent: true, opacity, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false,
      }),
    );
    this.line.frustumCulled = false;
    this.line.renderOrder = 4;
    this.line.visible = false;
  }

  show(maze, cells, entryPoint) {
    const pts = [];
    if (entryPoint) pts.push(entryPoint.clone());
    for (const c of cells) {
      const p = cellCenter(maze, c);
      pts.push(new THREE.Vector3(p[0], p[1], p[2]));
    }
    this.line.geometry.dispose();
    this.line.geometry = new THREE.BufferGeometry().setFromPoints(pts);
    this.line.computeLineDistances();
    this.line.visible = pts.length > 1;
  }

  hide() { this.line.visible = false; }
}
