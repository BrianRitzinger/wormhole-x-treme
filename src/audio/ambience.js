// Ambient beds. Each one is a sustained voice plus an optional list of
// sporadic events (a far-off clank, a drip, a call) that the engine schedules
// on random intervals while that bed is the active ambience.
//
//   build(v)   fills the sustained layer; must call v.sustain()
//   events     [{ min, max, wet, fire(v) }] — fire() builds a one-shot voice
//              on the same ambience bus.

const A = (o) => o;

export const AMBIENCES = {

  // Deep under a mountain: room tone, HVAC, transformers, and the building
  // occasionally settling somewhere a long way off.
  facility: A({
    gain: 0.9, wet: 0.45,
    build(v) {
      v.sustain();
      // room tone / rock pressure
      const n = v.noise(4, 'brown');
      const lp = v.filt('lowpass', 105, 1.0);
      const ng = v.gain(0.0001);
      v.env(ng.gain, [[0, 0.0001], [2.0, 0.55]]);
      v.lfo(lp.frequency, 0.037, 35);
      v.chain(n, lp, ng, v.out);

      // HVAC — a band of moving air with slow breathing
      const h = v.noise(4, 'pink');
      const hbp = v.filt('bandpass', 260, 0.7);
      const hg = v.gain(0.0001);
      v.env(hg.gain, [[0, 0.0001], [2.5, 0.11]]);
      v.lfo(hbp.frequency, 0.023, 110);
      v.lfo(hg.gain, 0.031, 0.045);
      v.chain(h, hbp, hg, v.out);

      // distant plant machinery under the floor
      const m1 = v.osc('sawtooth', 37);
      const m2 = v.osc('sawtooth', 37.6);
      const mlp = v.filt('lowpass', 95, 3.5);
      const mg = v.gain(0.0001);
      m1.connect(mlp); m2.connect(mlp);
      v.env(mg.gain, [[0, 0.0001], [3.0, 0.10]]);
      v.lfo(mg.gain, 0.081, 0.035);
      v.lfo(mlp.frequency, 0.017, 25);
      v.chain(mlp, mg, v.out);

      // mains hum — 50Hz and its odd harmonics, barely there
      const hum = v.gain(0.0001);
      v.env(hum.gain, [[0, 0.0001], [2.0, 0.05]]);
      hum.connect(v.out);
      for (const [f, a] of [[49.8, 1], [99.6, 0.4], [149.4, 0.18]]) {
        const o = v.osc('sine', f);
        const g = v.gain(a);
        o.connect(g).connect(hum);
      }
    },
    events: [
      // something metallic settling several corridors away
      {
        min: 7, max: 21, wet: 0.85,
        fire(v) {
          const r = v.rng;
          const f = 190 + r() * 260;
          const n = v.noise(0.5, 'white', 0, 0.1);
          const bp = v.filt('bandpass', f * 3, 1.4);
          const g = v.gain(0);
          v.hit(g.gain, 0.10, 0.002, 0.06);
          v.chain(n, bp, g, v.out);
          for (let i = 0; i < 4; i++) {
            const o = v.osc('sine', f * [1, 2.41, 3.72, 5.2][i] * (1 + (r() - 0.5) * 0.06), 0, 1.2);
            const og = v.gain(0);
            v.hit(og.gain, 0.075 / (1 + i * 1.4), 0.004, 0.85 - i * 0.12);
            o.connect(og).connect(v.out);
          }
          v.mark(1.4);
        },
      },
      // a pressure door cycling somewhere
      {
        min: 15, max: 40, wet: 0.9,
        fire(v) {
          const n = v.noise(2, 'white', 0, 1.1);
          const bp = v.filt('bandpass', 700, 1.0);
          const g = v.gain(0);
          v.env(bp.frequency, [[0, 500], [0.5, 1100], [1.0, 400]]);
          v.env(g.gain, [[0, 0], [0.25, 0.05], [0.7, 0.045], [1.05, 0]]);
          v.chain(n, bp, g, v.out);
          v.mark(1.2);
        },
      },
    ],
  }),

  // Exterior wind: gusting broadband air with a whistle that finds and loses
  // its resonance as the gust rises and falls.
  wind: A({
    gain: 0.85, wet: 0.2,
    build(v) {
      v.sustain();
      // body of the wind
      const n = v.noise(4, 'pink');
      const bp = v.filt('bandpass', 480, 0.55);
      const lp = v.filt('lowpass', 2600, 0.7);
      const g = v.gain(0.0001);
      v.env(g.gain, [[0, 0.0001], [2.0, 0.30]]);
      // two incommensurate gust rates so the pattern never repeats audibly
      v.lfo(g.gain, 0.071, 0.15);
      v.lfo(g.gain, 0.029, 0.10);
      v.lfo(bp.frequency, 0.071, 320);
      v.lfo(bp.frequency, 0.043, 190);
      v.chain(n, bp, lp, g, v.out);

      // low ground-level rush
      const n2 = v.noise(4, 'brown');
      const l2 = v.filt('lowpass', 190, 1.1);
      const g2 = v.gain(0.0001);
      v.env(g2.gain, [[0, 0.0001], [2.5, 0.34]]);
      v.lfo(g2.gain, 0.037, 0.14);
      v.chain(n2, l2, g2, v.out);

      // the whistle — high-Q band that comes and goes with the gusts
      const n3 = v.noise(4, 'white');
      const w = v.filt('bandpass', 1150, 16);
      const w2 = v.filt('bandpass', 1720, 11);
      const g3 = v.gain(0.0001);
      v.env(g3.gain, [[0, 0.0001], [3.0, 0.055]]);
      v.lfo(g3.gain, 0.053, 0.05);
      v.lfo(g3.gain, 0.017, 0.03);
      v.lfo(w.frequency, 0.061, 380);
      v.lfo(w2.frequency, 0.089, 260);
      v.chain(n3, w, w2, g3, v.out);
    },
  }),

  // A world that is not hostile: slow consonant pads, a drone, and something
  // alive a long way off.
  alien_calm: A({
    gain: 0.45, wet: 0.5,
    build(v) {
      v.sustain();
      // drone
      const d1 = v.osc('sawtooth', 58.3);
      const d2 = v.osc('sawtooth', 58.0);
      const d3 = v.osc('sine', 29.1);
      const dlp = v.filt('lowpass', 240, 2.0);
      const dg = v.gain(0.0001);
      for (const o of [d1, d2, d3]) o.connect(dlp);
      v.env(dg.gain, [[0, 0.0001], [3.0, 0.24]]);
      v.lfo(dlp.frequency, 0.023, 110);
      v.lfo(dg.gain, 0.041, 0.06);
      v.chain(dlp, dg, v.out);

      // sparse pad — a wide, slowly breathing chord
      const pads = [174.6, 261.6, 392.0, 523.3];
      for (let i = 0; i < pads.length; i++) {
        const o = v.osc('triangle', pads[i]);
        const o2 = v.osc('sine', pads[i] * 1.003);
        const f = v.filt('lowpass', 900 + i * 300, 1.2);
        const g = v.gain(0.0001);
        o.connect(f); o2.connect(f);
        v.env(g.gain, [[0, 0.0001], [4.0 + i, 0.030 / (1 + i * 0.4)]]);
        // each pad breathes at its own rate, so they drift in and out
        v.lfo(g.gain, 0.021 + i * 0.013, 0.024 / (1 + i * 0.4));
        v.lfo(o.detune, 0.031 + i * 0.011, 7);
        v.chain(f, g, v.out);
      }
    },
    events: [
      // a distant call — two formants gliding, nothing identifiable
      {
        min: 9, max: 26, wet: 0.9,
        fire(v) {
          const r = v.rng;
          const base = 150 + r() * 220;
          const dur = 0.8 + r() * 1.4;
          const o = v.osc('sawtooth', base, 0, dur + 0.2);
          const f1 = v.filt('bandpass', base * 3.2, 7);
          const f2 = v.filt('bandpass', base * 6.1, 5);
          const g = v.gain(0);
          v.env(o.frequency, [[0, base], [dur * 0.4, base * (1.2 + r() * 0.6)], [dur, base * 0.85]]);
          v.env(f1.frequency, [[0, base * 3.2], [dur * 0.5, base * 4.6], [dur, base * 2.6]]);
          v.env(g.gain, [[0, 0], [dur * 0.25, 0.055], [dur * 0.6, 0.045], [dur, 0]]);
          v.chain(o, f1, f2, g, v.out);
          v.mark(dur + 0.3);
        },
      },
    ],
  }),

  // A world that is: beating dissonant lows, irregular clicks and groans, and
  // a shimmer up top that never quite resolves.
  alien_eerie: A({
    gain: 0.85, wet: 0.55,
    build(v) {
      v.sustain();
      // three lows a semitone-ish apart — the beating is the point
      const lows = [41.0, 43.6, 58.2, 61.4];
      const llp = v.filt('lowpass', 200, 2.6);
      const lg = v.gain(0.0001);
      for (let i = 0; i < lows.length; i++) {
        const o = v.osc(i % 2 ? 'sawtooth' : 'triangle', lows[i]);
        const g = v.gain(0.5 / (1 + i * 0.3));
        o.connect(g).connect(llp);
        v.lfo(o.detune, 0.013 + i * 0.009, 14);
      }
      v.env(lg.gain, [[0, 0.0001], [3.0, 0.30]]);
      v.lfo(llp.frequency, 0.019, 90);
      v.lfo(lg.gain, 0.027, 0.07);
      v.chain(llp, lg, v.out);

      // unstable high shimmer
      const n = v.noise(4, 'white');
      const bp = v.filt('bandpass', 6400, 9);
      const bp2 = v.filt('bandpass', 9100, 6);
      const sg = v.gain(0.0001);
      v.env(sg.gain, [[0, 0.0001], [4.0, 0.030]]);
      v.lfo(bp.frequency, 0.067, 2200);
      v.lfo(bp2.frequency, 0.113, 1500);
      v.lfo(sg.gain, 0.043, 0.022);
      v.chain(n, bp, bp2, sg, v.out);

      const s1 = v.osc('sine', 3110);
      const s2 = v.osc('sine', 3121);
      const s1g = v.gain(0.0001);
      v.env(s1g.gain, [[0, 0.0001], [5.0, 0.012]]);
      v.lfo(s1g.gain, 0.029, 0.008);
      s1.connect(s1g); s2.connect(s1g); s1g.connect(v.out);
    },
    events: [
      // irregular ticking — something structural, or something chewing
      {
        min: 2.2, max: 7, wet: 0.7,
        fire(v) {
          const r = v.rng;
          const count = 1 + Math.floor(r() * 4);
          let t = 0;
          for (let i = 0; i < count; i++) {
            const n = v.noise(0.5, 'white', t, t + 0.03);
            const bp = v.filt('bandpass', 1400 + r() * 3600, 5 + r() * 6);
            const g = v.gain(0);
            v.hit(g.gain, 0.05 + r() * 0.05, 0.001, 0.018, t);
            v.chain(n, bp, g, v.out);
            t += 0.04 + r() * 0.16;
          }
          v.mark(t + 0.2);
        },
      },
      // a groan — something under tension letting go slowly
      {
        min: 11, max: 30, wet: 0.85,
        fire(v) {
          const r = v.rng;
          const dur = 1.6 + r() * 2.2;
          const base = 48 + r() * 40;
          const o = v.osc('sawtooth', base, 0, dur + 0.3);
          const f = v.filt('bandpass', base * 5, 12);
          const sat = v.shaper(4);
          const g = v.gain(0);
          v.env(o.frequency, [[0, base], [dur, base * (0.6 + r() * 0.35)]]);
          v.jitter(f.frequency, dur, 0.19, base * 3, base * 9, true);
          v.env(g.gain, [[0, 0], [dur * 0.3, 0.08], [dur * 0.7, 0.06], [dur, 0]]);
          v.chain(o, f, sat, g, v.out);
          v.mark(dur + 0.4);
        },
      },
    ],
  }),

  // Enclosed volume: almost no air movement, and water finding its way down.
  cave: A({
    gain: 0.85, wet: 0.8,
    build(v) {
      v.sustain();
      const n = v.noise(4, 'brown');
      const lp = v.filt('lowpass', 130, 1.1);
      const g = v.gain(0.0001);
      v.env(g.gain, [[0, 0.0001], [2.5, 0.40]]);
      v.lfo(g.gain, 0.019, 0.10);
      v.lfo(lp.frequency, 0.029, 45);
      v.chain(n, lp, g, v.out);

      // the faint hollow resonance of a big enclosed space
      const n2 = v.noise(4, 'pink');
      const bp = v.filt('bandpass', 210, 4.5);
      const g2 = v.gain(0.0001);
      v.env(g2.gain, [[0, 0.0001], [3.5, 0.055]]);
      v.lfo(bp.frequency, 0.023, 70);
      v.chain(n2, bp, g2, v.out);
    },
    events: [
      // drips — pitch-dropping sine plus a resonant plink, drenched in the IR
      {
        min: 1.6, max: 6.5, wet: 1.0,
        fire(v) {
          const r = v.rng;
          const f = 900 + r() * 1400;
          const o = v.osc('sine', f * 1.6, 0, 0.2);
          const g = v.gain(0);
          v.env(o.frequency, [[0, f * 1.7], [0.05, f * 0.8]]);
          v.hit(g.gain, 0.10 + r() * 0.06, 0.001, 0.09);
          o.connect(g).connect(v.out);
          const n = v.noise(0.5, 'white', 0, 0.04);
          const bp = v.filt('bandpass', f * 2.4, 8);
          const ng = v.gain(0);
          v.hit(ng.gain, 0.045, 0.001, 0.025);
          v.chain(n, bp, ng, v.out);
          v.mark(0.4);
        },
      },
    ],
  }),
};

export const AMBIENCE_KEYS = Object.keys(AMBIENCES);
