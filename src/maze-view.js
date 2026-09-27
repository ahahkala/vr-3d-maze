import * as THREE from 'three';
import { cellCenter, startPosition } from '../shared/physics.js';
import { haloSprite } from './textures.js';

export const COLORS = {
  wallA: new THREE.Color('#3fd6ff'),
  wallB: new THREE.Color('#9d7dff'),
  light: new THREE.Color('#c9f6ff'),
  goal: new THREE.Color('#ffc163'),
  wave: new THREE.Color('#e9fbff'),
};

/** Physical edge length of the cube in metres before the player scales it. */
export function cubeWorldSize(n) {
  return 0.36 + 0.055 * n;
}

const wallVertex = /* glsl */ `
  attribute float aOuter;
  varying vec3 vLocal;
  varying vec2 vUv;
  varying float vOuter;
  varying vec3 vWorldPos;
  varying vec3 vWorldNormal;
  void main() {
    vUv = uv;
    vOuter = aOuter;
    vec4 local = instanceMatrix * vec4(position, 1.0);
    vLocal = local.xyz;
    vec4 world = modelMatrix * local;
    vWorldPos = world.xyz;
    vWorldNormal = normalize(mat3(modelMatrix) * mat3(instanceMatrix) * normal);
    gl_Position = projectionMatrix * viewMatrix * world;
  }
`;

