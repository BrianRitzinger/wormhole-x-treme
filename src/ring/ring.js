// The transit ring — the hero prop. Everything here is procedural.
//
// Silhouette, deliberately ours and nobody else's: a nonagonally faceted
// armature of dark patinated bronze, chamfered at every corner so it reads as
// machined planes rather than a turned torus; a deep guide channel cut around
// its inner circumference; a polished rotating band carrying all 39 address
// glyphs in milled pockets; and nine caliper clamps that drive claws inward
// across a visible 32 cm of travel to bite the band's rail.
//
// Seven of the nine clamps fire during a dial. They fire *converging on the
// top clamp* — 1, 8, 2, 7, 3, 6, 0 — so the ring visibly closes its grip from
// the sides inward and the seventh, final lock lands at the crown. The other
// two (4 and 5) sit at the bottom, sunk into the cradle: they are structure,
// not mechanism, and never move.
//
// Layout, ring-local (the ring stands in XY and faces +Z, centre at y = 4.0):
//   aperture      r < 3.20
//   band          3.16 .. 3.86, half-thickness 0.29, glyph pockets at r ≈ 3.48
//   armature      3.74 .. 4.34 (flats) / 4.62 (corners), half-thickness 0.52
//   clamp claws   travel r 4.72 -> 4.40, pads reaching down to r 3.61
//   cradle deck   top face at y 0.80 — flush with the bottom of the aperture
//
// That last line is the whole reason the device reads as a ring rather than an
// arch: the deck the cradle presents is level with the aperture's lower tangent,
// so a world that brings its floor up to `RING_DECK.sill` lets the player walk
// through the entire circle. Everything the cradle carries above that height is
// outboard of the bore.

import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { bus } from '../core/bus.js';
import { clamp, lerp, damp, smoothstep, TAU, makeRNG } from '../core/rng.js';
import { GLYPHS, GLYPH_COUNT, drawGlyph, glyphAtlasCanvas, glyphUVRect } from '../core/glyphs.js';
import { metalPanel, stripes, glowSprite, particleSprite } from '../core/textures.js';

// ---------------------------------------------------------------------------
// Dimensions
// ---------------------------------------------------------------------------
const RING_Y = 4.0;          // aperture centre height, ring-group local
const APERTURE = 3.20;

const BAND_BORE = 3.16;
const BAND_OUT = 3.86;
const BAND_HT = 0.29;        // half thickness
const BAND_RECESS_Z = 0.20;  // glyph pocket floor
const BAND_RECESS_IN = 3.28;
const BAND_RECESS_OUT = 3.68;
const GLYPH_R = 3.48;        // pocket centre radius
const GLYPH_S = 0.20;        // pocket half size

const ARM_IN = 3.74;
const ARM_HT = 0.52;
const ARM_CHAN_R = 3.96;     // channel floor
const ARM_CHAN_HT = 0.32;    // channel half height
const ARM_R_FACE = 4.46;     // circumradius of the front/back face outer edge
const ARM_R_RIM = 4.62;      // circumradius of the outer rim
const FACETS = 9;            // nine flats — one per clamp
const ARM_SEGS = 27;         // 3 samples per flat: chamfer, land, chamfer

const CLAMP_COUNT = 9;
const CLAMP_A0 = Math.PI / 2;                 // clamp 0 sits at the crown
const CLAMP_STEP = TAU / CLAMP_COUNT;
const FACET_PHASE = CLAMP_A0 - CLAMP_STEP / 2; // corners land between clamps

const CLAW_OUT = 4.72;       // retracted carrier radius
const CLAW_IN = 4.40;        // seated carrier radius  (32 cm of travel)

// --- the cradle deck -------------------------------------------------------
const SILL = RING_Y - APERTURE;   // 0.80 — deck top, i.e. the aperture's floor
const DECK_HX = 7.50;             // half width, clear of the clamp housings
const DECK_Z0 = -2.40;
const DECK_Z1 = 1.55;
// Clamps 3 and 6 hang 0.56 m below the aperture's lower tangent. That is
// geometry, not a choice — a deck level with the sill has to make room for
// them, so it carries a machined pocket at each rather than clipping through.
const POCKET_X0 = 2.90, POCKET_X1 = 5.95, POCKET_HZ = 1.35;

/**
 * The threshold the device presents to whatever world it stands in.
 * `sill` is the deck height in ring-local space; the rest is the plate's
 * footprint, so a world can cut its own floor to match.
 */
export const RING_DECK = {
  sill: SILL,
  hx: DECK_HX,
  z0: DECK_Z0,
  z1: DECK_Z1,
  pocket: { x0: POCKET_X0, x1: POCKET_X1, hz: POCKET_HZ },
};

/**
 * Walkable height of the deck at a ring-local (x, z), skirted so a world with
 * no architecture of its own — a planet — can fold it straight into heightAt()
 * and get a mound with an approach ramp out of it for free.
 */
export function ringDeckHeight(x, z) {
  const fx = 1 - smoothstep(DECK_HX - 1.0, DECK_HX + 3.2, Math.abs(x));
  const fz = z >= 0
    ? 1 - smoothstep(DECK_Z1 - 0.4, DECK_Z1 + 6.0, z)      // long approach out front
    : 1 - smoothstep(-DECK_Z0 - 0.4, -DECK_Z0 + 3.4, -z);
  // stops a hair short of the sill so the plate still stands proud of the ground
  return (SILL - 0.08) * fx * fz;
}

/** The seven clamps that engage, in firing order: converge on the crown. */
const ENGAGE_ORDER = [1, 8, 2, 7, 3, 6, 0];

// ---------------------------------------------------------------------------
// Timing — a full dial is ~44 s at speedScale 1
// ---------------------------------------------------------------------------
const SPIN_TIME = [3.1, 3.7, 4.3, 4.9, 5.5, 6.1, 6.9];
const SPIN_TURNS = [2, 2, 3, 3, 4, 4, 5];
const SETTLE_TIME = 0.55;
const LOCK_TIME = 0.26;
const HOLD_TIME = 0.55;
const OVERSHOOT = 0.062;     // radians the band sails past before springing back
const FAST_SCALE = 4.0;

const COL_BODY = 0x241f1a;
const COL_WORN = 0x6b5a44;
const COL_VERDIGRIS = 0x4b6f63;
const COL_INLAY = 0x15181c;
const COL_LOCKED = 0xb8f4ff;
const COL_CLAMP_LIGHT = 0xffd08a;
const COL_STEEL = 0x3a4048;
const COL_ALLOY = 0x7d848c;

// ---------------------------------------------------------------------------
// Geometry helpers
// ---------------------------------------------------------------------------

/**
 * Normalised distance curve for one spin: a trapezoidal velocity profile with
 * a genuine ease-in, a long constant-speed cruise and an ease-out. Integrated
 * once at module load so the band's motion is a real acceleration, not a lerp.
 */
const SPIN_LUT = (() => {
  const N = 256, A = 0.26, B = 0.32;
  const t = new Float32Array(N + 1);
  const ss = (x) => { const c = clamp(x, 0, 1); return c * c * c * (c * (c * 6 - 15) + 10); };
  let acc = 0;
  for (let i = 1; i <= N; i++) {
    const um = (i - 0.5) / N;
    const v = um < A ? ss(um / A) : (um <= 1 - B ? 1 : ss((1 - um) / B));
    acc += v / N;
    t[i] = acc;
  }
  for (let i = 0; i <= N; i++) t[i] /= acc;
  return t;
})();

function spinCurve(u) {
  const x = clamp(u, 0, 1) * 256;
  const i = Math.min(255, x | 0);
  return lerp(SPIN_LUT[i], SPIN_LUT[i + 1], x - i);
}

/** Radial scale of a regular `sides`-gon of circumradius 1, at angle `a`. */
function facetScale(a, sides, phase) {
  const step = TAU / sides;
  let x = (a - phase) % step;
  if (x < 0) x += step;
  return Math.cos(step * 0.5) / Math.cos(x - step * 0.5);
}

/**
 * Sweep a closed cross-section around Z.
 * Profile entries are { r, z, f } — `f` marks a point whose radius is a
 * polygon circumradius rather than a circle radius, which is what turns the
 * outer rim into flat machined planes while the bores stay round.
 * Each profile edge becomes its own vertex strip, so edges stay crisp while
 * the sweep direction shades smoothly.
 */
