// The sound palette. Every entry is a recipe run against a VoiceBuilder —
// oscillators, generated noise, filters, envelopes and saturation only.
//
//   bus   'sfx' | 'ui' | 'ambience'   which sub-bus it plays on
//   gain  nominal level before the bus fader
//   wet   how much of it is sent to the space convolver
//   build(v, opts) fills the voice; leave v.end for one-shots, call
//         v.sustain() for anything that runs until stop()

const TAU = Math.PI * 2;

/** Inharmonic partial sets — struck metal is never a harmonic series. */
const BELL_ALLOY = [1, 2.37, 3.61, 5.13, 6.94, 8.72];
const BELL_ALIEN = [1, 2.76, 4.07, 5.41, 8.93, 11.34];

// ---------------------------------------------------------------------------
// shared layer helpers
// ---------------------------------------------------------------------------

/** A struck-metal ring-out: inharmonic sines over a common decay curve. */
function ringOut(v, base, partials, level, decay, at = 0, spread = 0.02) {
  for (let i = 0; i < partials.length; i++) {
    const det = 1 + (v.rng() * 2 - 1) * spread;
    const f = base * partials[i] * det;
    if (f > 16000) continue;
    const o = v.osc('sine', f, at, at + decay * (1 - i * 0.09) + 0.05);
    const g = v.gain(0);
    // higher partials die first, which is what makes it read as metal
    const d = decay * (1 - i * 0.11);
    v.hit(g.gain, level / (1 + i * 1.35), 0.004, d, at);
    o.connect(g).connect(v.out);
  }
  v.mark(at + decay + 0.1);
}

/** Short filtered noise transient — the basis of every impact and footfall. */
function transient(v, { at = 0, dur = 0.06, attack = 0.001, level = 0.5,
  type = 'bandpass', freq = 2000, q = 1.2, kind = 'white', sweep = null }) {
  const n = v.noise(0.5, kind, at, at + dur + 0.02);
  const f = v.filt(type, freq, q);
  const g = v.gain(0);
  if (sweep) v.env(f.frequency, [[at, freq], [at + dur, sweep]]);
  v.hit(g.gain, level, attack, dur, at);
  v.chain(n, f, g, v.out);
  v.mark(at + dur + 0.02);
  return { filter: f, gain: g };
}

/** Body of an impact: a pitched thud that drops away instantly. */
function thud(v, { at = 0, f0 = 150, f1 = 45, level = 0.5, dur = 0.16 }) {
  const o = v.osc('sine', f0, at, at + dur + 0.05);
  const g = v.gain(0);
  v.env(o.frequency, [[at, f0], [at + dur * 0.6, f1]]);
  v.hit(g.gain, level, 0.002, dur, at);
  o.connect(g).connect(v.out);
  v.mark(at + dur + 0.05);
}

/** Pneumatic release — bright noise with a rising then closing formant. */
function hiss(v, { at = 0, dur = 0.36, level = 0.22, lo = 900, hi = 4200 }) {
  const n = v.noise(1, 'white', at, at + dur + 0.05);
  const hp = v.filt('highpass', lo, 0.8);
  const bp = v.filt('bandpass', hi, 1.1);
  const g = v.gain(0);
  v.env(hp.frequency, [[at, lo], [at + dur * 0.35, lo * 2.6], [at + dur, lo * 0.7]]);
  v.env(bp.frequency, [[at, hi * 0.6], [at + dur * 0.3, hi], [at + dur, hi * 0.45]]);
  v.env(g.gain, [[at, 0], [at + 0.018, level], [at + dur * 0.4, level * 0.55], [at + dur, 0]]);
  v.chain(n, hp, bp, g, v.out);
  v.mark(at + dur + 0.05);
}

