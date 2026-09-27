import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

// Minimal deep-space surroundings: a baked nebula backdrop, drifting dust, a faint floor halo
// for grounding, and a studio environment map for glossy reflections. Hidden in AR.

function nebulaTexture() {
  const w = 2048, h = 1024;
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const g = c.getContext('2d');

  const sky = g.createLinearGradient(0, 0, 0, h);
  sky.addColorStop(0, '#04050c');
  sky.addColorStop(0.42, '#0a0f24');
  sky.addColorStop(0.5, '#141a3c');
  sky.addColorStop(0.58, '#0b1026');
  sky.addColorStop(1, '#020309');
  g.fillStyle = sky;
  g.fillRect(0, 0, w, h);

  // Soft coloured clouds (wrapped horizontally so the seam is invisible).
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const clouds = [[126, 232, 255], [168, 139, 255], [255, 140, 200], [255, 210, 138]];
  g.globalCompositeOperation = 'lighter';
  for (let i = 0; i < 46; i++) {
    const [r, gg, b] = clouds[i % clouds.length];
    const x = rnd() * w, y = h * (0.3 + rnd() * 0.4), rad = 60 + rnd() * 260;
    const a = 0.018 + rnd() * 0.03;
    for (const ox of [-w, 0, w]) {
      const grd = g.createRadialGradient(x + ox, y, 0, x + ox, y, rad);
      grd.addColorStop(0, `rgba(${r},${gg},${b},${a})`);
      grd.addColorStop(1, 'rgba(0,0,0,0)');
      g.fillStyle = grd;
      g.fillRect(x + ox - rad, y - rad, rad * 2, rad * 2);
    }
  }
  // Stars, fewer and dimmer near the poles where equirect stretching shows.
  for (let i = 0; i < 1400; i++) {
    const y = h * (0.08 + rnd() * 0.84);
    const x = rnd() * w;
    const s = rnd() < 0.04 ? 1.6 : 0.8;
    g.fillStyle = `rgba(220,235,255,${0.25 + rnd() * 0.6})`;
    g.fillRect(x, y, s, s);
  }
  g.globalCompositeOperation = 'source-over';

  const tex = new THREE.CanvasTexture(c);
  tex.mapping = THREE.EquirectangularReflectionMapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function softDotMaterial(color, size, opacity) {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: { uColor: { value: new THREE.Color(color) }, uSize: { value: size }, uOpacity: { value: opacity }, uTime: { value: 0 } },
    vertexShader: /* glsl */ `
      uniform float uSize; uniform float uTime;
      attribute float aSeed;
      varying float vTwinkle;
      void main() {
        vec3 p = position;
        p.y += sin(uTime * 0.07 + aSeed * 6.28) * 0.25;
        p.x += cos(uTime * 0.05 + aSeed * 4.0) * 0.25;
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        gl_Position = projectionMatrix * mv;
        gl_PointSize = uSize * (0.6 + aSeed) / -mv.z;
        vTwinkle = 0.55 + 0.45 * sin(uTime * (0.6 + aSeed) + aSeed * 30.0);
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor; uniform float uOpacity;
      varying float vTwinkle;
      void main() {
        float d = length(gl_PointCoord - 0.5);
        float a = smoothstep(0.5, 0.0, d);
        gl_FragColor = vec4(uColor, a * a * uOpacity * vTwinkle);
      }`,
  });
}

export class Environment {
  constructor(scene, renderer) {
    this.scene = scene;

    const pmrem = new THREE.PMREMGenerator(renderer);
    scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    scene.environmentIntensity = 0.6;
    pmrem.dispose();

    this.background = nebulaTexture();
    scene.background = this.background;
    scene.backgroundIntensity = 1;

    this.group = new THREE.Group();
    scene.add(this.group);

    // Drifting dust in a shell around the play space.
    const count = 900;
    const pos = new Float32Array(count * 3);
    const seed = new Float32Array(count);
    for (let i = 0; i < count; i++) {
      const r = 2.5 + Math.random() * 14;
      const th = Math.random() * Math.PI * 2;
      const y = (Math.random() * 2 - 1) * 7 + 1.4;
      pos.set([Math.cos(th) * r, y, Math.sin(th) * r], i * 3);
      seed[i] = Math.random();
    }
    const dustGeo = new THREE.BufferGeometry();
    dustGeo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    dustGeo.setAttribute('aSeed', new THREE.BufferAttribute(seed, 1));
    this.dust = new THREE.Points(dustGeo, softDotMaterial('#bfe9ff', 26, 0.55));
    this.dust.frustumCulled = false;
    this.group.add(this.dust);

    // Floor halo: concentric faint rings under the player, just enough to feel grounded.
    const floorMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: { uTime: { value: 0 } },
      vertexShader: /* glsl */ `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
      fragmentShader: /* glsl */ `
        uniform float uTime; varying vec2 vUv;
        void main() {
          float r = length(vUv - 0.5) * 2.0;
          float glow = smoothstep(1.0, 0.0, r) * 0.10;
          float rings = smoothstep(0.012, 0.0, abs(fract(r * 6.0 - uTime * 0.03) - 0.5) - 0.48) * smoothstep(1.0, 0.25, r) * 0.10;
          vec3 c = mix(vec3(0.49, 0.91, 1.0), vec3(0.66, 0.55, 1.0), r);
          gl_FragColor = vec4(c * (glow + rings), 1.0);
        }`,
    });
    this.floor = new THREE.Mesh(new THREE.PlaneGeometry(6, 6), floorMat);
    this.floor.rotation.x = -Math.PI / 2;
    this.floor.position.y = 0.002;
    this.group.add(this.floor);

    // Lights for the few standard materials (light core, goal, controllers).
    this.group.add(new THREE.HemisphereLight(0x9fd8ff, 0x1a1030, 0.7));
    const key = new THREE.DirectionalLight(0xffffff, 1.4);
    key.position.set(1.5, 3, 1);
    this.group.add(key);
    const rim = new THREE.DirectionalLight(0xa88bff, 1.0);
    rim.position.set(-2, 1, -2);
    this.group.add(rim);

    this.mats = [this.dust.material, floorMat];
  }

  setAR(ar) {
    this.scene.background = ar ? null : this.background;
    this.dust.visible = !ar;
    this.floor.visible = !ar;
  }

  update(t) {
    for (const m of this.mats) m.uniforms.uTime.value = t;
  }
}
