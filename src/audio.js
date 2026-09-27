// Procedural sound: an ambient drone, a spatialised hum that follows the light, and synthesized
// one-shots. No audio files. The context starts on the first user gesture.

export class AudioEngine {
  constructor() {
    this.ctx = null;
    this.enabled = true;
  }

  start() {
    if (this.ctx) { this.ctx.resume(); return; }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) { this.enabled = false; return; }
    const ctx = (this.ctx = new AC());

    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -18;
    comp.ratio.value = 4;
    this.master = ctx.createGain();
    this.master.gain.value = 0.8;
    this.master.connect(comp).connect(ctx.destination);

    // Shared reverb-ish echo bus.
    this.echo = ctx.createDelay(1);
    this.echo.delayTime.value = 0.23;
    const fb = ctx.createGain();
    fb.gain.value = 0.35;
    const echoFilter = ctx.createBiquadFilter();
    echoFilter.type = 'lowpass';
    echoFilter.frequency.value = 2200;
    this.echo.connect(echoFilter).connect(fb).connect(this.echo);
    this.echoOut = ctx.createGain();
    this.echoOut.gain.value = 0.35;
    echoFilter.connect(this.echoOut).connect(this.master);

    this.#ambient();
    this.#hum();
  }

  #ambient() {
    const ctx = this.ctx;
    const out = ctx.createGain();
    out.gain.value = 0.0;
    out.gain.linearRampToValueAtTime(0.055, ctx.currentTime + 4);
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 520;
    filter.Q.value = 3;
    const lfo = ctx.createOscillator();
    lfo.frequency.value = 0.05;
    const lfoGain = ctx.createGain();
    lfoGain.gain.value = 240;
    lfo.connect(lfoGain).connect(filter.frequency);
    lfo.start();
    for (const [f, type] of [[55, 'sine'], [82.41, 'triangle'], [110.3, 'sine'], [164.2, 'sine']]) {
      const o = ctx.createOscillator();
      o.type = type;
      o.frequency.value = f;
      o.detune.value = (Math.random() - 0.5) * 12;
      o.connect(filter);
      o.start();
    }
    filter.connect(out).connect(this.master);
    this.ambientGain = out;
  }

  #hum() {
    const ctx = this.ctx;
    this.panner = new PannerNode(ctx, { panningModel: 'HRTF', distanceModel: 'inverse', refDistance: 0.3, rolloffFactor: 1 });
    this.humGain = ctx.createGain();
    this.humGain.gain.value = 0;
    this.humOsc = ctx.createOscillator();
    this.humOsc.type = 'triangle';
    this.humOsc.frequency.value = 180;
    const sub = ctx.createOscillator();
    sub.frequency.value = 90;
    const subGain = ctx.createGain();
    subGain.gain.value = 0.5;
    const f = ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.value = 900;
    this.humOsc.connect(f);
    sub.connect(subGain).connect(f);
    f.connect(this.humGain).connect(this.panner).connect(this.master);
    this.humOsc.start();
    sub.start();
  }

  /** Per-frame: listener pose, light position and how fast it moves (m/s). */
  update(listenerMatrix, lightPos, speed, held) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const e = listenerMatrix.elements;
    const L = this.ctx.listener;
    if (L.positionX) {
      L.positionX.setTargetAtTime(e[12], t, 0.02);
      L.positionY.setTargetAtTime(e[13], t, 0.02);
      L.positionZ.setTargetAtTime(e[14], t, 0.02);
      L.forwardX.setTargetAtTime(-e[8], t, 0.02);
      L.forwardY.setTargetAtTime(-e[9], t, 0.02);
      L.forwardZ.setTargetAtTime(-e[10], t, 0.02);
      L.upX.setTargetAtTime(e[4], t, 0.02);
      L.upY.setTargetAtTime(e[5], t, 0.02);
      L.upZ.setTargetAtTime(e[6], t, 0.02);
    }
    if (lightPos) {
      this.panner.positionX.setTargetAtTime(lightPos.x, t, 0.02);
      this.panner.positionY.setTargetAtTime(lightPos.y, t, 0.02);
      this.panner.positionZ.setTargetAtTime(lightPos.z, t, 0.02);
    }
    const s = Math.min(1, speed / 0.6);
    this.humGain.gain.setTargetAtTime(lightPos ? (held ? 0.05 : 0.02) + s * 0.12 : 0, t, 0.05);
    this.humOsc.frequency.setTargetAtTime(160 + s * 220, t, 0.05);
  }

  #tone({ freq, to, dur = 0.25, type = 'sine', gain = 0.2, attack = 0.005, echo = 0.4, at = 0 }) {
    if (!this.ctx || !this.enabled) return;
    const ctx = this.ctx;
    const t = ctx.currentTime + at;
    const o = ctx.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(freq, t);
    if (to) o.frequency.exponentialRampToValueAtTime(to, t + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(gain, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(this.master);
    if (echo) {
      const eg = ctx.createGain();
      eg.gain.value = echo;
      g.connect(eg).connect(this.echo);
    }
    o.start(t);
    o.stop(t + dur + 0.05);
  }

  #noise({ dur = 0.05, gain = 0.15, freq = 3000, q = 2 }) {
    if (!this.ctx || !this.enabled) return;
    const ctx = this.ctx;
    if (!this.noiseBuffer) {
      this.noiseBuffer = ctx.createBuffer(1, ctx.sampleRate * 0.5, ctx.sampleRate);
      const d = this.noiseBuffer.getChannelData(0);
      for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    }
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const f = ctx.createBiquadFilter();
    f.type = 'bandpass';
    f.frequency.value = freq;
    f.Q.value = q;
    const g = ctx.createGain();
    const t = ctx.currentTime;
    g.gain.setValueAtTime(gain, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(f).connect(g).connect(this.panner ?? this.master);
    src.start(t, Math.random() * 0.4, dur + 0.02);
  }

  click() { this.#tone({ freq: 1400, to: 900, dur: 0.06, type: 'square', gain: 0.04, echo: 0 }); }
  hover() { this.#tone({ freq: 2200, dur: 0.03, gain: 0.015, echo: 0 }); }
  grab() { this.#tone({ freq: 440, to: 880, dur: 0.12, type: 'triangle', gain: 0.12 }); }
  release() { this.#tone({ freq: 660, to: 330, dur: 0.14, type: 'triangle', gain: 0.08 }); }
  snap() {
    this.#tone({ freq: 520, to: 90, dur: 0.35, type: 'sawtooth', gain: 0.08, echo: 0.2 });
    this.#noise({ dur: 0.12, gain: 0.2, freq: 1200, q: 1 });
  }
  scrape() { this.#noise({ dur: 0.05, gain: 0.08, freq: 2500 + Math.random() * 1500, q: 6 }); }
  cell() { this.#tone({ freq: 1760 + Math.random() * 200, dur: 0.05, gain: 0.012, echo: 0.6 }); }
  runStart() {
    [392, 523.25, 659.25].forEach((f, i) => this.#tone({ freq: f, dur: 0.5, type: 'triangle', gain: 0.1, at: i * 0.07 }));
  }
  ping() {
    this.#tone({ freq: 1320, dur: 1.2, gain: 0.16, echo: 0.9 });
    this.#tone({ freq: 660, dur: 1.2, gain: 0.06, echo: 0.9 });
  }
  win() {
    const notes = [523.25, 659.25, 783.99, 1046.5, 1318.5, 1568];
    notes.forEach((f, i) => this.#tone({ freq: f, dur: 1.4, type: i % 2 ? 'sine' : 'triangle', gain: 0.1, at: i * 0.08, echo: 0.7 }));
    this.#tone({ freq: 130.8, dur: 2.5, gain: 0.18, at: 0, echo: 0.3 });
  }
  pause(on) {
    if (!this.ctx) return;
    this.ambientGain.gain.setTargetAtTime(on ? 0.02 : 0.055, this.ctx.currentTime, 0.3);
  }
}
