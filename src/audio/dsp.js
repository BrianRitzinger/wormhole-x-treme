// Synthesis primitives shared by every sound in the game.
//
// Nothing here loads anything: noise is generated sample-by-sample from the
// seeded RNG, reverb comes from impulse responses we build ourselves, and the
// VoiceBuilder is a thin scheduling wrapper so the sound definitions in
// sounds.js / ambience.js can read like recipes instead of node plumbing.

import { makeRNG } from '../core/rng.js';

// Per-context cache. Buffers are expensive to synthesise; a WeakMap keyed on
// the context means an OfflineAudioContext used for a self-test render is
// collected with its buffers when it goes away.
const CACHES = new WeakMap();
function cache(ctx) {
  let m = CACHES.get(ctx);
  if (!m) { m = new Map(); CACHES.set(ctx, m); }
  return m;
}

// ---------------------------------------------------------------------------
// Noise
// ---------------------------------------------------------------------------

/**
 * Generated noise, quantised to a few standard lengths so we only ever hold a
 * handful of buffers. Sources loop these, and voices start at a random offset
 * so the loop point is never audible.
 * @param {'white'|'pink'|'brown'} kind
 */
export function noiseBuffer(ctx, seconds, kind = 'white', tag = '') {
  const secs = seconds <= 0.5 ? 0.5 : seconds <= 2 ? 2 : 4;
  const key = `noise:${kind}:${secs}:${tag}`;
  const m = cache(ctx);
  const hit = m.get(key);
  if (hit) return hit;

  const len = Math.max(128, Math.round(ctx.sampleRate * secs));
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const d = buf.getChannelData(0);
  const rng = makeRNG(key);

  if (kind === 'pink') {
    // Paul Kellet's economy pink filter — 1/f slope, good for air and wind.
    let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
    for (let i = 0; i < len; i++) {
      const w = rng() * 2 - 1;
      b0 = 0.99886 * b0 + w * 0.0555179;
      b1 = 0.99332 * b1 + w * 0.0750759;
      b2 = 0.96900 * b2 + w * 0.1538520;
      b3 = 0.86650 * b3 + w * 0.3104856;
      b4 = 0.55000 * b4 + w * 0.5329522;
      b5 = -0.7616 * b5 - w * 0.0168980;
      d[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362) * 0.17;
      b6 = w * 0.115926;
    }
  } else if (kind === 'brown') {
    // Integrated noise — 1/f^2, the body of rumble and room tone.
    let last = 0;
    for (let i = 0; i < len; i++) {
      const w = rng() * 2 - 1;
      last = (last + 0.02 * w) / 1.02;
      d[i] = last * 3.2;
    }
  } else {
    for (let i = 0; i < len; i++) d[i] = rng() * 2 - 1;
  }
  m.set(key, buf);
  return buf;
}

// ---------------------------------------------------------------------------
// Reverb — procedurally generated impulse responses
// ---------------------------------------------------------------------------

const IR_SPECS = {
  // The embarkation chamber: big poured concrete box under a mountain. Long,
  // dark, slightly flutter-y tail with hard early reflections off the walls.
  chamber: {
    secs: 3.6, predelay: 0.021, decay: 2.55, curve: 1.7, damp: 0.30, damping: 0.26,
    taps: [[0.023, 0.85], [0.037, 0.62], [0.051, 0.70], [0.079, 0.44],
      [0.108, 0.38], [0.146, 0.30], [0.191, 0.22], [0.257, 0.16]],
  },
  // Open ground on an alien world: almost no tail, one lazy slap off whatever
  // rock formation is nearby, and a lot of high-frequency loss.
  outdoor: {
    secs: 0.52, predelay: 0.008, decay: 9.0, curve: 2.4, damp: 0.20, damping: 0.55,
    taps: [[0.031, 0.42], [0.062, 0.20], [0.113, 0.10]],
  },
};