/** Heavy rotating machinery: motor fundamental + whine + contact grinding. */
function motorBed(v, { at = 0, dur = 2, f0 = 26, f1 = 92, level = 0.5, sustained = false }) {
  const stop = sustained ? null : at + dur + 0.1;
  const motor = v.osc('sawtooth', f0, at, stop);
  const motor2 = v.osc('sawtooth', f0 * 1.005, at, stop);
  const sub = v.osc('sine', f0 * 0.5, at, stop);
  const whine = v.osc('triangle', f0 * 2.6, at, stop);

  const lp = v.filt('lowpass', 260, 3.2);
  const sat = v.shaper(3.5);
  const g = v.gain(0);
  for (const o of [motor, motor2, sub]) o.connect(lp);
  const whineG = v.gain(0.12);
  whine.connect(whineG).connect(lp);
  v.chain(lp, sat, g, v.out);

  if (!sustained) {
    for (const o of [motor, motor2]) v.env(o.frequency, [[at, f0], [at + dur * 0.85, f1]]);
    v.env(sub.frequency, [[at, f0 * 0.5], [at + dur * 0.85, f1 * 0.5]]);
    v.env(whine.frequency, [[at, f0 * 2.6], [at + dur * 0.85, f1 * 2.9]]);
    v.env(lp.frequency, [[at, 190], [at + dur * 0.9, 1500]]);
    v.env(g.gain, [[at, 0], [at + 0.12, level * 0.55], [at + dur, level]]);
  }
  return { lp, gain: g, motor, motor2, sub, whine };
}

/** Metal-on-metal grinding: bandpassed noise with irregular formant motion. */
function grind(v, { at = 0, dur = 2, level = 0.16, centre = 1400, sustained = false }) {
  const stop = sustained ? null : at + dur + 0.1;
  const n = v.noise(4, 'white', at, stop);
  const bp = v.filt('bandpass', centre, 5.5);
  const bp2 = v.filt('bandpass', centre * 0.42, 3.0);
  const g = v.gain(0);
  v.jitter(bp.frequency, dur, 0.045, centre * 0.5, centre * 1.9, true, at);
  v.jitter(bp2.frequency, dur, 0.11, centre * 0.25, centre * 0.7, true, at);
  const amp = v.gain(1);
  v.jitter(amp.gain, dur, 0.03, 0.25, 1.0, true, at);
  v.chain(n, bp, bp2, amp, g, v.out);
  if (!sustained) v.env(g.gain, [[at, 0], [at + 0.2, level * 0.4], [at + dur * 0.8, level], [at + dur, level * 0.3]]);
  else g.gain.value = level;
  return { gain: g, bp };
}

// ---------------------------------------------------------------------------
// the palette
// ---------------------------------------------------------------------------

