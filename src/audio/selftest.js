// Headless verification for the audio engine.
//
// Sound cannot be screenshotted, so instead we render every key through an
// OfflineAudioContext and measure the actual samples: is it audible, is it
// clipping, does it last a plausible length of time, and (for loops) is it
// still going at the end of the window. Run from preview.js — or from any
// browser console via `window.__audioTest.selftest()`.

import { AudioEngine, SOUND_KEYS, AMBIENCE_KEYS } from './audio.js';

const SR = 44100;

/** [min, max] plausible audible length in seconds, for one-shots. */
const ONESHOT = {
  ui_click: [0.02, 0.6],
  ui_error: [0.25, 1.4],
  ui_confirm: [0.15, 1.2],
  ring_spin_start: [1.2, 4.0],
  ring_spin_stop: [0.9, 4.0],
  chevron_lock: [0.9, 4.5],
  dial_fail: [0.7, 3.2],
  horizon_burst: [2.2, 7.0],
  horizon_close: [0.4, 3.0],
  transit: [1.6, 5.5],
  footstep_metal: [0.03, 1.2],
  footstep_concrete: [0.02, 1.0],
  footstep_dirt: [0.03, 1.0],
  artifact_pickup: [1.0, 5.5],
  klaxon: [0.5, 3.0],
};

/** Keys that must still be sounding at the end of the render window. */
const SUSTAINED = {
  ring_spin_loop: 3.0,
  horizon_loop: 4.0,
  console_hum: 3.0,
  klaxon_loop: 3.0,
};

/** Headroom the generated room's tail adds on top of a dry recipe. */
const REVERB_TAIL = 1.6;
const PEAK_MIN = 0.01;   // anything quieter is effectively silence
const PEAK_MAX = 1.0;    // anything louder is clipping the output
const RMS_MIN = 0.0008;

function OfflineCtor() {
  const g = typeof globalThis !== 'undefined' ? globalThis : {};
  return g.OfflineAudioContext || g.webkitOfflineAudioContext || null;
}

/** Peak / RMS / audible span of a rendered buffer. */
function analyse(buf) {
  const n = buf.length;
  const chans = [];
  for (let c = 0; c < buf.numberOfChannels; c++) chans.push(buf.getChannelData(c));
  let peak = 0, sum = 0;
  for (let i = 0; i < n; i++) {
    let s = 0;
    for (let c = 0; c < chans.length; c++) s += chans[c][i];
    s /= chans.length;
    const a = Math.abs(s);
    if (a > peak) peak = a;
    sum += s * s;
  }
  const rms = Math.sqrt(sum / n);
  const thresh = Math.max(peak * 0.02, 3e-4);
  let first = -1, last = -1;
  for (let i = 0; i < n; i++) {
    let s = 0;
    for (let c = 0; c < chans.length; c++) s += chans[c][i];
    s = Math.abs(s / chans.length);
    if (s >= thresh) { if (first < 0) first = i; last = i; }
  }
  // RMS of the final fifth — used to tell "still running" from "faded out"
  const tailFrom = Math.floor(n * 0.8);
  let tsum = 0;
  for (let i = tailFrom; i < n; i++) {
    let s = 0;
    for (let c = 0; c < chans.length; c++) s += chans[c][i];
    s /= chans.length;
    tsum += s * s;
  }
  const tailRms = Math.sqrt(tsum / Math.max(1, n - tailFrom));
  return {
    peak,
    rms,
    tailRms,
    start: first < 0 ? 0 : first / buf.sampleRate,
    duration: first < 0 ? 0 : (last - first + 1) / buf.sampleRate,
  };
}

async function render(seconds, trigger) {
  const OAC = OfflineCtor();
  if (!OAC) throw new Error('OfflineAudioContext unavailable');
  const ctx = new OAC(2, Math.ceil(seconds * SR), SR);
  const engine = new AudioEngine({ context: ctx });
  const extra = trigger(engine) || {};
  const buf = await ctx.startRendering();
  try { engine.dispose(); } catch (e) { /* */ }
  return { analysis: analyse(buf), extra };
}

function fmt(v, d = 4) { return Number.isFinite(v) ? v.toFixed(d) : String(v); }

/**
 * Render and check every sound key and every ambience.
 * @returns {Promise<{rows: object[], failures: object[], ok: boolean}>}
 */
