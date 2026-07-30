// Procedural alien glyph set — original constructed forms, not derived from
// any existing franchise's symbol art. Each glyph is a deterministic
// arrangement of chords/arcs inside a unit circle plus a small "star field"
// of dots, which reads as an astronomic coordinate mark.
//
// Shared contract: the ring and the dialling console both render from here so
// the symbol the player picks is visibly the symbol that locks on the ring.

import { makeRNG, TAU } from './rng.js';

export const GLYPH_COUNT = 39;

/** Build one glyph description. Pure function of index. */
function buildGlyph(index) {
  const rng = makeRNG(0x9e3779b9 ^ (index * 2654435761));
  const strokes = [];
  const dots = [];

  // --- primary chord structure: 2..4 chords across a unit circle ---
  const nChords = 2 + Math.floor(rng() * 3);
  const used = [];
  for (let i = 0; i < nChords; i++) {
    let a0, a1, tries = 0;
    do {
      a0 = Math.floor(rng() * 12) / 12 * TAU;
      a1 = Math.floor(rng() * 12) / 12 * TAU;
      tries++;
    } while (
      tries < 12 &&
      (Math.abs(a0 - a1) < 0.5 ||
        used.some((u) => Math.abs(u[0] - a0) < 0.2 && Math.abs(u[1] - a1) < 0.2))
    );
    used.push([a0, a1]);
    strokes.push({
      type: 'line',
      pts: [
        [Math.cos(a0), Math.sin(a0)],
        [Math.cos(a1), Math.sin(a1)],
      ],
      w: 1,
    });
  }

  // --- an arc segment riding the rim ---
  if (rng() < 0.75) {
    const start = rng() * TAU;
    const sweep = (0.25 + rng() * 0.55) * TAU * (rng() < 0.5 ? -1 : 1);
    strokes.push({ type: 'arc', r: 1.0, start, sweep, w: 0.85 });
  }

  // --- an inner ring or partial ring ---
  if (rng() < 0.55) {
    const r = 0.28 + rng() * 0.34;
    const start = rng() * TAU;
    const sweep = rng() < 0.45 ? TAU : (0.4 + rng() * 0.5) * TAU;
    strokes.push({ type: 'arc', r, start, sweep, w: 0.7 });
  }

  // --- radial tick marks ---
  const nTicks = Math.floor(rng() * 3);
  for (let i = 0; i < nTicks; i++) {
    const a = Math.floor(rng() * 16) / 16 * TAU;
    const r0 = 0.55 + rng() * 0.2;
    strokes.push({
      type: 'line',
      pts: [
        [Math.cos(a) * r0, Math.sin(a) * r0],
        [Math.cos(a) * 1.0, Math.sin(a) * 1.0],
      ],
      w: 0.75,
    });
  }

  // --- a central mark: dot, cross, or triangle ---
  const centre = rng();
  if (centre < 0.3) {
    dots.push([0, 0, 0.13]);
  } else if (centre < 0.55) {
    const a = rng() * TAU;
    const r = 0.22;
    strokes.push({ type: 'line', pts: [[Math.cos(a) * r, Math.sin(a) * r], [-Math.cos(a) * r, -Math.sin(a) * r]], w: 0.9 });
    strokes.push({ type: 'line', pts: [[-Math.sin(a) * r, Math.cos(a) * r], [Math.sin(a) * r, -Math.cos(a) * r]], w: 0.9 });
  } else if (centre < 0.72) {
    const a = rng() * TAU;
    const r = 0.3;
    const p = [];
    for (let i = 0; i < 3; i++) p.push([Math.cos(a + (i / 3) * TAU) * r, Math.sin(a + (i / 3) * TAU) * r]);
    p.push(p[0]);
    strokes.push({ type: 'poly', pts: p, w: 0.8 });
  }

  // --- constellation dots ---
  const nDots = 1 + Math.floor(rng() * 3);
  for (let i = 0; i < nDots; i++) {
    const a = rng() * TAU;
    const r = 0.35 + rng() * 0.6;
    dots.push([Math.cos(a) * r, Math.sin(a) * r, 0.07 + rng() * 0.05]);
  }

  return { id: index, strokes, dots };
}

/** All 39 glyphs, built once. */
export const GLYPHS = Array.from({ length: GLYPH_COUNT }, (_, i) => buildGlyph(i));

/** Glyph 0 is the "origin" mark — the point-of-origin symbol for this facility. */
export const ORIGIN_GLYPH = 0;

