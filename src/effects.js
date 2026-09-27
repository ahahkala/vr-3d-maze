import * as THREE from 'three';
import { glowTexture } from './textures.js';

/** A one-shot burst of sparks in world space (goal reached). */
export class Burst {
  constructor(count = 400) {
    this.count = count;
    this.vel = new Float32Array(count * 3);
    this.age = Infinity;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(count * 3), 3));
    const colors = new Float32Array(count * 3);
    const palette = ['#ffc163', '#ffe3a8', '#7ee8ff', '#a88bff'].map((c) => new THREE.Color(c));
    for (let i = 0; i < count; i++) {
      const c = palette[i % palette.length];
      colors.set([c.r, c.g, c.b], i * 3);
    }
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    this.points = new THREE.Points(geo, new THREE.PointsMaterial({
      size: 0.018, map: glowTexture(), vertexColors: true, transparent: true, depthWrite: false,
      blending: THREE.AdditiveBlending, toneMapped: false, sizeAttenuation: true,
    }));
    this.points.frustumCulled = false;
    this.points.visible = false;
    this.points.renderOrder = 5;
  }

  fire(center, scale = 1) {
    const pos = this.points.geometry.attributes.position;
    for (let i = 0; i < this.count; i++) {
      const v = new THREE.Vector3().randomDirection().multiplyScalar((0.2 + Math.random() * 0.8) * scale);
      this.vel.set([v.x, v.y, v.z], i * 3);
      pos.setXYZ(i, center.x, center.y, center.z);
    }
    pos.needsUpdate = true;
    this.points.material.size = 0.02 * Math.max(0.6, scale);
    this.age = 0;
    this.points.visible = true;
  }

  update(dt) {
    if (this.age === Infinity) return;
    this.age += dt;
    const pos = this.points.geometry.attributes.position;
    const drag = Math.exp(-dt * 1.8);
    for (let i = 0; i < this.count; i++) {
      const k = i * 3;
      this.vel[k] *= drag; this.vel[k + 1] = this.vel[k + 1] * drag - dt * 0.05; this.vel[k + 2] *= drag;
      pos.setXYZ(i, pos.getX(i) + this.vel[k] * dt, pos.getY(i) + this.vel[k + 1] * dt, pos.getZ(i) + this.vel[k + 2] * dt);
    }
    pos.needsUpdate = true;
    this.points.material.opacity = Math.max(0, 1 - this.age / 2.2);
    if (this.age > 2.2) {
      this.age = Infinity;
      this.points.visible = false;
    }
  }
}
