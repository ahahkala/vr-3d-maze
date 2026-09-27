import * as THREE from 'three';
import { COLORS } from './maze-view.js';
import { haloSprite } from './textures.js';

export const LIGHT_RADIUS = 0.22; // collision radius in cell units (visual core is smaller)

/** The carried light: a bright core with layered halos. Lives in maze-local cell units. */
export class LightOrb {
  constructor() {
    this.group = new THREE.Group();
    this.pos = [0, 0, 0];
    this.coreMat = new THREE.MeshStandardMaterial({
      color: '#ffffff', emissive: COLORS.light, emissiveIntensity: 2.4, roughness: 0.2, metalness: 0,
    });
    this.core = new THREE.Mesh(new THREE.SphereGeometry(0.12, 24, 16), this.coreMat);
    this.inner = haloSprite(COLORS.light, 0.75, 1);
    this.outer = haloSprite(COLORS.wallA, 2.2, 0.35);
    this.group.add(this.core, this.inner, this.outer);
    this.group.renderOrder = 3;
    this.energy = 1;
  }

  setPosition(p) {
    this.pos[0] = p[0]; this.pos[1] = p[1]; this.pos[2] = p[2];
    this.group.position.set(p[0], p[1], p[2]);
  }

  sync() { this.group.position.set(this.pos[0], this.pos[1], this.pos[2]); }

  update(dt, t, { held, speed, strain }) {
    const target = held ? 1 : 0.55;
    this.energy += (target - this.energy) * Math.min(1, dt * 5);
    const flicker = 1 + Math.sin(t * 23) * 0.03 + Math.sin(t * 7.1) * 0.04;
    const breathe = held ? 1 : 0.85 + Math.sin(t * 2.5) * 0.15;
    const s = this.energy * flicker * breathe;
    this.inner.scale.setScalar(0.75 * s + Math.min(0.3, speed * 0.05));
    this.outer.scale.setScalar(2.2 * s);
    this.outer.material.opacity = 0.3 * s;
    this.coreMat.emissiveIntensity = 1.6 + 1.2 * s;
    // Strain toward breaking the grip tints the light warm.
    this.inner.material.color.copy(COLORS.light).lerp(new THREE.Color('#ff7a7a'), strain);
  }
}