function sweepClosed(profile, segs, sides, phase, uRep = 6, vScale = 0.9) {
  const n = profile.length;
  const parts = [];
  // cumulative profile arc length for a sane V
  const vAt = [0];
  for (let e = 0; e < n; e++) {
    const a = profile[e], b = profile[(e + 1) % n];
    vAt.push(vAt[e] + Math.hypot(b.r - a.r, b.z - a.z));
  }

  const cols = segs + 1;
  for (let e = 0; e < n; e++) {
    const p0 = profile[e], p1 = profile[(e + 1) % n];
    const pos = new Float32Array(cols * 2 * 3);
    const uv = new Float32Array(cols * 2 * 2);
    let k = 0, k2 = 0;
    for (let i = 0; i < cols; i++) {
      const ang = phase + (i / segs) * TAU;
      const c = Math.cos(ang), s = Math.sin(ang);
      const fs = facetScale(ang, sides, phase);
      const r0 = p0.f ? p0.r * fs : p0.r;
      const r1 = p1.f ? p1.r * fs : p1.r;
      pos[k++] = c * r0; pos[k++] = s * r0; pos[k++] = p0.z;
      pos[k++] = c * r1; pos[k++] = s * r1; pos[k++] = p1.z;
      const u = (i / segs) * uRep;
      uv[k2++] = u; uv[k2++] = vAt[e] * vScale;
      uv[k2++] = u; uv[k2++] = vAt[e + 1] * vScale;
    }
    const idx = new Uint16Array(segs * 6);
    let m = 0;
    for (let i = 0; i < segs; i++) {
      const a = i * 2, b = a + 1, c = a + 2, d = a + 3;
      idx[m++] = a; idx[m++] = c; idx[m++] = b;
      idx[m++] = b; idx[m++] = c; idx[m++] = d;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    g.setIndex(new THREE.BufferAttribute(idx, 1));
    g.computeVertexNormals();
    parts.push(g);
  }
  const merged = mergeGeometries(parts);
  for (const p of parts) p.dispose();
  return merged;
}

const _m = new THREE.Matrix4();
const _e = new THREE.Euler();
const _qq = new THREE.Quaternion();
const _sv = new THREE.Vector3(1, 1, 1);

/** Box placed by centre + optional Euler, ready for merging. */
function box(w, h, d, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0) {
  const g = new THREE.BoxGeometry(w, h, d);
  if (rx || ry || rz) {
    _e.set(rx, ry, rz);
    g.applyMatrix4(_m.makeRotationFromEuler(_e));
  }
  g.translate(x, y, z);
  return g;
}

function cyl(rt, rb, h, seg, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, open = false) {
  const g = new THREE.CylinderGeometry(rt, rb, h, seg, 1, open);
  if (rx || ry || rz) {
    _e.set(rx, ry, rz);
    g.applyMatrix4(_m.makeRotationFromEuler(_e));
  }
  g.translate(x, y, z);
  return g;
}

/** Rotate a geometry about Z (used to plant clamp parts around the ring). */
function aroundZ(g, ang) {
  g.applyMatrix4(_m.makeRotationZ(ang));
  return g;
}

// ---------------------------------------------------------------------------
// Glyph atlases
// ---------------------------------------------------------------------------

/** Soft-bloom companion to the sharp atlas — drawn smaller so blur stays in-cell. */
function glyphGlowAtlasCanvas(cell = 128) {
  const cols = 8, rows = 8;
  const c = document.createElement('canvas');
  c.width = cols * cell;
  c.height = rows * cell;
  const ctx = c.getContext('2d');
  ctx.filter = `blur(${(cell / 128) * 6.5}px)`;
  ctx.strokeStyle = '#ffffff';
  ctx.fillStyle = '#ffffff';
  for (let i = 0; i < GLYPH_COUNT; i++) {
    const col = i % cols, row = Math.floor(i / cols);
    drawGlyph(ctx, GLYPHS[i], (col + 0.5) * cell, (row + 0.5) * cell, cell * 0.3, 0.14);
  }
  ctx.filter = 'none';
  return c;
}

// ---------------------------------------------------------------------------
// Shaders for the glyph inlay + backlight
// ---------------------------------------------------------------------------
const GLYPH_VERT = /* glsl */`
  attribute vec2 aLocal;
  attribute float aGlyph;
  varying vec2 vUv;
  varying vec2 vLocal;
  varying float vGlyph;
  varying vec3 vNrm;
  void main() {
    vUv = uv; vLocal = aLocal; vGlyph = aGlyph;
    vNrm = normalize(normalMatrix * normal);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

// Dark, matte, recessed. Barely catches the light until it is driven.
const INLAY_FRAG = /* glsl */`
  uniform sampler2D uAtlas;
  uniform sampler2D uState;
  uniform vec3 uDark, uHot;
  varying vec2 vUv;
  varying vec2 vLocal;
  varying float vGlyph;
  varying vec3 vNrm;
  void main() {
    float cov = texture2D(uAtlas, vUv).a;
    if (cov < 0.3) discard;
    vec4 st = texture2D(uState, vec2((vGlyph + 0.5) / 64.0, 0.5));
    float lock = st.r;
    float spike = st.g;
    float drive = clamp(lock + spike * 1.8, 0.0, 3.0);
    // a whisper of top-light so an unlit inlay is not a dead black hole
    float lam = 0.35 + 0.65 * max(vNrm.z, 0.0);
    vec3 col = mix(uDark * lam, uHot * (1.1 + 1.9 * drive), clamp(drive, 0.0, 1.0));
    gl_FragColor = vec4(col, 1.0);
  }
`;

// Additive backlight: the blurred stroke plus a soft rectangular pocket bleed,
// so a locked symbol looks lit from behind the metal rather than painted on.
const GLOW_FRAG = /* glsl */`
  uniform sampler2D uGlow;
  uniform sampler2D uState;
  uniform vec3 uHot;
  uniform float uGain;
  varying vec2 vUv;
  varying vec2 vLocal;
  varying float vGlyph;
  void main() {
    vec4 st = texture2D(uState, vec2((vGlyph + 0.5) / 64.0, 0.5));
    float drive = st.r + st.g * 2.2 + st.b * 0.45;
    if (drive < 0.002) discard;
    float g = texture2D(uGlow, vUv).a;
    vec2 d = abs(vLocal - 0.5);
    float pocket = (1.0 - smoothstep(0.24, 0.5, max(d.x, d.y)));
    float amt = g * 1.5 + pocket * 0.30;
    gl_FragColor = vec4(uHot * amt * drive * uGain, 1.0);
  }
`;

// hoisted scratch — update() allocates nothing
const _v3 = new THREE.Vector3();
const _v3b = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _mtx = new THREE.Matrix4();
const _scl = new THREE.Vector3(1, 1, 1);
const _col = new THREE.Color();

export class RingDevice {
  constructor({ rng, audio } = {}) {
    this.rng = rng || makeRNG('ring');
    this.audio = audio || null;
    this.apertureRadius = APERTURE;
    /** aperture centre height in ring-local space — the horizon mounts here */
    this.apertureHeight = RING_Y;
    /** deck the device stands the player on, level with the aperture's floor */
    this.deck = RING_DECK;
    /** playback rate multiplier — 1 is the cinematic 44 s dial */
    this.speedScale = 1;

    this.group = new THREE.Object3D();
    this.group.name = 'ring-device';

    // everything that shudders lives under ringRoot; the cradle does not
    this.ringRoot = new THREE.Object3D();
    this.ringRoot.position.y = RING_Y;
    this.group.add(this.ringRoot);

    this._owned = [];        // geometries/materials/textures we must free

    this._buildMaterials();
    this._buildArmature();
    this._buildBand();
    this._buildGlyphs();
    this._buildClamps();
    this._buildCradle();
    this._buildFx();

    // --- runtime state ---
    this._bandAngle = 0;
    this._phase = 'idle';
    this._pt = 0;
    this._pdur = 0;
    this._idx = 0;
    this._seq = null;
    this._resolve = null;
    this._shake = 0;
    this._lockCount = 0;
    this._flickerAt = 3.5;
    this._flickerGlyph = -1;
    this._flickerT = 0;
    this._spinStart = 0;
    this._spinSweep = 0;
    this._spinTarget = 0;
    this._spinDir = 1;
    this._flashT = 0;
    this._activeClamp = 0;
    this._userScale = 1;
    this._bandVel = 0;
    this._lockFired = false;
    this._t = 0;

    this._clampT = new Float32Array(CLAMP_COUNT);
    this._clampTgt = new Float32Array(CLAMP_COUNT);
    this._clampSeat = new Float32Array(CLAMP_COUNT).fill(99);
    this._clampLit = new Float32Array(CLAMP_COUNT);

    this._syncClamps();
  }

  // -------------------------------------------------------------------------
  // Materials
  // -------------------------------------------------------------------------
  _buildMaterials() {
    const bronze = metalPanel({ size: 256, seed: 41, base: '#4a4038', grid: 3, rivets: false, wear: 0.85, tint: '#8a7358' });
    const polished = metalPanel({ size: 256, seed: 17, base: '#6a5c48', grid: 6, rivets: false, wear: 0.45, tint: '#c8b494' });
    const steel = metalPanel({ size: 256, seed: 63, base: '#59606a', grid: 4, rivets: true, wear: 0.7 });

    const own = (m) => { this._owned.push(m); return m; };

    this.matArm = own(new THREE.MeshStandardMaterial({
      color: COL_BODY, map: bronze.map, normalMap: bronze.normalMap, roughnessMap: bronze.roughnessMap,
      metalness: 0.92, roughness: 0.52, flatShading: true,
    }));
    this.matArm.normalScale.set(0.6, 0.6);

    this.matDetail = own(new THREE.MeshStandardMaterial({
      color: 0x2e271f, map: bronze.map, normalMap: bronze.normalMap,
      metalness: 0.9, roughness: 0.44, flatShading: true,
    }));

    // centuries of rotation have polished the band back toward bare metal
    this.matBand = own(new THREE.MeshStandardMaterial({
      color: COL_WORN, map: polished.map, normalMap: polished.normalMap, roughnessMap: polished.roughnessMap,
      metalness: 0.96, roughness: 0.31,
    }));
    this.matBand.normalScale.set(0.45, 0.45);

    this.matAlloy = own(new THREE.MeshStandardMaterial({
      color: COL_ALLOY, metalness: 0.95, roughness: 0.26,
    }));

    this.matClaw = own(new THREE.MeshStandardMaterial({
      color: 0x352c22, map: bronze.map, normalMap: bronze.normalMap,
      metalness: 0.9, roughness: 0.4, flatShading: true,
    }));

    this.matSteel = own(new THREE.MeshStandardMaterial({
      color: COL_STEEL, map: steel.map, normalMap: steel.normalMap, roughnessMap: steel.roughnessMap,
      metalness: 0.72, roughness: 0.66, flatShading: true,
    }));

    this.matMachine = own(new THREE.MeshStandardMaterial({
      color: 0x4b525b, metalness: 0.85, roughness: 0.42,
    }));

    this.matConduit = own(new THREE.MeshStandardMaterial({
      color: 0x22262c, metalness: 0.4, roughness: 0.85,
    }));

    this.matHazard = own(new THREE.MeshStandardMaterial({
      map: stripes({ a: '#e8b21a', b: '#1b1b1e', count: 10 }), metalness: 0.3, roughness: 0.8,
    }));

    // verdigris breathing in the recesses — heat bleeding out of the machine
    this.matRecess = own(new THREE.MeshBasicMaterial({ color: COL_VERDIGRIS, toneMapped: false }));
    this.matIndicator = own(new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false }));
    this.matStrip = own(new THREE.MeshBasicMaterial({ color: 0x2a4c78, toneMapped: false }));
  }

  // -------------------------------------------------------------------------
  // Outer armature: nine chamfered flats, deep channel around the bore
  // -------------------------------------------------------------------------
  _buildArmature() {
    const profile = [
      { r: ARM_IN, z: ARM_HT },                    // inner lip, front
      { r: ARM_R_FACE, z: ARM_HT, f: 1 },          // front face out to the flats
      { r: ARM_R_RIM, z: ARM_HT * 0.66, f: 1 },    // chamfer onto the rim
      { r: ARM_R_RIM, z: -ARM_HT * 0.66, f: 1 },
      { r: ARM_R_FACE, z: -ARM_HT, f: 1 },
      { r: ARM_IN, z: -ARM_HT },
      { r: ARM_IN, z: -ARM_CHAN_HT },              // back into the channel
      { r: ARM_CHAN_R, z: -ARM_CHAN_HT },
      { r: ARM_CHAN_R, z: ARM_CHAN_HT },           // channel floor
      { r: ARM_IN, z: ARM_CHAN_HT },
    ];
    const g = sweepClosed(profile, ARM_SEGS, FACETS, FACET_PHASE, 9, 1.1);
    this._owned.push(g);
    this.armature = new THREE.Mesh(g, this.matArm);
    this.armature.castShadow = this.armature.receiveShadow = true;
    this.ringRoot.add(this.armature);

    // --- machined surface detail on the two big faces ---
    const parts = [];
    // raised guide rail the clamp feet ride over
    for (const zs of [1, -1]) {
      parts.push(sweepClosed([
        { r: 3.90, z: zs * (ARM_HT + 0.030) },
        { r: 3.90, z: zs * (ARM_HT - 0.030) },
        { r: 4.22, z: zs * (ARM_HT - 0.030) },
        { r: 4.22, z: zs * (ARM_HT + 0.030) },
      ], ARM_SEGS, FACETS, FACET_PHASE, 9, 1.1));
    }
    // bolt studs where each clamp sits, plus corner keystones
    for (let k = 0; k < CLAMP_COUNT; k++) {
      const th = CLAMP_A0 + k * CLAMP_STEP;
      for (const zs of [1, -1]) {
        for (let i = -1; i <= 1; i++) {
          parts.push(aroundZ(cyl(0.075, 0.085, 0.09, 6, i * 0.34, 4.05, zs * (ARM_HT + 0.03), Math.PI / 2, 0, 0), th - Math.PI / 2));
        }
      }
      // keystone wedge on the corner between clamps
      const tc = th + CLAMP_STEP / 2;
      parts.push(aroundZ(box(0.30, 0.16, 1.06, 0, ARM_R_RIM - 0.03, 0), tc - Math.PI / 2));
    }
    const detail = mergeGeometries(parts);
    for (const p of parts) p.dispose();
    this._owned.push(detail);
    const dm = new THREE.Mesh(detail, this.matDetail);
    dm.castShadow = true;
    this.ringRoot.add(dm);

    // the glowing slot where the band meets the armature
    const slot = mergeGeometries([
      new THREE.RingGeometry(3.66, ARM_IN + 0.02, 96).translate(0, 0, BAND_HT + 0.012),
      new THREE.RingGeometry(3.66, ARM_IN + 0.02, 96).rotateY(Math.PI).translate(0, 0, -BAND_HT - 0.012),
    ]);
    this._owned.push(slot);
    this.recessGlow = new THREE.Mesh(slot, this.matRecess);
    this.ringRoot.add(this.recessGlow);
  }

  // -------------------------------------------------------------------------
  // Rotating band
  // -------------------------------------------------------------------------
  _buildBand() {
    this.band = new THREE.Object3D();
    this.ringRoot.add(this.band);

    const profile = [
      { r: BAND_BORE, z: BAND_HT },
      { r: BAND_RECESS_IN - 0.03, z: BAND_HT },
      { r: BAND_RECESS_IN, z: BAND_RECESS_Z },      // chamfer into the pocket
      { r: BAND_RECESS_OUT, z: BAND_RECESS_Z },
      { r: BAND_RECESS_OUT + 0.03, z: BAND_HT },
      { r: BAND_OUT, z: BAND_HT },
      { r: BAND_OUT, z: -BAND_HT },
      { r: BAND_RECESS_OUT + 0.03, z: -BAND_HT },
      { r: BAND_RECESS_OUT, z: -BAND_RECESS_Z },
      { r: BAND_RECESS_IN, z: -BAND_RECESS_Z },
      { r: BAND_RECESS_IN - 0.03, z: -BAND_HT },
      { r: BAND_BORE, z: -BAND_HT },
    ];
    const g = sweepClosed(profile, 78, 1, 0, 26, 1.6);
    this._owned.push(g);
    const body = new THREE.Mesh(g, this.matBand);
    body.castShadow = body.receiveShadow = true;
    this.band.add(body);

    // divider ribs turn the continuous recess into 39 milled pockets
    const ribs = [];
    const cell = TAU / GLYPH_COUNT;
    const rMid = (BAND_RECESS_IN + BAND_RECESS_OUT) / 2;
    const rLen = BAND_RECESS_OUT - BAND_RECESS_IN;
    for (let i = 0; i < GLYPH_COUNT; i++) {
      const a = (i + 0.5) * cell;
      for (const zs of [1, -1]) {
        ribs.push(aroundZ(
          box(0.05, rLen, BAND_HT - BAND_RECESS_Z, 0, rMid, zs * (BAND_HT + BAND_RECESS_Z) / 2),
          a - Math.PI / 2
        ));
      }
      // index notch on the band's outer rail, one per glyph
      ribs.push(aroundZ(box(0.06, 0.10, 0.34, 0, BAND_OUT - 0.02, 0), a - Math.PI / 2));
    }
    const rg = mergeGeometries(ribs);
    for (const r of ribs) r.dispose();
    this._owned.push(rg);
    const ribMesh = new THREE.Mesh(rg, this.matBand);
    ribMesh.castShadow = true;
    this.band.add(ribMesh);
  }

  // -------------------------------------------------------------------------
  // 39 glyph inlays + their backlights (2 draw calls, one merged buffer)
  // -------------------------------------------------------------------------
  _buildGlyphs() {
    const atlasCanvas = glyphAtlasCanvas(128);
    const atlas = new THREE.CanvasTexture(atlasCanvas);
    atlas.anisotropy = 8;
    const glow = new THREE.CanvasTexture(glyphGlowAtlasCanvas(128));
    glow.anisotropy = 4;
    this._owned.push(atlas, glow);

    // per-glyph drive: R steady lock, G ignition spike, B idle flicker
    this._stateData = new Uint8Array(64 * 4);
    this._stateTex = new THREE.DataTexture(this._stateData, 64, 1, THREE.RGBAFormat);
    this._stateTex.magFilter = this._stateTex.minFilter = THREE.NearestFilter;
    this._stateTex.needsUpdate = true;
    this._owned.push(this._stateTex);

    const n = GLYPH_COUNT * 2;
    const pos = new Float32Array(n * 4 * 3);
    const nrm = new Float32Array(n * 4 * 3);
    const uv = new Float32Array(n * 4 * 2);
    const loc = new Float32Array(n * 4 * 2);
    const gid = new Float32Array(n * 4);
    const idx = new Uint16Array(n * 6);
    const cell = TAU / GLYPH_COUNT;
    let vi = 0, ii = 0;

    const push = (x, y, z, nz, u, v, lx, ly, id) => {
      pos[vi * 3] = x; pos[vi * 3 + 1] = y; pos[vi * 3 + 2] = z;
      nrm[vi * 3] = 0; nrm[vi * 3 + 1] = 0; nrm[vi * 3 + 2] = nz;
      uv[vi * 2] = u; uv[vi * 2 + 1] = v;
      loc[vi * 2] = lx; loc[vi * 2 + 1] = ly;
      gid[vi] = id;
      vi++;
    };

    for (let i = 0; i < GLYPH_COUNT; i++) {
      const a = i * cell;
      const ur = [Math.cos(a), Math.sin(a)];              // radial out
      const ut = [-Math.sin(a), Math.cos(a)];             // tangential (ccw)
      const cx = ur[0] * GLYPH_R, cy = ur[1] * GLYPH_R;
      const rect = glyphUVRect(i);
      const s = GLYPH_S;

      for (const face of [1, -1]) {
        const z = face * (BAND_RECESS_Z + 0.006);
        // screen-right is -ut from the front, +ut from the back
        const sx = -face;
        const base = vi;
        const corner = (tx, ty) => {
          const x = cx + ut[0] * (sx * tx * s) + ur[0] * (ty * s);
          const y = cy + ut[1] * (sx * tx * s) + ur[1] * (ty * s);
          return [x, y];
        };
        let p = corner(-1, -1); push(p[0], p[1], z, face, rect.u, rect.v, 0, 0, i);
        p = corner(1, -1); push(p[0], p[1], z, face, rect.u + rect.w, rect.v, 1, 0, i);
        p = corner(1, 1); push(p[0], p[1], z, face, rect.u + rect.w, rect.v + rect.h, 1, 1, i);
        p = corner(-1, 1); push(p[0], p[1], z, face, rect.u, rect.v + rect.h, 0, 1, i);
        idx[ii++] = base; idx[ii++] = base + 1; idx[ii++] = base + 2;
        idx[ii++] = base; idx[ii++] = base + 2; idx[ii++] = base + 3;
      }
    }

    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
    g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    g.setAttribute('aLocal', new THREE.BufferAttribute(loc, 2));
    g.setAttribute('aGlyph', new THREE.BufferAttribute(gid, 1));
    g.setIndex(new THREE.BufferAttribute(idx, 1));
    g.computeBoundingSphere();
    this._owned.push(g);

    this.matInlay = new THREE.ShaderMaterial({
      uniforms: {
        uAtlas: { value: atlas },
        uState: { value: this._stateTex },
        uDark: { value: new THREE.Color(COL_INLAY) },
        uHot: { value: new THREE.Color(COL_LOCKED) },
      },
      vertexShader: GLYPH_VERT,
      fragmentShader: INLAY_FRAG,
    });
    this.matGlow = new THREE.ShaderMaterial({
      uniforms: {
        uGlow: { value: glow },
        uState: { value: this._stateTex },
        uHot: { value: new THREE.Color(COL_LOCKED) },
        uGain: { value: 1.0 },
      },
      vertexShader: GLYPH_VERT,
      fragmentShader: GLOW_FRAG,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -3,
      polygonOffsetUnits: -3,
    });
    this._owned.push(this.matInlay, this.matGlow);

    this.band.add(new THREE.Mesh(g, this.matInlay));
    this.band.add(new THREE.Mesh(g, this.matGlow));
  }

  // -------------------------------------------------------------------------
  // Nine caliper clamps. Static yokes are baked into one mesh; the moving
  // claws, piston rods and indicator lenses are instanced.
  // -------------------------------------------------------------------------
  _buildClamps() {
    // --- static yoke housing, baked at all nine stations ---
    const parts = [];
    for (let k = 0; k < CLAMP_COUNT; k++) {
      const th = CLAMP_A0 + k * CLAMP_STEP;
      const rot = th - Math.PI / 2;
      const P = [];
      // mounting saddle straddling the rim flat
      P.push(box(1.86, 0.30, 1.34, 0, 4.30, 0));
      P.push(box(1.62, 0.22, 1.90, 0, 4.42, 0));
      // two side cheeks the claw slides between
      for (const xs of [1, -1]) {
        P.push(box(0.30, 0.92, 2.02, xs * 0.74, 4.86, 0));
        P.push(box(0.24, 0.44, 1.30, xs * 0.74, 5.34, 0));   // upper cheek taper
      }
      // back plate + spine
      P.push(box(1.78, 0.26, 1.86, 0, 5.28, 0));
      P.push(box(1.10, 0.46, 1.20, 0, 5.50, 0));
      P.push(box(0.62, 0.30, 0.70, 0, 5.74, 0));             // service cap
      // piston sleeves (fixed halves)
      for (const xs of [1, -1]) {
        P.push(cyl(0.155, 0.155, 0.60, 10, xs * 0.36, 5.02, 0, 0, 0, 0));
        P.push(cyl(0.19, 0.19, 0.12, 10, xs * 0.36, 4.74, 0, 0, 0, 0));
      }
      // ribbing on the cheeks so the silhouette has bite
      for (let i = 0; i < 3; i++) {
        P.push(box(1.60, 0.09, 0.16, 0, 4.72 + i * 0.24, 1.03));
        P.push(box(1.60, 0.09, 0.16, 0, 4.72 + i * 0.24, -1.03));
      }
      for (const p of P) parts.push(aroundZ(p, rot));
    }
    const hg = mergeGeometries(parts);
    for (const p of parts) p.dispose();
    this._owned.push(hg);
    this.housings = new THREE.Mesh(hg, this.matArm);
    this.housings.castShadow = this.housings.receiveShadow = true;
    this.ringRoot.add(this.housings);

    // --- moving claw: carrier + two prongs + two pads, +Y is radial out ---
    const clawParts = [
      box(1.14, 0.36, 1.72, 0, 0, 0),                     // carrier block
      box(0.72, 0.20, 1.10, 0, 0.24, 0),                  // rod boss
    ];
    for (const zs of [1, -1]) {
      clawParts.push(box(0.58, 0.52, 0.22, 0, -0.42, zs * 0.91));   // prong arm
      clawParts.push(box(0.56, 0.34, 0.36, 0, -0.56, zs * 0.75));   // pad shoulder
      clawParts.push(box(0.46, 0.18, 0.30, 0, -0.62, zs * 0.71));   // biting foot
    }
    const cg = mergeGeometries(clawParts);
    for (const p of clawParts) p.dispose();
    this._owned.push(cg);
    this.claws = new THREE.InstancedMesh(cg, this.matClaw, CLAMP_COUNT);
    this.claws.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.claws.castShadow = true;
    this.claws.frustumCulled = false;
    this.ringRoot.add(this.claws);

    // --- piston rods: 2 per clamp, stretched between sleeve and carrier ---
    const rod = cyl(0.088, 0.088, 1, 10);
    this._owned.push(rod);
    this.rods = new THREE.InstancedMesh(rod, this.matAlloy, CLAMP_COUNT * 2);
    this.rods.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.rods.frustumCulled = false;
    this.ringRoot.add(this.rods);

    // --- indicator lenses, front and back of every yoke ---
    const lens = box(0.34, 0.34, 0.06);
    this._owned.push(lens);
    this.lenses = new THREE.InstancedMesh(lens, this.matIndicator, CLAMP_COUNT * 2);
    this.lenses.frustumCulled = false;
    this.ringRoot.add(this.lenses);

    // baked constants for the instance updates
    this._clampQ = [];
    this._clampDir = [];
    for (let k = 0; k < CLAMP_COUNT; k++) {
      const th = CLAMP_A0 + k * CLAMP_STEP;
      this._clampQ.push(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), th - Math.PI / 2));
      this._clampDir.push(new THREE.Vector2(Math.cos(th), Math.sin(th)));
    }
    for (let k = 0; k < CLAMP_COUNT; k++) {
      const d = this._clampDir[k];
      for (let s = 0; s < 2; s++) {
        _v3.set(d.x * 4.86, d.y * 4.86, s === 0 ? 1.06 : -1.06);
        _mtx.compose(_v3, this._clampQ[k], _scl);
        this.lenses.setMatrixAt(k * 2 + s, _mtx);
        this.lenses.setColorAt(k * 2 + s, _col.setRGB(0, 0, 0));
      }
    }
    this.lenses.instanceMatrix.needsUpdate = true;
    this.lenses.instanceColor.needsUpdate = true;
  }

  // -------------------------------------------------------------------------
  // Cradle, machinery and cable runs — the human hardware bolted underneath
  //
  // The deck plate's top face is the aperture's floor. Nothing the cradle
  // carries above it comes inside r = 3.2, so the bore is a clear walk-through
  // from sill to crown; the mass that used to fill the bottom of the opening
  // now lives under the plate, where it belongs.
  // -------------------------------------------------------------------------
  _buildCradle() {
    const S = [];
    const D = SILL;
    const zc = (DECK_Z0 + DECK_Z1) / 2, zd = DECK_Z1 - DECK_Z0;
    /** axis-aligned slab from corner to corner, in any order */
    const slab = (x0, x1, z0, z1, y0, y1) => S.push(box(
      Math.abs(x1 - x0), Math.abs(y1 - y0), Math.abs(z1 - z0),
      (x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2,
    ));

    // --- deck plate, laid as bars so each lower side clamp keeps its pocket ---
    slab(-POCKET_X0, POCKET_X0, DECK_Z0, DECK_Z1, 0, D);          // the threshold itself
    for (const xs of [1, -1]) {
      slab(xs * POCKET_X1, xs * DECK_HX, DECK_Z0, DECK_Z1, 0, D);
      slab(xs * POCKET_X0, xs * POCKET_X1, POCKET_HZ, DECK_Z1, 0, D);
      slab(xs * POCKET_X0, xs * POCKET_X1, DECK_Z0, -POCKET_HZ, 0, D);
      slab(xs * POCKET_X0, xs * POCKET_X1, -POCKET_HZ, POCKET_HZ, 0, 0.14);   // pocket floor
      // pocket walls, so the recess reads as machined rather than as a hole
      slab(xs * POCKET_X0, xs * (POCKET_X0 + 0.16), -POCKET_HZ, POCKET_HZ, 0.14, D);
      slab(xs * (POCKET_X1 - 0.16), xs * POCKET_X1, -POCKET_HZ, POCKET_HZ, 0.14, D);
    }
    // chamfered footing under the plate — on open ground this is all you see
    S.push(box(DECK_HX * 2 + 0.55, 0.26, zd + 0.55, 0, 0.13, zc));

    // --- flank buttresses: the only cradle mass above the sill ---------------
    // They stand outboard of the clamp housings (r 5.9) and brace the armature
    // at ~350 / 190 degrees, in the gap between two clamps.
    const TH = -0.175;                                   // 10 deg below horizontal
    const px = Math.cos(TH) * 5.05, py = RING_Y + Math.sin(TH) * 5.05;
    const capY = D + 1.66;                               // top of the plinth cap
    // strut running from the cap up to the pad — solved so it actually lands
    const sdx = px - 6.55, sdy = py - capY;
    const sLen = Math.hypot(sdx, sdy), sAng = Math.atan2(sdy, sdx);
    for (const xs of [1, -1]) {
      S.push(box(1.20, 1.55, 3.90, xs * 6.55, D + 0.78, zc));            // plinth
      S.push(box(1.44, 0.22, 4.15, xs * 6.55, capY - 0.11, zc));         // cap plate
      S.push(box(sLen + 0.45, 0.52, 1.15, xs * (6.55 + sdx / 2), capY + sdy / 2, zc, 0, 0, xs * sAng));
      S.push(box(0.95, 1.35, 1.90, xs * px, py, zc, 0, 0, xs * TH));     // pad seated on the rim
      // stair-step ribs down the outboard face, kept inside the plate
      for (let i = 0; i < 3; i++) {
        S.push(box(0.34, 0.30 + i * 0.22, 3.3 - i * 0.7, xs * (7.28 - i * 0.10), D + 0.15 + i * 0.11, zc));
      }
    }
    // rear machine deck, now standing on the plate rather than filling the bore
    for (const xs of [1, -1]) {
      S.push(box(2.30, 0.70, 1.05, xs * 4.55, D + 0.35, DECK_Z0 + 0.62));
    }
    const sg = mergeGeometries(S);
    for (const s of S) s.dispose();
    this._owned.push(sg);
    const cradle = new THREE.Mesh(sg, this.matSteel);
    cradle.castShadow = cradle.receiveShadow = true;
    this.group.add(cradle);

    // --- machinery: drive drums, gearbox, heat fins ---
    // All of it lives outboard of |x| = 3.2 now. Looking through the aperture
    // you see the far wall, not the back of the machine that opened it.
    const M = [];
    const mz = DECK_Z0 + 0.62;
    for (const xs of [1, -1]) {
      M.push(cyl(0.58, 0.58, 1.40, 16, xs * 4.55, D + 1.02, mz, 0, 0, Math.PI / 2));   // drum
      M.push(cyl(0.64, 0.64, 0.13, 16, xs * 5.25, D + 1.02, mz, 0, 0, Math.PI / 2));
      M.push(cyl(0.64, 0.64, 0.13, 16, xs * 3.85, D + 1.02, mz, 0, 0, Math.PI / 2));
      M.push(box(1.55, 0.85, 0.95, xs * 5.55, D + 1.05, DECK_Z1 - 0.75));              // gearbox
      M.push(cyl(0.26, 0.26, 1.05, 12, xs * 5.55, D + 1.62, DECK_Z1 - 0.75, 0, 0, Math.PI / 2));
      M.push(cyl(0.30, 0.30, 0.85, 12, xs * 6.62, D + 1.98, zc, Math.PI / 2, 0, 0));   // riser
      // heat fins up the inboard face of the buttress plinth
      for (let i = 0; i < 6; i++) {
        M.push(box(0.06, 0.90, 1.30, xs * 5.94, D + 0.95, zc - 0.6 + i * 0.24));
      }
    }
    const mg = mergeGeometries(M);
    for (const m of M) m.dispose();
    this._owned.push(mg);
    const machine = new THREE.Mesh(mg, this.matMachine);
    machine.castShadow = true;
    this.group.add(machine);

    // --- cable conduits sagging between the drums and the plate's rear ---
    // They stay on top of the plate on purpose. A world brings its floor up to
    // the sill, so anything that dives below the deck behind the ring surfaces
    // straight back out of that floor.
    const tubes = [];
    const rng = this.rng;
    for (let i = 0; i < 7; i++) {
      const side = i < 4 ? -1 : 1;
      const x0 = side * (3.9 + (i % 4) * 0.62);
      const pts = [
        new THREE.Vector3(x0, D + 0.62 + rng() * 0.22, mz),
        new THREE.Vector3(x0 * 1.06, D + 0.26 - rng() * 0.14, DECK_Z0 + 1.05),
        new THREE.Vector3(x0 * 1.12, D + 0.40, DECK_Z0 + 0.55),
        new THREE.Vector3(x0 * 1.15 + side * 0.35, D + 0.09, DECK_Z0 + 0.16),
      ];
      const curve = new THREE.CatmullRomCurve3(pts);
      tubes.push(new THREE.TubeGeometry(curve, 18, 0.075 + rng() * 0.05, 6, false));
    }
    // fat armoured trunks running out to the plate's front corners
    for (const xs of [1, -1]) {
      tubes.push(new THREE.TubeGeometry(new THREE.CatmullRomCurve3([
        new THREE.Vector3(xs * 6.62, D + 0.55, zc + 0.9),
        new THREE.Vector3(xs * 6.95, D + 0.22, DECK_Z1 - 0.85),
        new THREE.Vector3(xs * 7.15, D + 0.13, DECK_Z1 - 0.35),
        new THREE.Vector3(xs * 7.28, D + 0.11, DECK_Z1 - 0.08),
      ]), 22, xs > 0 ? 0.19 : 0.16, 8, false));
    }
    const tg = mergeGeometries(tubes);
    for (const t of tubes) t.dispose();
    this._owned.push(tg);
    const conduit = new THREE.Mesh(tg, this.matConduit);
    conduit.castShadow = true;
    this.group.add(conduit);

    // --- hazard banding ---
    // Deliberately no band across the sill: a line under the circle is exactly
    // what made the device read as an arch. The lane is marked down its edges
    // instead, so the walk-through stays visually open.
    const H = [
      box(0.26, 0.03, zd - 0.7, POCKET_X0 - 0.15, D + 0.015, zc),
      box(0.26, 0.03, zd - 0.7, -(POCKET_X0 - 0.15), D + 0.015, zc),
      box(1.00, 0.05, 0.24, 6.55, capY + 0.02, DECK_Z1 - 0.30),
      box(1.00, 0.05, 0.24, -6.55, capY + 0.02, DECK_Z1 - 0.30),
    ];
    const hg = mergeGeometries(H);
    for (const h of H) h.dispose();
    this._owned.push(hg);
    this.group.add(new THREE.Mesh(hg, this.matHazard));

    // --- cool status strips, the counter-key light on the base ---
    const T = [
      // inlaid either side of the walk-through, pointing at the aperture
      box(0.07, 0.03, zd - 1.2, POCKET_X0 - 0.22, D + 0.015, zc),
      box(0.07, 0.03, zd - 1.2, -(POCKET_X0 - 0.22), D + 0.015, zc),
      box(0.05, 0.9, 0.04, 5.94, D + 1.30, DECK_Z1 - 0.5),
      box(0.05, 0.9, 0.04, -5.94, D + 1.30, DECK_Z1 - 0.5),
    ];
    const tgm = mergeGeometries(T);
    for (const t of T) t.dispose();
    this._owned.push(tgm);
    this.group.add(new THREE.Mesh(tgm, this.matStrip));
  }

  // -------------------------------------------------------------------------
  // Lights, lock flash, shaken dust
  // -------------------------------------------------------------------------
  _buildFx() {
    // exactly two dynamic lights: one rides the firing clamp, one the aperture
    this.clampLight = new THREE.PointLight(COL_CLAMP_LIGHT, 0, 14, 2);
    this.ringRoot.add(this.clampLight);
    this.apertureLight = new THREE.PointLight(COL_LOCKED, 0, 20, 2);
    this.apertureLight.position.set(0, 0, 0);
    this.ringRoot.add(this.apertureLight);

    const flareTex = glowSprite({ size: 128, power: 1.8 });
    this.flareMat = new THREE.SpriteMaterial({
      map: flareTex, color: 0xffd9a8, transparent: true,
      blending: THREE.AdditiveBlending, depthWrite: false, opacity: 0,
    });
    this._owned.push(this.flareMat);
    this.flare = new THREE.Sprite(this.flareMat);
    this.flare.scale.setScalar(4.2);
    this.flare.visible = false;
    this.ringRoot.add(this.flare);

    // --- dust knocked loose by each lock ---
    const N = 260;
    this._dustN = N;
    this._dustPos = new Float32Array(N * 3);
    this._dustVel = new Float32Array(N * 3);
    this._dustLife = new Float32Array(N);
    this._dustCursor = 0;
    for (let i = 0; i < N; i++) this._dustPos[i * 3 + 1] = -9999;
    const dg = new THREE.BufferGeometry();
    dg.setAttribute('position', new THREE.BufferAttribute(this._dustPos, 3));
    dg.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, RING_Y, 0), 14);
    this._owned.push(dg);
    this.dustMat = new THREE.PointsMaterial({
      map: particleSprite(64), color: 0xd9b98a, size: 0.085, sizeAttenuation: true,
      transparent: true, opacity: 0.8, blending: THREE.AdditiveBlending, depthWrite: false,
    });
    this._owned.push(this.dustMat);
    this.dust = new THREE.Points(dg, this.dustMat);
    this.dust.frustumCulled = false;
    this.group.add(this.dust);
  }

  // -------------------------------------------------------------------------
  // Public API
  // -------------------------------------------------------------------------

  /** World-space plane the event horizon fills. */
  getAperture() {
    this.group.updateMatrixWorld();
    const center = new THREE.Vector3(0, RING_Y, 0).applyMatrix4(this.group.matrixWorld);
    const quaternion = new THREE.Quaternion();
    this.group.getWorldQuaternion(quaternion);
    const normal = new THREE.Vector3(0, 0, 1).applyQuaternion(quaternion).normalize();
    return { center, normal, radius: this.apertureRadius, quaternion };
  }

  /** 1 = the full cinematic dial (~44 s). Larger is faster. */
  setSpeed(scale) {
    this.speedScale = Math.max(0.1, scale || 1);
  }

  /**
   * Begin dialling. Resolves true once all seven symbols have locked,
   * false if the sequence was aborted or invalid.
   */
  dial(address, opts = {}) {
    if (this._resolve) { const r = this._resolve; this._resolve = null; r(false); }
    if (!Array.isArray(address) || address.length < 7) {
      bus.emit('ring:fail', { reason: 'bad-address' });
      this._sfx('dial_fail');
      return Promise.resolve(false);
    }
    this._userScale = opts.fast ? FAST_SCALE : 1;
    this.reset(true);
    this._seq = address.slice(0, 7);
    this._idx = -1;
    this._nextSymbol();
    return new Promise((res) => { this._resolve = res; });
  }

  /** Cancel mid-dial: clamps retract, the band coasts down. */
  abort() {
    if (this._phase === 'idle' || this._phase === 'aborting') return;
    this._phase = 'aborting';
    this._pt = 0;
    this._pdur = 1.4;
    this._abortV = this._bandVel || 0;
    for (let k = 0; k < CLAMP_COUNT; k++) this._clampTgt[k] = 0;
    this._motorStop();
    this._sfx('ring_spin_stop');
    this._sfx('dial_fail');
    bus.emit('ring:fail', { reason: 'aborted' });
  }

  /** Back to dormant — every clamp up, every glyph dark. */
  reset(keepPromise = false) {
    this._motorStop();
    this._phase = 'idle';
    this._pt = 0;
    this._lockCount = 0;
    this._seq = null;
    for (let k = 0; k < CLAMP_COUNT; k++) {
      this._clampTgt[k] = 0;
      this._clampSeat[k] = 99;
    }
    for (let i = 0; i < 64; i++) {
      this._stateData[i * 4] = 0;
      this._stateData[i * 4 + 1] = 0;
      this._stateData[i * 4 + 2] = 0;
    }
    this._stateTex.needsUpdate = true;
    this._flashT = 0;
    if (!keepPromise && this._resolve) { const r = this._resolve; this._resolve = null; r(false); }
  }

  update(dt, elapsed) {
    this._t = elapsed;
    const sc = this.speedScale * (this._userScale || 1);

    this._stepDial(dt, sc);
    this._stepIdle(dt, elapsed);
    this._stepClamps(dt, elapsed);
    this._stepShake(dt, elapsed);
    this._stepDust(dt);
    this._stepGlow(dt, elapsed);

    this.band.rotation.z = this._bandAngle;
  }

  dispose() {
    this._motorStop(0.05);
    this.group.traverse((o) => {
      if (o.isInstancedMesh) o.dispose();
    });
    for (const r of this._owned) {
      if (r && typeof r.dispose === 'function') r.dispose();
    }
    this._owned.length = 0;
    if (this.group.parent) this.group.parent.remove(this.group);
    if (this._resolve) { const r = this._resolve; this._resolve = null; r(false); }
  }

  // -------------------------------------------------------------------------
  // Dial state machine
  // -------------------------------------------------------------------------
  _sfx(name) { bus.emit('audio:play', { name }); }

  /**
   * Sustained voices must be started through a handle we keep, not through the
   * bus: `audio:play` discards the handle main.js gets back, so anything
   * started that way can never be stopped. The motor loop is per-rotation, so
   * without this it stacked one immortal drone per symbol.
   */
  _motorStart() {
    this._motorStop(0.05);
    if (this.audio && typeof this.audio.play === 'function') {
      this._motor = this.audio.play('ring_spin_loop');
    }
  }

  _motorStop(fade = 0.25) {
    const m = this._motor;
    this._motor = null;
    if (m && typeof m.stop === 'function') {
      try { m.stop(fade); } catch (e) { /* already gone */ }
    }
  }

  _nextSymbol() {
    this._idx++;
    const i = this._idx;
    if (i >= 7) {
      this._phase = 'done';
      bus.emit('ring:dialcomplete', { address: this._seq, ok: true });
      const r = this._resolve; this._resolve = null;
      if (r) r(true);
      return;
    }
    const glyph = this._seq[i] % GLYPH_COUNT;
    const k = ENGAGE_ORDER[i];
    this._activeClamp = k;

    // where the band must sit for this glyph to arrive under clamp k
    const clampAng = CLAMP_A0 + k * CLAMP_STEP;
    const glyphAng = glyph * (TAU / GLYPH_COUNT);
    const dir = i % 2 === 0 ? 1 : -1;
    let delta = (clampAng - glyphAng - this._bandAngle) * dir;
    delta = ((delta % TAU) + TAU) % TAU;
    if (delta < 0.5) delta += TAU;    // never a dead-short hop

    this._spinDir = dir;
    this._spinStart = this._bandAngle;
    this._spinTarget = this._bandAngle + dir * (delta + SPIN_TURNS[i] * TAU);
    this._spinSweep = this._spinTarget - this._spinStart + dir * OVERSHOOT;
    this._pdur = SPIN_TIME[i];
    this._pt = 0;
    this._phase = 'spin';

    bus.emit('ring:spinstart', { index: i });
    this._sfx('ring_spin_start');
    this._motorStart();
  }

  _stepDial(dt, sc) {
    const p = this._phase;
    if (p === 'idle' || p === 'done') return;

    this._pt += dt * sc;
    const u = clamp(this._pt / this._pdur, 0, 1);

    if (p === 'spin') {
      const prev = this._bandAngle;
      this._bandAngle = this._spinStart + this._spinSweep * spinCurve(u);
      this._bandVel = (this._bandAngle - prev) / Math.max(dt, 1e-4);
      if (u >= 1) {
        this._phase = 'settle';
        this._pt = 0;
        this._pdur = SETTLE_TIME;
        this._motorStop();
        this._sfx('ring_spin_stop');
      }
      return;
    }

    if (p === 'settle') {
      // damped mechanical rebound out of the overshoot
      const k = Math.exp(-u * 5.2) * (1 - u) * Math.cos(u * Math.PI * 2.4);
      this._bandAngle = this._spinTarget + this._spinDir * OVERSHOOT * k;
      if (u >= 1) {
        this._bandAngle = this._spinTarget;
        this._phase = 'lock';
        this._pt = 0;
        this._pdur = LOCK_TIME;
        this._lockFired = false;
      }
      return;
    }

    if (p === 'lock') {
      const k = this._activeClamp;
      this._clampT[k] = this._clampDrive(u);
      this._clampTgt[k] = 1;
      if (u >= 1 && !this._lockFired) {
        this._lockFired = true;
        this._seatClamp(k, this._seq[this._idx] % GLYPH_COUNT, this._idx);
        this._phase = 'hold';
        this._pt = 0;
        this._pdur = HOLD_TIME;
      }
      return;
    }

    if (p === 'hold') {
      if (u >= 1) this._nextSymbol();
      return;
    }

    if (p === 'aborting') {
      const v = this._abortV * (1 - u) * (1 - u);
      this._bandAngle += v * dt;
      if (u >= 1) {
        this.reset(true);
        bus.emit('ring:dialcomplete', { address: this._seq || [], ok: false });
        const r = this._resolve; this._resolve = null;
        if (r) r(false);
      }
    }
  }

  /** Wind back a touch, then drive hard. The stop is the drama. */
  _clampDrive(u) {
    if (u < 0.17) return -0.11 * Math.sin((u / 0.17) * Math.PI);
    const w = (u - 0.17) / 0.83;
    return Math.pow(w, 2.3);
  }

  _seatClamp(k, glyph, index) {
    this._clampSeat[k] = 0;
    this._lockCount++;
    // glyph backlight snaps on and stays on: R steady, G ignition spike
    this._stateData[glyph * 4] = 255;
    this._stateData[glyph * 4 + 1] = 255;
    this._stateTex.needsUpdate = true;

    this._shake = Math.min(1.25, 0.85 + index * 0.06);
    this._flashT = 1;
    this._spawnDust(k, 26 + index * 2);

    const d = this._clampDir[k];
    this.clampLight.position.set(d.x * 4.1, d.y * 4.1, 0.35);
    this.flare.position.set(d.x * 4.3, d.y * 4.3, 0.75);
    this.flare.visible = true;

    this._sfx('chevron_lock');
    bus.emit('ring:chevronlock', { index, glyph, ok: true });
  }

  // -------------------------------------------------------------------------
  // Per-frame subsystems (no allocation past this point)
  // -------------------------------------------------------------------------

  _stepIdle(dt, elapsed) {
    if (this._phase === 'idle' && this._lockCount === 0) {
      // the machine is never quite dead: a slow ambient creep on the band
      this._bandAngle += 0.021 * dt;
    }
    // one glyph coughs now and then
    if (this._lockCount === 0) {
      this._flickerAt -= dt;
      if (this._flickerAt <= 0) {
        this._flickerAt = 2.6 + this.rng() * 5.5;
        this._flickerGlyph = Math.floor(this.rng() * GLYPH_COUNT);
        this._flickerT = 0.32 + this.rng() * 0.3;
      }
    }
    if (this._flickerT > 0 && this._flickerGlyph >= 0) {
      this._flickerT -= dt;
      const n = Math.max(0, this._flickerT);
      const v = n > 0
        ? (0.25 + 0.75 * Math.abs(Math.sin(elapsed * 47))) * Math.min(1, n * 4) * 0.55
        : 0;
      this._stateData[this._flickerGlyph * 4 + 2] = (v * 255) | 0;
      this._stateTex.needsUpdate = true;
      if (this._flickerT <= 0) this._flickerGlyph = -1;
    }
  }

  _stepClamps(dt, elapsed) {
    let anyLit = 0;
    for (let k = 0; k < CLAMP_COUNT; k++) {
      if (!(this._phase === 'lock' && k === this._activeClamp)) {
        this._clampT[k] = damp(this._clampT[k], this._clampTgt[k], 9, dt);
      }
      if (this._clampSeat[k] < 3) this._clampSeat[k] += dt;

      // seating recoil — the assembly rings for a moment after it bites
      let t = this._clampT[k];
      const st = this._clampSeat[k];
      if (st < 0.7) t += 0.035 * Math.exp(-11 * st) * Math.sin(52 * st);

      const d = this._clampDir[k];
      const r = lerp(CLAW_OUT, CLAW_IN, t);
      _v3.set(d.x * r, d.y * r, 0);
      _mtx.compose(_v3, this._clampQ[k], _scl);
      this.claws.setMatrixAt(k, _mtx);

      // pistons stretch from their fixed sleeves to the travelling carrier
      const carrierBack = r + 0.18;
      const sleeveEnd = 4.74;
      const len = Math.max(0.05, carrierBack - sleeveEnd + 0.34);
      const mid = sleeveEnd - 0.17 + len * 0.5;
      for (let s = 0; s < 2; s++) {
        const off = s === 0 ? 0.36 : -0.36;
        _v3.set(d.x * mid - d.y * off, d.y * mid + d.x * off, 0);
        _scl.set(1, len, 1);
        _mtx.compose(_v3, this._clampQ[k], _scl);
        this.rods.setMatrixAt(k * 2 + s, _mtx);
      }
      _scl.set(1, 1, 1);

      // indicator: ignites on seating, then holds a steady warm burn
      const target = this._clampTgt[k] > 0.5 ? 1 : 0;
      this._clampLit[k] = damp(this._clampLit[k], target, 7, dt);
      let lit = this._clampLit[k];
      if (st < 0.4) lit += (1 - st / 0.4) * 2.2;
      anyLit += lit;
      _col.setRGB(lit * 1.0, lit * 0.72, lit * 0.36);
      this.lenses.setColorAt(k * 2, _col);
      this.lenses.setColorAt(k * 2 + 1, _col);
    }
    this.claws.instanceMatrix.needsUpdate = true;
    this.rods.instanceMatrix.needsUpdate = true;
    this.lenses.instanceColor.needsUpdate = true;

    // the flash that washes the metal around the clamp that just fired
    if (this._flashT > 0) {
      this._flashT = Math.max(0, this._flashT - dt * 2.6);
      const f = this._flashT * this._flashT;
      this.clampLight.intensity = 8 + f * 190;
      this.flareMat.opacity = f * 0.95;
      this.flare.scale.setScalar(3.0 + (1 - this._flashT) * 3.0);
      if (this._flashT === 0) { this.flare.visible = false; this.flareMat.opacity = 0; }
    } else {
      this.clampLight.intensity = damp(this.clampLight.intensity, anyLit > 0.2 ? 5 : 0, 3, dt);
    }

    // the aperture grows brighter with every symbol held
    const ap = this._lockCount / 7;
    this.apertureLight.intensity = damp(
      this.apertureLight.intensity,
      ap * ap * 34 + (this._lockCount >= 7 ? 22 : 0), 4, dt
    );
  }

  _stepShake(dt, elapsed) {
    if (this._shake > 0.002) {
      const s = this._shake;
      const t = elapsed;
      this.ringRoot.position.x = Math.sin(t * 61.3) * s * 0.085 + Math.sin(t * 37.1) * s * 0.045;
      this.ringRoot.position.y = RING_Y + Math.sin(t * 53.7 + 1.3) * s * 0.10;
      this.ringRoot.position.z = Math.sin(t * 44.9 + 2.1) * s * 0.055;
      this.ringRoot.rotation.z = Math.sin(t * 47.3) * s * 0.011;
      this.ringRoot.rotation.x = Math.sin(t * 39.9 + 0.7) * s * 0.006;
      this._shake *= Math.exp(-3.6 * dt);
    } else if (this._shake !== 0) {
      this._shake = 0;
      this.ringRoot.position.set(0, RING_Y, 0);
      this.ringRoot.rotation.set(0, 0, 0);
    }
  }

  _spawnDust(k, count) {
    const d = this._clampDir[k];
    const rng = this.rng;
    for (let n = 0; n < count; n++) {
      const i = this._dustCursor;
      this._dustCursor = (this._dustCursor + 1) % this._dustN;
      const r = 3.9 + rng() * 0.9;
      const j = i * 3;
      this._dustPos[j] = d.x * r + (rng() - 0.5) * 0.7;
      this._dustPos[j + 1] = RING_Y + d.y * r + (rng() - 0.5) * 0.7;
      this._dustPos[j + 2] = (rng() - 0.5) * 1.6;
      this._dustVel[j] = (rng() - 0.5) * 1.5 - d.x * 0.5;
      this._dustVel[j + 1] = (rng() - 0.5) * 1.0 - 0.5;
      this._dustVel[j + 2] = (rng() - 0.5) * 1.5;
      this._dustLife[i] = 1.6 + rng() * 1.6;
    }
  }

  _stepDust(dt) {
    let live = false;
    for (let i = 0; i < this._dustN; i++) {
      if (this._dustLife[i] <= 0) continue;
      live = true;
      this._dustLife[i] -= dt;
      const j = i * 3;
      this._dustVel[j + 1] -= 2.6 * dt;
      this._dustVel[j] *= 0.965;
      this._dustVel[j + 2] *= 0.965;
      this._dustPos[j] += this._dustVel[j] * dt;
      this._dustPos[j + 1] += this._dustVel[j + 1] * dt;
      this._dustPos[j + 2] += this._dustVel[j + 2] * dt;
      if (this._dustLife[i] <= 0 || this._dustPos[j + 1] < 0.02) {
        this._dustLife[i] = 0;
        this._dustPos[j + 1] = -9999;
      }
    }
    if (live || this._dustDirty) {
      this.dust.geometry.attributes.position.needsUpdate = true;
      this._dustDirty = live;
    }
  }

  _stepGlow(dt, elapsed) {
    // ignition spike decays into the steady burn
    let dirty = false;
    for (let i = 0; i < GLYPH_COUNT; i++) {
      const s = this._stateData[i * 4 + 1];
      if (s > 0) {
        this._stateData[i * 4 + 1] = Math.max(0, s - dt * 620) | 0;
        dirty = true;
      }
    }
    if (dirty) this._stateTex.needsUpdate = true;

    // faint heat-shimmer breathing in the recesses, rising as symbols hold
    const base = 0.075 + 0.035 * Math.sin(elapsed * 0.8) + 0.02 * Math.sin(elapsed * 2.37 + 1.1);
    const boost = (this._lockCount / 7) * 0.55;
    const amt = base + boost;
    this.matRecess.color.setRGB(0.294 * amt, 0.435 * amt * 1.05, 0.388 * amt);
    this.matStrip.color.setRGB(0.16 + boost * 0.1, 0.30 + boost * 0.2, 0.47 + boost * 0.3);
    this.matGlow.uniforms.uGain.value = 1.0 + 0.12 * Math.sin(elapsed * 3.1);
  }

  _syncClamps() {
    for (let k = 0; k < CLAMP_COUNT; k++) {
      const d = this._clampDir[k];
      _v3.set(d.x * CLAW_OUT, d.y * CLAW_OUT, 0);
      _mtx.compose(_v3, this._clampQ[k], _scl);
      this.claws.setMatrixAt(k, _mtx);
    }
    this.claws.instanceMatrix.needsUpdate = true;
  }
}