/**
 * Draw a glyph into a 2D canvas context.
 * Draws centred at (cx,cy) with radius r, in the current strokeStyle/fillStyle.
 */
export function drawGlyph(ctx, glyph, cx, cy, r, lineWidth = 0.08) {
  const lw = r * lineWidth;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (const s of glyph.strokes) {
    ctx.lineWidth = lw * (s.w || 1);
    ctx.beginPath();
    if (s.type === 'line') {
      ctx.moveTo(cx + s.pts[0][0] * r, cy + s.pts[0][1] * r);
      ctx.lineTo(cx + s.pts[1][0] * r, cy + s.pts[1][1] * r);
    } else if (s.type === 'poly') {
      ctx.moveTo(cx + s.pts[0][0] * r, cy + s.pts[0][1] * r);
      for (let i = 1; i < s.pts.length; i++) ctx.lineTo(cx + s.pts[i][0] * r, cy + s.pts[i][1] * r);
    } else if (s.type === 'arc') {
      const a0 = s.start;
      const a1 = s.start + s.sweep;
      ctx.arc(cx, cy, s.r * r, Math.min(a0, a1), Math.max(a0, a1));
    }
    ctx.stroke();
  }
  for (const d of glyph.dots) {
    ctx.beginPath();
    ctx.arc(cx + d[0] * r, cy + d[1] * r, d[2] * r, 0, TAU);
    ctx.fill();
  }
}

/**
 * Render a single glyph to an offscreen canvas.
 * @returns HTMLCanvasElement with white glyph on transparent background.
 */
export function glyphCanvas(id, size = 128, opts = {}) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const ctx = c.getContext('2d');
  ctx.strokeStyle = opts.color || '#ffffff';
  ctx.fillStyle = opts.color || '#ffffff';
  drawGlyph(ctx, GLYPHS[id % GLYPH_COUNT], size / 2, size / 2, size * 0.36, opts.lineWidth ?? 0.09);
  return c;
}

/**
 * Atlas of all glyphs on an 8x8 grid (39 used).
 * Use glyphUVRect(id) to get {u, v, w, h} in [0,1] atlas space.
 */
export const ATLAS_COLS = 8;
export const ATLAS_ROWS = 8;

export function glyphAtlasCanvas(cell = 128) {
  const c = document.createElement('canvas');
  c.width = ATLAS_COLS * cell;
  c.height = ATLAS_ROWS * cell;
  const ctx = c.getContext('2d');
  ctx.strokeStyle = '#ffffff';
  ctx.fillStyle = '#ffffff';
  for (let i = 0; i < GLYPH_COUNT; i++) {
    const col = i % ATLAS_COLS;
    const row = Math.floor(i / ATLAS_COLS);
    drawGlyph(ctx, GLYPHS[i], (col + 0.5) * cell, (row + 0.5) * cell, cell * 0.36, 0.09);
  }
  return c;
}

export function glyphUVRect(id) {
  const col = id % ATLAS_COLS;
  const row = Math.floor(id / ATLAS_COLS);
  return {
    u: col / ATLAS_COLS,
    v: 1 - (row + 1) / ATLAS_ROWS,
    w: 1 / ATLAS_COLS,
    h: 1 / ATLAS_ROWS,
  };
}

/** Address helpers -------------------------------------------------------- */

/** An address is 6 destination glyphs + the point-of-origin glyph. */
export const ADDRESS_LENGTH = 7;

export function addressToString(addr) {
  return addr.map((g) => g.toString(36).padStart(2, '0')).join('-');
}

export function isValidAddress(addr) {
  if (!Array.isArray(addr) || addr.length !== ADDRESS_LENGTH) return false;
  if (addr[ADDRESS_LENGTH - 1] !== ORIGIN_GLYPH) return false;
  const dest = addr.slice(0, ADDRESS_LENGTH - 1);
  if (dest.some((g) => !Number.isInteger(g) || g < 0 || g >= GLYPH_COUNT)) return false;
  if (dest.includes(ORIGIN_GLYPH)) return false; // origin can only terminate
  return new Set(dest).size === dest.length;    // no repeats
}

/** Deterministically produce a valid random address. */
export function randomAddress(seed) {
  const rng = makeRNG(seed);
  const pool = [];
  for (let i = 1; i < GLYPH_COUNT; i++) pool.push(i);
  rng.shuffle(pool);
  return [...pool.slice(0, ADDRESS_LENGTH - 1), ORIGIN_GLYPH];
}