export const SOUNDS = {

  // --- UI -----------------------------------------------------------------

  // A sealed relay throwing over: contact strike, plastic body, armature
  // settling a few milliseconds later. Deliberately not a tone.
  ui_click: {
    bus: 'ui', gain: 24.0, wet: 0.06,
    build(v) {
      transient(v, { freq: 2600, q: 2.6, dur: 0.022, level: 0.55, sweep: 1500 });
      transient(v, { at: 0.001, freq: 6200, q: 1.4, dur: 0.008, level: 0.30 });
      thud(v, { f0: 210, f1: 128, level: 0.30, dur: 0.055 });
      // armature bounce
      transient(v, { at: 0.036, freq: 3400, q: 3.2, dur: 0.014, level: 0.16 });
      thud(v, { at: 0.036, f0: 165, f1: 110, level: 0.10, dur: 0.03 });
      v.mark(0.14);
    },
  },

  // Denied: a low, gated buzz with the top rolled off — the sound of a door
  // that is not going to open.
  ui_error: {
    bus: 'ui', gain: 0.6, wet: 0.10,
    build(v) {
      const a = v.osc('sawtooth', 94, 0, 0.5);
      const b = v.osc('sawtooth', 94 * 1.012, 0, 0.5);
      const sub = v.osc('square', 47, 0, 0.5);
      const lp = v.filt('lowpass', 900, 2.4);
      const sat = v.shaper(9);
      const g = v.gain(0);
      for (const o of [a, b, sub]) o.connect(lp);
      v.env(lp.frequency, [[0, 1100], [0.45, 420]]);
      // two bursts with a dead gap — the "rejected" rhythm
      v.env(g.gain, [[0, 0], [0.012, 0.55], [0.13, 0.5], [0.145, 0.0001],
        [0.19, 0.0001], [0.202, 0.55], [0.4, 0.42], [0.46, 0]]);
      v.chain(lp, sat, g, v.out);
      v.mark(0.5);
    },
  },

  // Affirmative: two clean tones a fifth apart with a soft contact tick.
  ui_confirm: {
    bus: 'ui', gain: 1.1, wet: 0.16,
    build(v) {
      const notes = [[0, 523], [0.085, 784]];
      for (const [at, f] of notes) {
        const o = v.osc('triangle', f, at, at + 0.3);
        const o2 = v.osc('sine', f * 2, at, at + 0.22);
        const g = v.gain(0);
        const g2 = v.gain(0);
        v.env(g.gain, [[at, 0], [at + 0.008, 0.34], [at + 0.06, 0.24], [at + 0.24, 0]]);
        v.env(g2.gain, [[at, 0], [at + 0.006, 0.09], [at + 0.13, 0]]);
        o.connect(g).connect(v.out);
        o2.connect(g2).connect(v.out);
      }
      transient(v, { freq: 4200, q: 2, dur: 0.012, level: 0.12 });
      v.mark(0.36);
    },
  },

  // --- ring ---------------------------------------------------------------

  // Something enormous taking up load: motor spinning up under mechanical
  // grinding, with a starting clunk as the drive engages.
  ring_spin_start: {
    bus: 'sfx', gain: 0.85, wet: 0.32,
    build(v) {
      const dur = 1.8;
      transient(v, { freq: 900, q: 1.1, dur: 0.05, level: 0.42, sweep: 260 });
      thud(v, { f0: 190, f1: 44, level: 0.55, dur: 0.22 });
      ringOut(v, 168, BELL_ALLOY, 0.10, 0.6, 0.005, 0.04);
      motorBed(v, { at: 0.03, dur, f0: 24, f1: 96, level: 0.5 });
      grind(v, { at: 0.06, dur: dur - 0.06, level: 0.15, centre: 1500 });
      v.mark(dur + 0.15);
    },
  },

  // Sustained rotation. Slow wobble on both filter and level so it never
  // sits still; stop() fades it out.
  ring_spin_loop: {
    bus: 'sfx', gain: 0.30, wet: 0.34, sustained: true, fade: 0.5,
    build(v, opts) {
      v.sustain();
      const speed = opts.rate ?? 1;
      const f0 = 62 * speed;
      const bed = motorBed(v, { f0, sustained: true, level: 0.5 });
      bed.lp.frequency.value = 420;
      bed.gain.gain.value = 0.0001;
      v.env(bed.gain.gain, [[0, 0.0001], [0.6, 0.5]]);
      // long, lazy filter and pitch drift — the machine is not perfectly true
      v.lfo(bed.lp.frequency, 0.23, 150);
      v.lfo(bed.motor.detune, 0.17, 22);
      v.lfo(bed.motor2.detune, 0.11, 30);
      v.lfo(bed.whine.detune, 0.31, 45);

      const g = grind(v, { level: 0.075, centre: 900, sustained: true });
      g.gain.gain.value = 0.0001;
      v.env(g.gain.gain, [[0, 0.0001], [0.7, 0.075]]);
      v.lfo(g.gain.gain, 0.13, 0.03);

      // deep rumble bed
      const n = v.noise(4, 'brown');
      const lp = v.filt('lowpass', 150, 1.6);
      const ng = v.gain(0.0001);
      v.env(ng.gain, [[0, 0.0001], [0.8, 0.34]]);
      v.lfo(ng.gain, 0.09, 0.12);
      v.lfo(lp.frequency, 0.07, 60);
      v.chain(n, lp, ng, v.out);
    },
  },

  // Deceleration and a settling clunk as the band comes to rest.
  ring_spin_stop: {
    bus: 'sfx', gain: 0.8, wet: 0.34,
    build(v) {
      const dur = 1.0;
      const motor = v.osc('sawtooth', 92, 0, dur + 0.1);
      const motor2 = v.osc('sawtooth', 92 * 1.006, 0, dur + 0.1);
      const whine = v.osc('triangle', 250, 0, dur + 0.1);
      const lp = v.filt('lowpass', 1400, 3.0);
      const sat = v.shaper(3);
      const g = v.gain(0.0001);
      for (const o of [motor, motor2]) {
        o.connect(lp);
        v.env(o.frequency, [[0, 92], [dur, 17]]);
      }
      const wg = v.gain(0.1);
      whine.connect(wg).connect(lp);
      v.env(whine.frequency, [[0, 250], [dur, 38]]);
      v.env(lp.frequency, [[0, 1400], [dur, 180]]);
      v.env(g.gain, [[0, 0.45], [dur * 0.8, 0.30], [dur + 0.05, 0]]);
      v.chain(lp, sat, g, v.out);

      grind(v, { dur: dur * 0.9, level: 0.10, centre: 1100 });

      // settling clunk — the clamps taking the weight
      const at = 0.82;
      transient(v, { at, freq: 760, q: 1.4, dur: 0.05, level: 0.4, sweep: 220 });
      thud(v, { at, f0: 150, f1: 38, level: 0.5, dur: 0.2 });
      ringOut(v, 142, BELL_ALLOY, 0.08, 0.55, at + 0.004, 0.05);
      transient(v, { at: at + 0.09, freq: 1800, q: 4, dur: 0.03, level: 0.10 });
      v.mark(1.6);
    },
  },

  // THE signature sound. Impact → pneumatic release → resonant ring-out, with
  // an energising tone rising underneath. Seeded per call so seven locks in a
  // row are seven slightly different events.
  chevron_lock: {
    bus: 'sfx', gain: 1.0, wet: 0.5,
    build(v, opts) {
      const r = v.rng;
      const idx = opts.index ?? 0;
      // each successive lock sits a little higher and hits a little harder
      const tune = (0.94 + r() * 0.12) * (1 + idx * 0.018);
      const weight = 0.92 + r() * 0.16;

      // 1. the clamp arriving
      transient(v, { freq: 1500 * tune, q: 1.0, dur: 0.035, level: 0.5 * weight, sweep: 320 });
      transient(v, { at: 0.002, freq: 5200, q: 1.6, dur: 0.012, level: 0.22 * weight });
      thud(v, { f0: 230 * tune, f1: 42, level: 0.62 * weight, dur: 0.26 });

      // 2. resonant metal ring-out
      ringOut(v, 396 * tune, BELL_ALLOY, 0.20 * weight, 1.25, 0.006, 0.03);
      ringOut(v, 148 * tune, BELL_ALLOY, 0.11 * weight, 1.6, 0.006, 0.05);

      // 3. pneumatic release, slightly delayed — pressure venting after impact
      hiss(v, { at: 0.045 + r() * 0.02, dur: 0.30 + r() * 0.12, level: 0.20, lo: 1000, hi: 3800 });

      // 4. the energising tone rising underneath
      const up = v.osc('sawtooth', 88 * tune, 0.01, 0.75);
      const up2 = v.osc('sawtooth', 88 * tune * 1.008, 0.01, 0.75);
      const ulp = v.filt('lowpass', 400, 4.5);
      const ug = v.gain(0);
      for (const o of [up, up2]) {
        o.connect(ulp);
        v.env(o.frequency, [[0.01, 88 * tune], [0.55, 232 * tune]]);
      }
      v.env(ulp.frequency, [[0.01, 320], [0.55, 1500], [0.72, 700]]);
      v.env(ug.gain, [[0.01, 0], [0.12, 0.12], [0.5, 0.20], [0.72, 0]]);
      v.chain(ulp, ug, v.out);

      // 5. a high shimmer confirming the glyph ignited
      const sh = v.osc('sine', 2350 * tune, 0.02, 0.6);
      const shg = v.gain(0);
      v.env(shg.gain, [[0.02, 0], [0.05, 0.05], [0.55, 0]]);
      sh.connect(shg).connect(v.out);

      v.mark(1.75);
    },
  },

  // The sequence gives up: a sagging descent and a dead, unreverberant thud.
  dial_fail: {
    bus: 'sfx', gain: 0.8, wet: 0.18,
    build(v) {
      const dur = 0.72;
      const a = v.osc('sawtooth', 270, 0, dur + 0.1);
      const b = v.osc('sawtooth', 268, 0, dur + 0.1);
      const lp = v.filt('lowpass', 1600, 4);
      const sat = v.shaper(5);
      const g = v.gain(0);
      for (const o of [a, b]) { o.connect(lp); v.env(o.frequency, [[0, 270], [dur, 62]]); }
      v.env(lp.frequency, [[0, 1800], [dur, 220]]);
      v.env(g.gain, [[0, 0], [0.03, 0.34], [dur * 0.7, 0.26], [dur + 0.05, 0]]);
      v.chain(lp, sat, g, v.out);
      // slow wobble as it fails
      const trem = v.gain(1);
      v.lfo(trem.gain, 7, 0.22, 'sine', 0, dur);
      g.disconnect();
      v.chain(g, trem, v.out);

      // the dead thud — no ring at all
      const at = 0.66;
      transient(v, { at, freq: 420, q: 0.8, dur: 0.07, level: 0.34, sweep: 140, kind: 'brown' });
      thud(v, { at, f0: 96, f1: 30, level: 0.60, dur: 0.3 });
      v.mark(1.15);
    },
  },

  // --- wormhole -----------------------------------------------------------

  // Formation: a rising whoosh, an explosive unfolding, a sub-bass drop and a
  // long shimmering metallic tail.
  horizon_burst: {
    bus: 'sfx', gain: 0.9, wet: 0.45,
    build(v) {
      const T = 0.85; // moment of formation

      // 1. inrush — noise climbing in pitch and level
      const n1 = v.noise(2, 'white', 0, T + 0.1);
      const bp = v.filt('bandpass', 140, 1.4);
      const g1 = v.gain(0);
      v.env(bp.frequency, [[0, 130], [T, 5200]]);
      v.env(g1.gain, [[0, 0], [T * 0.5, 0.10], [T, 0.34], [T + 0.06, 0]]);
      v.chain(n1, bp, g1, v.out);

      // 2. the burst itself
      const n2 = v.noise(4, 'white', T, T + 2.6);
      const lp = v.filt('lowpass', 9000, 0.9);
      const hp = v.filt('highpass', 90, 0.7);
      const sat = v.shaper(4);
      const g2 = v.gain(0);
      v.env(lp.frequency, [[T, 9000], [T + 0.35, 3000], [T + 2.4, 500]]);
      v.env(g2.gain, [[T, 0], [T + 0.03, 0.5], [T + 0.5, 0.20], [T + 2.4, 0]]);
      v.chain(n2, lp, hp, sat, g2, v.out);

      // 3. sub-bass drop — the floor going out from under the room
      const sub = v.osc('sine', 96, T - 0.05, T + 1.6);
      const sub2 = v.osc('sine', 48, T - 0.05, T + 1.9);
      const sg = v.gain(0);
      v.env(sub.frequency, [[T, 96], [T + 1.1, 27]]);
      v.env(sub2.frequency, [[T, 48], [T + 1.3, 18]]);
      v.env(sg.gain, [[T - 0.05, 0], [T + 0.02, 0.55], [T + 0.9, 0.25], [T + 1.8, 0]]);
      sub.connect(sg); sub2.connect(sg); sg.connect(v.out);

      // 4. the roar — saturated detuned lows under everything
      const r1 = v.osc('sawtooth', 58, T, T + 2.2);
      const r2 = v.osc('sawtooth', 59.4, T, T + 2.2);
      const rlp = v.filt('lowpass', 300, 2.2);
      const rsat = v.shaper(8);
      const rg = v.gain(0);
      r1.connect(rlp); r2.connect(rlp);
      v.env(rlp.frequency, [[T, 900], [T + 0.6, 260], [T + 2.1, 120]]);
      v.env(rg.gain, [[T, 0], [T + 0.06, 0.24], [T + 1.0, 0.13], [T + 2.1, 0]]);
      v.chain(rlp, rsat, rg, v.out);

      // 5. shimmering metallic tail
      ringOut(v, 620, BELL_ALIEN, 0.075, 2.6, T + 0.02, 0.06);
      const sh = v.noise(4, 'white', T, T + 2.8);
      const shbp = v.filt('bandpass', 5200, 3.5);
      const shg = v.gain(0);
      v.lfo(shbp.frequency, 0.6, 1800, 'sine', T, T + 2.8);
      v.env(shg.gain, [[T, 0], [T + 0.15, 0.055], [T + 2.7, 0]]);
      v.chain(sh, shbp, shg, v.out);

      v.mark(3.9);
    },
  },

  // The open pool: layered detuned oscillators, slow filter movement and a
  // liquid burble on top.
  horizon_loop: {
    bus: 'sfx', gain: 0.8, wet: 0.4, sustained: true, fade: 0.8,
    build(v) {
      v.sustain();
      const base = 55;
      const body = v.gain(0.0001);
      const lp = v.filt('lowpass', 620, 3.0);
      v.chain(lp, body, v.out);
      v.env(body.gain, [[0, 0.0001], [1.2, 0.30]]);

      const mults = [1, 1.004, 2, 2.008, 3.01, 4.02];
      for (let i = 0; i < mults.length; i++) {
        const o = v.osc(i < 2 ? 'sawtooth' : 'triangle', base * mults[i]);
        const g = v.gain(0.30 / (1 + i * 0.7));
        o.connect(g).connect(lp);
        v.lfo(o.detune, 0.05 + i * 0.037, 9 + i * 4);
      }
      v.lfo(lp.frequency, 0.13, 340);
      v.lfo(lp.frequency, 0.041, 180);

      // watery burble: a resonant band skittering over noise
      const n = v.noise(4, 'white');
      const bp = v.filt('bandpass', 1200, 9);
      const bg = v.gain(0.0001);
      v.env(bg.gain, [[0, 0.0001], [1.4, 0.055]]);
      v.lfo(bp.frequency, 3.1, 700);
      v.lfo(bp.frequency, 0.29, 500);
      v.lfo(bg.gain, 0.47, 0.03);
      v.chain(n, bp, bg, v.out);

      // faint high shimmer over the surface
      const s1 = v.osc('sine', 1830);
      const s2 = v.osc('sine', 1837);
      const sg = v.gain(0.0001);
      v.env(sg.gain, [[0, 0.0001], [2.0, 0.016]]);
      v.lfo(sg.gain, 0.07, 0.010);
      s1.connect(sg); s2.connect(sg); sg.connect(v.out);
    },
  },

  // Collapse: everything drawn inward, then cut off hard.
  horizon_close: {
    bus: 'sfx', gain: 0.9, wet: 0.35,
    build(v) {
      const T = 0.52; // the snap
      // inward suck — rising filter and pitch, gain swelling into the cut
      const n = v.noise(2, 'white', 0, T + 0.05);
      const bp = v.filt('bandpass', 260, 2.2);
      const g = v.gain(0);
      v.env(bp.frequency, [[0, 260], [T, 6500]]);
      v.env(g.gain, [[0, 0.004], [T * 0.6, 0.12], [T, 0.42], [T + 0.012, 0]]);
      v.chain(n, bp, g, v.out);

      const up = v.osc('sawtooth', 62, 0, T + 0.05);
      const ulp = v.filt('lowpass', 2200, 5);
      const ug = v.gain(0);
      v.env(up.frequency, [[0, 62], [T, 520]]);
      v.env(ulp.frequency, [[0, 400], [T, 3000]]);
      v.env(ug.gain, [[0, 0.004], [T, 0.24], [T + 0.012, 0]]);
      v.chain(up, ulp, ug, v.out);

      // the snap into silence, plus the room's own tail through the send
      transient(v, { at: T, freq: 3000, q: 0.9, dur: 0.02, level: 0.45, sweep: 700 });
      thud(v, { at: T, f0: 180, f1: 46, level: 0.30, dur: 0.10 });
      v.mark(0.95);
    },
  },

  // Passage: whoosh in, muffled void, doppler sweep past, and the return.
  transit: {
    bus: 'sfx', gain: 1.1, wet: 0.3,
    build(v) {
      // 1. whoosh in
      const n1 = v.noise(2, 'white', 0, 0.7);
      const b1 = v.filt('bandpass', 380, 1.0);
      const g1 = v.gain(0);
      v.env(b1.frequency, [[0, 380], [0.45, 3400]]);
      v.env(g1.gain, [[0, 0], [0.06, 0.20], [0.42, 0.32], [0.62, 0]]);
      v.chain(n1, b1, g1, v.out);

      // 2. the muffled void — everything heard through something heavy
      const n2 = v.noise(4, 'brown', 0.4, 1.85);
      const l2 = v.filt('lowpass', 220, 1.2);
      const g2 = v.gain(0);
      v.env(l2.frequency, [[0.4, 300], [1.0, 150], [1.75, 900]]);
      v.env(g2.gain, [[0.4, 0], [0.6, 0.24], [1.5, 0.20], [1.85, 0.05]]);
      v.chain(n2, l2, g2, v.out);
      const drone = v.osc('sine', 42, 0.4, 1.9);
      const dg = v.gain(0);
      v.env(drone.frequency, [[0.4, 42], [1.6, 31]]);
      v.env(dg.gain, [[0.4, 0], [0.7, 0.28], [1.7, 0]]);
      drone.connect(dg).connect(v.out);

      // 3. doppler — something large passing us in the tunnel
      const dop = v.osc('sawtooth', 260, 0.55, 1.75);
      const dop2 = v.osc('sawtooth', 262, 0.55, 1.75);
      const dbp = v.filt('bandpass', 700, 2.2);
      const dgn = v.gain(0);
      for (const o of [dop, dop2]) {
        o.connect(dbp);
        v.env(o.frequency, [[0.55, 240], [1.05, 900], [1.7, 190]]);
      }
      v.env(dbp.frequency, [[0.55, 500], [1.05, 2600], [1.7, 420]]);
      v.env(dgn.gain, [[0.55, 0], [1.0, 0.16], [1.05, 0.16], [1.7, 0]]);
      v.chain(dbp, dgn, v.out);

      // 4. arrival — filter opens up and the world comes back
      const n3 = v.noise(2, 'white', 1.6, 2.6);
      const l3 = v.filt('lowpass', 300, 0.9);
      const g3 = v.gain(0);
      v.env(l3.frequency, [[1.6, 300], [2.1, 7000]]);
      v.env(g3.gain, [[1.6, 0], [2.05, 0.26], [2.55, 0]]);
      v.chain(n3, l3, g3, v.out);
      thud(v, { at: 2.02, f0: 130, f1: 36, level: 0.34, dur: 0.3 });
      ringOut(v, 520, BELL_ALIEN, 0.045, 1.1, 2.03, 0.05);
      v.mark(3.2);
    },
  },

  // --- world --------------------------------------------------------------

  ...footsteps(),

  // Two-tone alarm. opts.loop keeps it running until the handle is stopped.
  klaxon: {
    bus: 'sfx', gain: 0.55, wet: 0.4, sustained: true, fade: 0.35,
    build(v, opts) {
      const loop = opts.loop !== false;
      const cycle = 1.1;
      const total = loop ? (opts.duration ?? 90) : cycle;
      if (loop) v.sustain(); else v.mark(cycle + 0.2);
      const stop = loop ? null : cycle + 0.25;

      const a = v.osc('sawtooth', 440, 0, stop);
      const b = v.osc('sawtooth', 443, 0, stop);
      const horn = v.filt('bandpass', 1050, 2.6);
      const lp = v.filt('lowpass', 2600, 1.2);
      const sat = v.shaper(6);
      const g = v.gain(0);
      a.connect(horn); b.connect(horn);
      v.chain(horn, lp, sat, g, v.out);
      v.lfo(a.detune, 5.5, 9, 'sine', 0, stop);

      // alternate the two pitches and gate each one
      const t0 = v.t0;
      const A = 466, B = 349;
      for (let t = 0, i = 0; t < total; t += cycle / 2, i++) {
        const f = i % 2 ? B : A;
        a.frequency.setValueAtTime(f, t0 + t);
        b.frequency.setValueAtTime(f * 1.006, t0 + t);
        horn.frequency.setValueAtTime(f * 2.3, t0 + t);
        g.gain.setValueAtTime(0.0001, t0 + t);
        g.gain.linearRampToValueAtTime(0.34, t0 + t + 0.05);
        g.gain.setValueAtTime(0.34, t0 + t + cycle / 2 - 0.14);
        g.gain.linearRampToValueAtTime(0.0001, t0 + t + cycle / 2 - 0.02);
      }
    },
  },

  // Bright inharmonic chime — pretty, but the intervals are wrong for Earth.
  artifact_pickup: {
    bus: 'sfx', gain: 1.2, wet: 0.5,
    build(v) {
      ringOut(v, 660, BELL_ALIEN, 0.22, 2.0, 0, 0.012);
      ringOut(v, 990, BELL_ALIEN, 0.09, 1.2, 0.06, 0.02);
      // rising sparkle
      for (const [f0, f1, at] of [[900, 1810, 0.02], [1340, 2690, 0.10]]) {
        const o = v.osc('sine', f0, at, at + 0.5);
        const g = v.gain(0);
        v.env(o.frequency, [[at, f0], [at + 0.3, f1]]);
        v.env(g.gain, [[at, 0], [at + 0.02, 0.075], [at + 0.42, 0]]);
        o.connect(g).connect(v.out);
      }
      // breath of air under it
      const n = v.noise(2, 'white', 0, 0.9);
      const bp = v.filt('bandpass', 4600, 2.4);
      const g = v.gain(0);
      v.env(bp.frequency, [[0, 3000], [0.5, 7000]]);
      v.env(g.gain, [[0, 0], [0.04, 0.05], [0.8, 0]]);
      v.chain(n, bp, g, v.out);
      v.mark(2.4);
    },
  },

  // Quiet mains hum for standing beside energised equipment.
  console_hum: {
    bus: 'sfx', gain: 0.15, wet: 0.12, sustained: true, fade: 0.6,
    build(v) {
      v.sustain();
      const g = v.gain(0.0001);
      v.env(g.gain, [[0, 0.0001], [0.8, 0.36]]);
      g.connect(v.out);
      const parts = [[49.7, 0.5], [99.4, 0.32], [149.1, 0.12], [248.5, 0.045]];
      for (const [f, a] of parts) {
        const o = v.osc(f > 200 ? 'triangle' : 'sine', f);
        const og = v.gain(a);
        o.connect(og).connect(g);
        v.lfo(o.detune, 0.06 + f * 0.0004, 2.5);
      }
      // switching whine and a whisper of electrical hash
      const w = v.osc('sine', 3980);
      const wg = v.gain(0.012);
      w.connect(wg).connect(g);
      v.lfo(wg.gain, 0.19, 0.006);
      const n = v.noise(4, 'white');
      const hp = v.filt('highpass', 2600, 0.7);
      const ng = v.gain(0.012);
      v.chain(n, hp, ng, g);
      v.lfo(g.gain, 0.11, 0.05);
    },
  },
};