const wallFragment = /* glsl */ `
  uniform vec3 uLight;        // light position (cell units)
  uniform float uLightPower;
  uniform vec3 uGoal;
  uniform vec3 uCam;          // viewer position (cell units)
  uniform float uSize;
  uniform float uXray;        // 0 = glass, 1 = only nearby walls stay visible
  uniform float uCut;         // strength of the see-through tunnel from viewer to light
  uniform float uTime;
  uniform float uReveal;      // build-in sweep, 0..1
  uniform float uFade;        // global visibility (pause hides the maze)
  uniform float uBaseAlpha;
  uniform vec4 uWave;         // xyz origin, w age in seconds (<0 = off)
  uniform vec3 uColorA;
  uniform vec3 uColorB;
  uniform vec3 uLightColor;
  uniform vec3 uGoalColor;
  uniform vec3 uWaveColor;
  varying vec3 vLocal;
  varying vec2 vUv;
  varying float vOuter;
  varying vec3 vWorldPos;
  varying vec3 vWorldNormal;

  float segmentDistance(vec3 p, vec3 a, vec3 b, out float t) {
    vec3 ab = b - a;
    t = clamp(dot(p - a, ab) / max(dot(ab, ab), 1e-5), 0.0, 1.0);
    return length(p - (a + ab * t));
  }

  void main() {
    vec2 e2 = min(vUv, 1.0 - vUv);
    float e = min(e2.x, e2.y);
    float edge = 1.0 - smoothstep(0.0, 0.035, e);
    float edgeSoft = 1.0 - smoothstep(0.0, 0.3, e);

    float h = clamp(vLocal.y / uSize, 0.0, 1.0);
    vec3 base = mix(uColorA, uColorB, clamp(h + 0.12 * sin(vLocal.x * 0.7 + vLocal.z * 0.5), 0.0, 1.0));

    vec3 V = normalize(cameraPosition - vWorldPos);
    float fres = pow(1.0 - abs(dot(normalize(vWorldNormal), V)), 2.0);

    float dLight = distance(vLocal, uLight);
    float lightI = uLightPower / (1.0 + dLight * dLight * 1.6);
    float dGoal = distance(vLocal, uGoal);
    float goalI = (0.8 + 0.25 * sin(uTime * 3.0)) / (1.0 + dGoal * dGoal * 2.2);

    float wave = 0.0;
    if (uWave.w >= 0.0) {
      float r = uWave.w * 7.0;
      float dW = distance(vLocal, uWave.xyz);
      wave = exp(-pow(dW - r, 2.0) * 2.5) * max(0.0, 1.0 - uWave.w / 1.8);
    }

    // Keep the light visible: open a soft tunnel through every wall on the viewer's side of the
    // light (walls behind the light stay), however close to the light they are.
    float t;
    float dSeg = segmentDistance(vLocal, uCam, uLight, t);
    float along = dot(vLocal - uLight, normalize(uCam - uLight));
    float tunnel = mix(1.0, smoothstep(0.2, 0.55, dSeg), smoothstep(-0.05, 0.2, along));
    float cut = mix(1.0, tunnel, uCut);

    // Opacity follows the light: walls right around it are almost solid, and it falls off fast —
    // a cell or two away the maze is light glass, far away (with x-ray) nearly invisible.
    float near = 1.0 - smoothstep(0.45, 1.6, dLight);
    float far = smoothstep(0.9, 2.8, dLight);
    float shell = vOuter > 0.5 ? 0.5 : 1.0;
    float glass = uBaseAlpha * shell * (0.55 + fres * 0.9) * mix(1.0, 0.04, uXray * far);
    float faceAlpha = mix(glass, mix(0.9, 0.6, vOuter), near);
    float edgeAlpha = edge * mix(0.4 * shell * mix(1.0, 0.08, uXray * far), 1.0, near);
    float alpha = (faceAlpha + edgeAlpha) * cut;
    alpha = max(alpha, edge * mix(0.08, 0.02, uXray * far));
    alpha += (lightI * 0.08 + goalI * 0.10) * mix(1.0, 0.3, 1.0 - cut);
    alpha += wave * (0.25 + edge * 0.6);

    // Near walls: a darker frosted body lit by the light, so the bright edges read crisply.
    vec3 glassColor = base * (0.35 + fres * 0.65);
    vec3 solidColor = base * 0.55 + uLightColor * lightI * 0.3;
    vec3 color = mix(glassColor, solidColor, near) + base * edge * mix(1.1, 1.6, near);
    color += uLightColor * lightI * edgeSoft * 0.45 * (1.0 - near * 0.5);
    color += uGoalColor * goalI * 0.9;
    color += uWaveColor * wave * (0.6 + edge * 2.0);

    // Build-in sweep from the bottom of the cube.
    float rv = uReveal * (uSize + 2.0) - vLocal.y;
    float shown = clamp(rv, 0.0, 1.0);
    color += base * 2.5 * (1.0 - clamp(abs(rv - 0.5) * 2.0, 0.0, 1.0)) * step(uReveal, 0.999);
    alpha *= shown * uFade;

    gl_FragColor = vec4(color, clamp(alpha, 0.0, 1.0));
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

function additive(color, opacity = 1) {
  return new THREE.MeshBasicMaterial({
    color, transparent: true, opacity, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false,
  });
}

export class MazeView {
  constructor() {
    this.root = new THREE.Group();     // player-manipulated transform, origin at the cube centre
    this.content = new THREE.Group();  // maze-local "cell units"
    this.root.add(this.content);
    this.maze = null;
    this.baseSize = 1;

    this.wallMaterial = new THREE.ShaderMaterial({
      vertexShader: wallVertex,
      fragmentShader: wallFragment,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      uniforms: {
        uLight: { value: new THREE.Vector3() },
        uLightPower: { value: 1.6 },
        uGoal: { value: new THREE.Vector3() },
        uCam: { value: new THREE.Vector3() },
        uSize: { value: 3 },
        uXray: { value: 0 },
        uCut: { value: 0 },
        uTime: { value: 0 },
        uReveal: { value: 1 },
        uFade: { value: 1 },
        uBaseAlpha: { value: 0.14 },
        uWave: { value: new THREE.Vector4(0, 0, 0, -1) },
        uColorA: { value: COLORS.wallA },
        uColorB: { value: COLORS.wallB },
        uLightColor: { value: COLORS.light },
        uGoalColor: { value: COLORS.goal },
        uWaveColor: { value: COLORS.wave },
      },
    });
    this.walls = null;
    this.u = this.wallMaterial.uniforms;

    this.#buildGoal();
    this.#buildPortal();
    this.#buildBreadcrumbs();
    this.frame = null;
  }

  #buildGoal() {
    const g = new THREE.Group();
    const coreMat = new THREE.MeshStandardMaterial({
      color: COLORS.goal, emissive: COLORS.goal, emissiveIntensity: 1.6, metalness: 0.4, roughness: 0.25, flatShading: true,
    });
    this.goalCore = new THREE.Mesh(new THREE.IcosahedronGeometry(0.16, 0), coreMat);
    g.add(this.goalCore);
    this.goalRings = [0.3, 0.37].map((r, i) => {
      const ring = new THREE.Mesh(new THREE.TorusGeometry(r, 0.008, 6, 64), additive(COLORS.goal, 0.9 - i * 0.3));
      g.add(ring);
      return ring;
    });
    // The goal is a beacon: always visible through every wall. Finding the route is the puzzle.
    this.goalHalo = haloSprite(COLORS.goal, 1.8, 0.9);
    this.goalHalo.material.depthTest = false;
    this.goalHalo.renderOrder = 6;
    g.add(this.goalHalo);
    this.goalGroup = g;
    this.content.add(g);
  }

  #buildPortal() {
    const g = new THREE.Group();
    const frame = new THREE.LineSegments(
      new THREE.EdgesGeometry(new THREE.PlaneGeometry(1, 1)),
      new THREE.LineBasicMaterial({ color: COLORS.light, transparent: true, opacity: 0.9, toneMapped: false }),
    );
    g.add(frame);
    this.portalRing = new THREE.Mesh(new THREE.TorusGeometry(0.42, 0.012, 6, 64), additive(COLORS.wallA, 0.9));
    g.add(this.portalRing);
    // Chevrons leading in from the resting pad.
    this.chevrons = [];
    for (let i = 0; i < 3; i++) {
      const shape = new THREE.Shape();
      shape.moveTo(-0.12, 0.06); shape.lineTo(0, -0.04); shape.lineTo(0.12, 0.06);
      shape.lineTo(0.12, 0.02); shape.lineTo(0, -0.08); shape.lineTo(-0.12, 0.02);
      const m = new THREE.Mesh(new THREE.ShapeGeometry(shape), additive(COLORS.wallA, 0.5));
      m.material.side = THREE.DoubleSide;
      m.position.z = 0.25 + i * 0.22;
      m.rotation.x = Math.PI / 2;
      g.add(m);
      this.chevrons.push(m);
    }
    this.pad = new THREE.Mesh(new THREE.RingGeometry(0.26, 0.3, 48), additive(COLORS.light, 0.6));
    this.pad.material.side = THREE.DoubleSide;
    this.padHalo = haloSprite(COLORS.wallA, 0.9, 0.35);
    g.add(this.pad, this.padHalo);
    this.portal = g;
    this.content.add(g);
  }

  #buildBreadcrumbs() {
    this.crumbMax = 10;
    this.crumbs = new THREE.InstancedMesh(new THREE.SphereGeometry(0.06, 12, 8), additive(COLORS.goal, 1), this.crumbMax);
    this.crumbs.count = 0;
    this.crumbs.frustumCulled = false;
    this.crumbLine = new THREE.Line(
      new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(new Float32Array(this.crumbMax * 3), 3)),
      new THREE.LineBasicMaterial({ color: COLORS.goal, transparent: true, opacity: 0.6, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }),
    );
    this.crumbLine.frustumCulled = false;
    this.crumbAge = Infinity;
    this.content.add(this.crumbs, this.crumbLine);
  }

  build(maze) {
    this.maze = maze;
    const n = maze.size;
    this.baseSize = cubeWorldSize(n);
    this.content.scale.setScalar(this.baseSize / n);
    this.content.position.setScalar(-this.baseSize / 2);

    if (this.walls) {
      this.content.remove(this.walls);
      this.walls.geometry.dispose();
    }
    if (this.frame) {
      this.content.remove(this.frame);
      this.frame.geometry.dispose();
    }

    // Collect walls: interior faces that are closed, plus the outer shell minus the entrance.
    const mats = [];
    const outer = [];
    const m4 = new THREE.Matrix4();
    const rot = [
      new THREE.Matrix4().makeRotationY(Math.PI / 2),
      new THREE.Matrix4().makeRotationX(-Math.PI / 2),
      new THREE.Matrix4(),
    ];
    const addWall = (x, y, z, axis, isOuter) => {
      const p = [x + 0.5, y + 0.5, z + 0.5];
      p[axis] = axis === 0 ? x : axis === 1 ? y : z;
      m4.copy(rot[axis]).setPosition(p[0], p[1], p[2]);
      mats.push(m4.clone());
      outer.push(isOuter ? 1 : 0);
    };
    const ent = maze.entrance;
    for (let i = 0; i < maze.cellCount; i++) {
      const c = maze.coords(i);
      for (let axis = 0; axis < 3; axis++) {
        const dPos = axis * 2, dNeg = axis * 2 + 1;
        // Face on the positive side of this cell.
        const hasNeighbor = c[axis] < n - 1;
        const isEntrance = (d) => i === ent.cell && d === ent.dir;
        if (hasNeighbor ? !maze.isOpen(i, dPos) : !isEntrance(dPos)) {
          const q = [...c];
          q[axis] += 1;
          addWall(q[0], q[1], q[2], axis, !hasNeighbor);
        }
        // Negative-side shell faces.
        if (c[axis] === 0 && !isEntrance(dNeg)) addWall(c[0], c[1], c[2], axis, true);
      }
    }

    const walls = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1), this.wallMaterial, mats.length);
    mats.forEach((m, i) => walls.setMatrixAt(i, m));
    walls.geometry.setAttribute('aOuter', new THREE.InstancedBufferAttribute(new Float32Array(outer), 1));
    walls.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    walls.geometry.attributes.aOuter.setUsage(THREE.DynamicDrawUsage);
    walls.instanceMatrix.needsUpdate = true;
    // Unsorted copies of the instance data, re-ordered back-to-front as the viewer moves.
    this.wallSrc = {
      matrices: walls.instanceMatrix.array.slice(),
      outer: new Float32Array(outer),
      centers: new Float32Array(mats.flatMap((m) => [m.elements[12], m.elements[13], m.elements[14]])),
      order: Array.from(mats, (_, i) => i),
      dist: new Float32Array(mats.length),
    };
    this.lastSortCam = null;
    walls.frustumCulled = false;
    walls.renderOrder = 2;
    this.walls = walls;
    this.content.add(walls);

    // Crisp outer frame.
    this.frame = new THREE.LineSegments(
      new THREE.EdgesGeometry(new THREE.BoxGeometry(n, n, n)),
      new THREE.LineBasicMaterial({ color: '#cfefff', transparent: true, opacity: 0.45, toneMapped: false }),
    );
    this.frame.position.setScalar(n / 2);
    this.content.add(this.frame);

    // Goal + portal placement.
    const g = cellCenter(maze, maze.goal);
    this.goalGroup.position.set(g[0], g[1], g[2]);
    this.u.uGoal.value.set(g[0], g[1], g[2]);
    this.u.uSize.value = n;

    const e = cellCenter(maze, ent.cell);
    const axis = ent.dir >> 1;
    const sign = (ent.dir & 1) === 0 ? 1 : -1;
    const normal = new THREE.Vector3().setComponent(axis, sign);
    const face = new THREE.Vector3(e[0], e[1], e[2]).addScaledVector(normal, 0.5);
    this.portal.position.copy(face);
    this.portal.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), normal);
    const sp = startPosition(maze);
    this.padLocal = new THREE.Vector3(sp[0], sp[1], sp[2]);
    this.portal.updateMatrix();
    const padInPortal = this.padLocal.clone().applyMatrix4(this.portal.matrix.clone().invert());
    this.pad.position.copy(padInPortal);
    this.padHalo.position.copy(padInPortal);
    this.entranceNormal = normal;

    this.clearHint();
    this.reveal();
  }

  /** Replays the build-in sweep. */
  reveal() { this.revealT = 0; this.u.uReveal.value = 0; }

  wave(localPos) {
    this.u.uWave.value.set(localPos.x, localPos.y, localPos.z, 0);
  }

  showHint(cells) {
    const list = cells.slice(0, this.crumbMax);
    const m = new THREE.Matrix4();
    const pos = this.crumbLine.geometry.attributes.position;
    list.forEach((cell, i) => {
      const c = cellCenter(this.maze, cell);
      m.makeTranslation(c[0], c[1], c[2]);
      this.crumbs.setMatrixAt(i, m);
      pos.setXYZ(i, c[0], c[1], c[2]);
    });
    this.crumbs.count = list.length;
    this.crumbs.instanceMatrix.needsUpdate = true;
    pos.needsUpdate = true;
    this.crumbLine.geometry.setDrawRange(0, list.length);
    this.crumbAge = 0;
  }

  clearHint() {
    this.crumbs.count = 0;
    this.crumbLine.geometry.setDrawRange(0, 0);
    this.crumbAge = Infinity;
  }

  /** Viewer position in maze-local units, for the see-through tunnel. */
  setViewer(worldPos) {
    const cam = this.u.uCam.value.copy(this.content.worldToLocal(worldPos.clone()));
    // Near walls are almost opaque, so blending order matters: draw far panels first.
    if (!this.lastSortCam || this.lastSortCam.distanceToSquared(cam) > 0.04) {
      this.lastSortCam = cam.clone();
      this.#sortWalls(cam);
    }
  }

  #sortWalls(cam) {
    const s = this.wallSrc;
    if (!s) return;
    const { centers, dist, order } = s;
    for (let i = 0; i < dist.length; i++) {
      const dx = centers[i * 3] - cam.x, dy = centers[i * 3 + 1] - cam.y, dz = centers[i * 3 + 2] - cam.z;
      dist[i] = dx * dx + dy * dy + dz * dz;
    }
    order.sort((a, b) => dist[b] - dist[a]);
    const mat = this.walls.instanceMatrix;
    const outer = this.walls.geometry.attributes.aOuter;
    for (let k = 0; k < order.length; k++) {
      const i = order[k];
      mat.array.set(s.matrices.subarray(i * 16, i * 16 + 16), k * 16);
      outer.array[k] = s.outer[i];
    }
    mat.needsUpdate = true;
    outer.needsUpdate = true;
  }

  update(dt, t, { lightLocal, xray, cut, fade, arMode }) {
    const u = this.u;
    u.uTime.value = t;
    u.uXray.value = xray;
    u.uCut.value += (cut - u.uCut.value) * Math.min(1, dt * 6);
    u.uFade.value += (fade - u.uFade.value) * Math.min(1, dt * 5);
    u.uBaseAlpha.value = arMode ? 0.2 : 0.14;
    if (lightLocal) u.uLight.value.copy(lightLocal);
    this.content.visible = fade > 0 || u.uFade.value > 0.03;
    if (u.uReveal.value < 1) u.uReveal.value = Math.min(1, u.uReveal.value + dt / 1.6);
    if (u.uWave.value.w >= 0) {
      u.uWave.value.w += dt;
      if (u.uWave.value.w > 2) u.uWave.value.w = -1;
    }

    // Goal animation.
    const pulse = 1 + Math.sin(t * 3) * 0.08;
    this.goalCore.rotation.set(t * 0.7, t * 0.9, 0);
    this.goalCore.scale.setScalar(pulse);
    this.goalRings[0].rotation.set(t * 0.8, t * 0.3, 0);
    this.goalRings[1].rotation.set(-t * 0.4, 0, t * 0.6);
    this.goalHalo.material.opacity = (0.75 + Math.sin(t * 3) * 0.15) * u.uFade.value;
    this.goalGroup.visible = u.uFade.value > 0.05;

    // Portal animation.
    this.portalRing.scale.setScalar(1 + Math.sin(t * 2.2) * 0.04);
    this.chevrons.forEach((c, i) => { c.material.opacity = 0.15 + 0.5 * Math.max(0, Math.sin(t * 4 - i * 0.9)); });
    this.pad.rotation.z = t * 0.5;

    // Hint breadcrumbs fade after a few seconds.
    if (this.crumbAge !== Infinity) {
      this.crumbAge += dt;
      const a = Math.max(0, 1 - Math.max(0, this.crumbAge - 3) / 1.5);
      this.crumbs.material.opacity = a * (0.7 + 0.3 * Math.sin(t * 8));
      this.crumbLine.material.opacity = a * 0.6;
      if (a <= 0) this.clearHint();
    }
  }
}