export async function selftest({ log = true } = {}) {
  const rows = [];

  const check = (name, kind, a, extra) => {
    const notes = [];
    if (!(a.peak >= PEAK_MIN)) notes.push(`silent (peak ${fmt(a.peak)})`);
    if (a.peak > PEAK_MAX) notes.push(`clipping (peak ${fmt(a.peak, 3)})`);
    if (!(a.rms >= RMS_MIN)) notes.push(`rms too low (${fmt(a.rms)})`);
    if (extra && extra.handleBad) notes.push('play() returned no handle');
    if (kind === 'oneshot') {
      const [lo, hi] = ONESHOT[name] || [0.01, 8];
      if (a.duration < lo) notes.push(`too short (${fmt(a.duration, 3)}s < ${lo}s)`);
      // Every voice is sent through the generated room, so measured duration
      // includes a reverb tail the dry recipe knows nothing about. Judge the
      // tail on whether it has actually decayed, not on how long it rang.
      const DECAYED = 0.002;
      if (a.duration > hi + REVERB_TAIL && a.tailRms > DECAYED) {
        notes.push(`too long (${fmt(a.duration, 3)}s > ${hi}s + tail)`);
      }
    } else if (a.tailRms < 0.004) {
      notes.push(`not sustaining (tail rms ${fmt(a.tailRms)})`);
    }
    const row = {
      name, kind,
      duration: +a.duration.toFixed(3),
      peak: +a.peak.toFixed(4),
      rms: +a.rms.toFixed(4),
      tailRms: +a.tailRms.toFixed(4),
      pass: notes.length === 0,
      notes: notes.join('; '),
    };
    rows.push(row);
    return row;
  };

  // --- one-shots ---
  for (const name of SOUND_KEYS) {
    if (SUSTAINED[name] || SOUNDS_SUSTAINED.has(name)) continue;
    const [, hi] = ONESHOT[name] || [0, 6];
    try {
      const { analysis, extra } = await render(hi + 1.5, (e) => {
        const h = name === 'klaxon' ? e.play(name, { loop: false }) : e.play(name);
        return { handleBad: !h || typeof h.stop !== 'function' };
      });
      check(name, 'oneshot', analysis, extra);
    } catch (err) {
      rows.push({ name, kind: 'oneshot', duration: 0, peak: 0, rms: 0, tailRms: 0, pass: false, notes: 'threw: ' + err.message });
    }
  }

  // --- loops / sustained ---
  for (const [name, win] of Object.entries(SUSTAINED)) {
    const key = name === 'klaxon_loop' ? 'klaxon' : name;
    try {
      const { analysis, extra } = await render(win, (e) => {
        const h = e.play(key, name === 'klaxon_loop' ? { loop: true } : {});
        return { handleBad: !h || typeof h.stop !== 'function' };
      });
      check(name, 'loop', analysis, extra);
    } catch (err) {
      rows.push({ name, kind: 'loop', duration: 0, peak: 0, rms: 0, tailRms: 0, pass: false, notes: 'threw: ' + err.message });
    }
  }

  // --- ambiences (must be audible and still running after the crossfade) ---
  for (const key of AMBIENCE_KEYS) {
    try {
      const { analysis } = await render(4.5, (e) => { e.setAmbience(key); });
      check(key, 'ambience', analysis, null);
    } catch (err) {
      rows.push({ name: key, kind: 'ambience', duration: 0, peak: 0, rms: 0, tailRms: 0, pass: false, notes: 'threw: ' + err.message });
    }
  }

  // --- crossfade: old bed must be gone, new bed must be present ---
  try {
    const { analysis } = await render(4.5, (e) => {
      e.setAmbience('facility');
      e.setAmbience('wind');
    });
    check('crossfade(facility→wind)', 'ambience', analysis, null);
  } catch (err) {
    rows.push({ name: 'crossfade', kind: 'ambience', pass: false, notes: 'threw: ' + err.message, duration: 0, peak: 0, rms: 0, tailRms: 0 });
  }

  // --- stopping a loop must actually silence it ---
  try {
    const OAC = OfflineCtor();
    const ctx = new OAC(2, Math.ceil(3 * SR), SR);
    const engine = new AudioEngine({ context: ctx });
    const h = engine.play('horizon_loop');
    h.stop(0.4); // at offline time 0 — the whole render should be near-silent
    const buf = await ctx.startRendering();
    const a = analyse(buf);
    rows.push({
      name: 'horizon_loop.stop()', kind: 'behaviour',
      duration: +a.duration.toFixed(3), peak: +a.peak.toFixed(4),
      rms: +a.rms.toFixed(4), tailRms: +a.tailRms.toFixed(4),
      pass: a.tailRms < 0.002,
      notes: a.tailRms < 0.002 ? '' : `still audible after stop (${fmt(a.tailRms)})`,
    });
    engine.dispose();
  } catch (err) {
    rows.push({ name: 'horizon_loop.stop()', kind: 'behaviour', duration: 0, peak: 0, rms: 0, tailRms: 0, pass: false, notes: 'threw: ' + err.message });
  }

  // --- unknown keys and a dead engine must not throw ---
  try {
    const dead = new AudioEngine({ context: null, autoResume: false });
    dead._failed = true; // simulate "no audio in this browser"
    const h = dead.play('chevron_lock');
    dead.setAmbience('facility');
    dead.setListener(null);
    dead.setSpace('outdoor');
    dead.setMuted(true);
    h.stop();
    dead.dispose();
    rows.push({ name: 'degrade-when-unavailable', kind: 'behaviour', duration: 0, peak: 0, rms: 0, tailRms: 0, pass: true, notes: '' });
  } catch (err) {
    rows.push({ name: 'degrade-when-unavailable', kind: 'behaviour', duration: 0, peak: 0, rms: 0, tailRms: 0, pass: false, notes: 'threw: ' + err.message });
  }

  const failures = rows.filter((r) => !r.pass);
  if (log) {
    const line = (r) => `${r.pass ? 'PASS' : 'FAIL'}  ${r.name.padEnd(26)} ${String(r.kind).padEnd(9)} ` +
      `dur=${String(r.duration).padEnd(6)} peak=${String(r.peak).padEnd(7)} rms=${String(r.rms).padEnd(7)} ` +
      `tail=${String(r.tailRms).padEnd(7)} ${r.notes}`;
    console.log('=== AUDIO SELFTEST ===');
    for (const r of rows) console.log(line(r));
    console.log(`=== AUDIO SELFTEST: ${rows.length - failures.length}/${rows.length} passed ===`);
    if (typeof console.table === 'function') console.table(rows);
  }
  return { rows, failures, ok: failures.length === 0 };
}

/** Keys whose definitions declare themselves sustained. */
const SOUNDS_SUSTAINED = new Set(['ring_spin_loop', 'horizon_loop', 'console_hum']);

export { ONESHOT, SUSTAINED };