// ---------------------------------------------------------------------------
// footsteps — one recipe, three surfaces, randomised per step
// ---------------------------------------------------------------------------

function footsteps() {
  const SURFACES = {
    // grated steel plate: sharp contact plus a real ring
    footstep_metal: {
      gain: 5.6, wet: 0.3,
      build(v) {
        const r = v.rng;
        const p = 0.88 + r() * 0.28;
        const lvl = 0.8 + r() * 0.3;
        transient(v, { freq: 2500 * p, q: 2.2, dur: 0.03, level: 0.36 * lvl, sweep: 1100 * p });
        transient(v, { at: 0.004, freq: 900 * p, q: 1.0, dur: 0.06, level: 0.20 * lvl, kind: 'pink' });
        thud(v, { f0: 150 * p, f1: 62, level: 0.22 * lvl, dur: 0.08 });
        ringOut(v, 690 * p, BELL_ALLOY, 0.055 * lvl, 0.26, 0.004, 0.05);
        v.mark(0.34);
      },
    },
    // poured concrete: dry, sharp, no sustain at all
    footstep_concrete: {
      gain: 5.4, wet: 0.24,
      build(v) {
        const r = v.rng;
        const p = 0.9 + r() * 0.24;
        const lvl = 0.8 + r() * 0.3;
        transient(v, { freq: 1700 * p, q: 1.1, dur: 0.035, level: 0.34 * lvl, sweep: 620 * p });
        transient(v, { at: 0.002, freq: 4200 * p, q: 1.6, dur: 0.012, level: 0.14 * lvl });
        thud(v, { f0: 120 * p, f1: 55, level: 0.22 * lvl, dur: 0.07 });
        v.mark(0.16);
      },
    },
    // loose regolith: soft attack, dull, a little grit trailing off
    footstep_dirt: {
      gain: 7.0, wet: 0.16,
      build(v) {
        const r = v.rng;
        const p = 0.85 + r() * 0.3;
        const lvl = 0.8 + r() * 0.3;
        transient(v, { freq: 800 * p, q: 0.7, dur: 0.075, attack: 0.006,
          level: 0.34 * lvl, type: 'lowpass', kind: 'pink', sweep: 340 * p });
        transient(v, { at: 0.02, freq: 2600 * p, q: 0.9, dur: 0.09, attack: 0.02, level: 0.07 * lvl });
        thud(v, { f0: 92 * p, f1: 46, level: 0.20 * lvl, dur: 0.09 });
        v.mark(0.2);
      },
    },
  };
  const out = {};
  for (const [k, s] of Object.entries(SURFACES)) out[k] = { bus: 'sfx', ...s };
  return out;
}

export const SOUND_KEYS = Object.keys(SOUNDS);
export { TAU };