/** Build (and cache) a stereo impulse response for one of our two spaces. */
export function impulseResponse(ctx, kind = 'chamber') {
  const spec = IR_SPECS[kind] || IR_SPECS.chamber;
  const key = 'ir:' + kind;
  const m = cache(ctx);
  const hit = m.get(key);
  if (hit) return hit;

  const len = Math.max(256, Math.round(ctx.sampleRate * spec.secs));
  const buf = ctx.createBuffer(2, len, ctx.sampleRate);
  const pre = Math.round(spec.predelay * ctx.sampleRate);

  for (let ch = 0; ch < 2; ch++) {
    const d = buf.getChannelData(ch);
    const rng = makeRNG(key + ':' + ch);
    let lp = 0;
    for (let i = pre; i < len; i++) {
      const t = (i - pre) / (len - pre);
      // Progressive darkening: the one-pole opens narrow as the tail ages, so
      // highs die before lows exactly as they do in a real concrete room.
      const a = spec.damp * (1 - spec.damping * t);
      lp += a * ((rng() * 2 - 1) - lp);
      d[i] = lp * Math.pow(1 - t, spec.curve) * Math.exp(-spec.decay * t);
    }
    // Early reflections, slightly decorrelated between channels for width.
    for (const [dt, amp] of spec.taps) {
      const idx = Math.round((dt * (0.94 + 0.12 * rng())) * ctx.sampleRate) + pre;
      if (idx < len) d[idx] += amp * (rng() < 0.5 ? -1 : 1);
    }
  }
  m.set(key, buf);
  return buf;
}

// ---------------------------------------------------------------------------
// Waveshaping
// ---------------------------------------------------------------------------

/** Soft asymmetric saturation — adds grit and thickens low material. */
export function driveCurve(ctx, amount = 6, n = 1024) {
  const key = `drive:${amount}:${n}`;
  const m = cache(ctx);
  const hit = m.get(key);
  if (hit) return hit;
  const c = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const x = (i / (n - 1)) * 2 - 1;
    c[i] = Math.tanh(x * amount) / Math.tanh(amount);
  }
  m.set(key, c);
  return c;
}

// ---------------------------------------------------------------------------
// VoiceBuilder — scheduling sugar
// ---------------------------------------------------------------------------

const FLOOR = 1e-4; // exponential ramps can never reach zero

/**
 * Collects the nodes for one sound, schedules them relative to a start time,
 * and knows how to tear the whole thing down again. All times passed to its
 * methods are seconds *relative to voice start*.
 */
export class VoiceBuilder {
  constructor(ctx, out, t0, rng) {
    this.ctx = ctx;
    this.out = out;      // the voice's own gain node, already on a bus
    this.t0 = t0;
    this.rng = rng;
    this.nodes = [];
    this.sources = [];   // { node, start, stop, offset }
    this.end = 0;        // natural end, seconds after t0 (null = sustained)
  }

  keep(n) { this.nodes.push(n); return n; }

  gain(v = 1) {
    const g = this.ctx.createGain();
    g.gain.value = v;
    return this.keep(g);
  }

  filt(type, freq, q = 1) {
    const f = this.ctx.createBiquadFilter();
    f.type = type;
    f.frequency.value = freq;
    f.Q.value = q;
    return this.keep(f);
  }

  shaper(amount = 6) {
    const w = this.ctx.createWaveShaper();
    w.curve = driveCurve(this.ctx, amount);
    w.oversample = '2x';
    return this.keep(w);
  }

  /** Oscillator. `stop` null means "until the voice ends". */
  osc(type, freq, start = 0, stop = null) {
    const o = this.ctx.createOscillator();
    o.type = type;
    o.frequency.value = freq;
    this.sources.push({ node: o, start, stop });
    return this.keep(o);
  }

  /** Looping noise source, entered at a random offset. */
  noise(dur, kind = 'white', start = 0, stop = null, tag = '') {
    const s = this.ctx.createBufferSource();
    s.buffer = noiseBuffer(this.ctx, dur, kind, tag);
    s.loop = true;
    this.sources.push({ node: s, start, stop, offset: this.rng() * s.buffer.duration });
    return this.keep(s);
  }

  /** Connect a list of nodes head-to-tail; returns the tail. */
  chain(...ns) {
    for (let i = 0; i < ns.length - 1; i++) ns[i].connect(ns[i + 1]);
    return ns[ns.length - 1];
  }

  /**
   * Envelope an AudioParam. `pts` is [[time, value], …]; the first point is
   * set instantly, the rest are exponential ramps unless `linear` is true.
   */
  env(param, pts, linear = false) {
    const t0 = this.t0;
    param.cancelScheduledValues(t0);
    param.setValueAtTime(linear ? pts[0][1] : Math.max(FLOOR, pts[0][1]), t0 + pts[0][0]);
    for (let i = 1; i < pts.length; i++) {
      const [dt, v] = pts[i];
      if (linear) param.linearRampToValueAtTime(v, t0 + dt);
      else param.exponentialRampToValueAtTime(Math.max(FLOOR, v), t0 + dt);
    }
    const last = pts[pts.length - 1];
    if (!linear && last[1] <= FLOOR) param.setValueAtTime(0, t0 + last[0] + 0.001);
    this.mark(last[0]);
    return param;
  }

  /** Percussive shorthand: silence → peak in `a`, decay to nothing by `d`. */
  hit(param, peak, a, d, at = 0) {
    return this.env(param, [[at, 0], [at + a, peak], [at + d, 0]]);
  }

  /** Low-frequency modulator feeding an AudioParam (freq/detune/gain). */
  lfo(target, rate, depth, type = 'sine', start = 0, stop = null, phaseOffset = 0) {
    const o = this.osc(type, rate, start, stop);
    const g = this.gain(depth);
    o.connect(g).connect(target);
    if (phaseOffset) o.detune.value = 0; // (phase is not settable; kept for intent)
    return { osc: o, depth: g };
  }

  /** Random stepped/ramped modulation — mechanical irregularity. */
  jitter(param, dur, step, lo, hi, smooth = true, at = 0) {
    const t0 = this.t0 + at;
    param.setValueAtTime(lo + (hi - lo) * this.rng(), t0);
    for (let t = step; t <= dur; t += step) {
      const v = lo + (hi - lo) * this.rng();
      if (smooth) param.linearRampToValueAtTime(v, t0 + t);
      else param.setValueAtTime(v, t0 + t);
    }
    return param;
  }

  /** Extend the voice's natural length. */
  mark(t) { if (this.end !== null && t > this.end) this.end = t; return this; }

  /** Declare the voice as running until explicitly stopped. */
  sustain() { this.end = null; return this; }

  start() {
    for (const s of this.sources) {
      const at = this.t0 + s.start;
      try {
        if (s.offset !== undefined) s.node.start(at, s.offset);
        else s.node.start(at);
      } catch (e) { /* already started */ }
      const stopAt = s.stop !== null && s.stop !== undefined
        ? this.t0 + s.stop
        : (this.end !== null ? this.t0 + this.end + 0.05 : null);
      if (stopAt !== null) { try { s.node.stop(stopAt); } catch (e) { /* ignore */ } }
    }
  }

  /** Stop everything at `when`, after fading the voice out over `fade`. */
  stopAt(when, fade = 0.25) {
    const g = this.out.gain;
    try {
      g.cancelScheduledValues(when);
      g.setValueAtTime(Math.max(FLOOR, g.value), when);
      g.exponentialRampToValueAtTime(FLOOR, when + fade);
      g.setValueAtTime(0, when + fade + 0.001);
    } catch (e) { /* ignore */ }
    for (const s of this.sources) {
      try { s.node.stop(when + fade + 0.02); } catch (e) { /* ignore */ }
    }
    return when + fade + 0.05;
  }

  teardown() {
    for (const n of this.nodes) { try { n.disconnect(); } catch (e) { /* ignore */ } }
    this.nodes.length = 0;
    this.sources.length = 0;
  }
}
