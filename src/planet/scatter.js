// Instanced ground clutter. Every form is generated here — an icosahedron or a
// prism pushed around by noise — so nothing is a recognisable primitive. One
// InstancedMesh per type keeps the draw calls at four per world.

import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { Noise, clamp, lerp, smoothstep, TAU } from '../core/rng.js';

// ---------------------------------------------------------------------------
// Form generators — all return a flat-shaded, origin-at-base BufferGeometry
// with unit-ish proportions so the placer can scale freely.
// ---------------------------------------------------------------------------

/** Merge a parts list safely — three refuses to merge indexed with non-indexed. */
function merge(parts) {
  const flat = parts.map((p) => (p.index ? p.toNonIndexed() : p));
  const g = mergeGeometries(flat, false);
  for (let i = 0; i < parts.length; i++) {
    if (flat[i] !== parts[i]) flat[i].dispose();
    parts[i].dispose();
  }
  return g;
}

/** Non-indexed copy, for the chunky flat-shaded silhouette we want. */
function faceted(g) {
  if (!g.index) return g;
  const o = g.toNonIndexed();
  g.dispose();
  return o;
}

function jitter(geo, n, amount, freq = 1.4, squash = 1) {
  const p = geo.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const d = 1 + n.fbm3(x * freq, y * freq, z * freq, 3) * amount;
    p.setXYZ(i, x * d, y * d * squash, z * d);
  }
  p.needsUpdate = true;
  return geo;
}

function groundAt(geo, lift = 0) {
  geo.computeBoundingBox();
  geo.translate(0, -geo.boundingBox.min.y + lift, 0);
  return geo;
}

/** Chunky weathered boulder. */
function rockGeo(n, detail = 1, amount = 0.42, squash = 0.8) {
  const g = new THREE.IcosahedronGeometry(1, detail);
  jitter(g, n, amount, 1.3, squash);
  return groundAt(faceted(g));
}

/** Angular shard / broken glass block. */
function blockGeo(n, amount = 0.3) {
  const g = new THREE.DodecahedronGeometry(1, 0);
  jitter(g, n, amount, 2.1, 0.62);
  return groundAt(faceted(g));
}

/** Faceted crystal: tapered prism with a pyramidal tip. */
function crystalGeo(n, sides = 6, taper = 0.42, tip = 0.34) {
  const body = new THREE.CylinderGeometry(taper, 1, 2.0, sides, 1);
  body.translate(0, 1.0, 0);
  const cap = new THREE.ConeGeometry(taper, tip * 3.0, sides, 1);
  cap.translate(0, 2.0 + tip * 1.5, 0);
  const g = merge([body, cap]);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const d = 1 + n.fbm3(x * 0.9, y * 0.5, z * 0.9, 2) * 0.16;
    p.setXYZ(i, x * d, y, z * d);
  }
  return groundAt(faceted(g));
}

/** Tall wind-carved rock fin. */
function finGeo(n) {
  const g = new THREE.BoxGeometry(0.42, 2.6, 1.5, 2, 5, 3);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const t = (y + 1.3) / 2.6;
    const s = lerp(1.25, 0.35, t * t);
    const w = n.fbm3(x * 2.0, y * 1.1, z * 2.0, 3) * 0.35;
    p.setXYZ(i, x * s * (1 + w), y, z * s * (1 + w * 0.6));
  }
  return groundAt(faceted(g));
}

/** Slender spire — sea stack / karst tower / obelisk. */
function spireGeo(n, sides = 7, taperTop = 0.16, bulge = 0.35) {
  const g = new THREE.CylinderGeometry(taperTop, 1, 3.0, sides, 7);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const t = (y + 1.5) / 3.0;
    const w = 1 + Math.sin(t * 7.0) * bulge * 0.28 + n.fbm3(x * 1.6, y * 0.8, z * 1.6, 3) * bulge;
    p.setXYZ(i, x * w, y, z * w);
  }
  return groundAt(faceted(g));
}

/** Alien canopy plant: a leaning trunk carrying a whorl of broad fronds. */
function canopyGeo(n, rng) {
  const parts = [];
  const lean = rng.range(-0.16, 0.16);
  const trunk = new THREE.CylinderGeometry(0.11, 0.26, 3.4, 6, 4);
  trunk.translate(0, 1.7, 0);
  const tp = trunk.attributes.position;
  for (let i = 0; i < tp.count; i++) {
    const y = tp.getY(i);
    tp.setX(i, tp.getX(i) + Math.sin(y * 0.55) * lean * y);
    tp.setZ(i, tp.getZ(i) + Math.cos(y * 0.4) * lean * y * 0.6);
  }
  parts.push(trunk);
  const fronds = rng.int(5, 7);
  for (let i = 0; i < fronds; i++) {
    const a = (i / fronds) * TAU + rng.range(-0.2, 0.2);
    const len = rng.range(1.1, 1.9);
    const f = new THREE.ConeGeometry(0.30, len, 3, 1, true);
    f.rotateX(Math.PI * 0.5);
    f.scale(1.7, 0.16, 1.0);
    f.translate(0, 0, len * 0.5);
    f.rotateX(rng.range(0.55, 0.95));
    f.rotateY(a);
    f.translate(lean * 3.2, rng.range(3.0, 3.5), lean * 1.9);
    parts.push(f);
  }
  const g = merge(parts);
  return groundAt(faceted(g));
}

/** Low bushy growth — a cluster of squashed lobes. */
function bushGeo(n, rng) {
  const parts = [];
  for (let i = 0; i < 4; i++) {
    const s = rng.range(0.45, 0.9);
    const b = new THREE.IcosahedronGeometry(s, 0);
    b.translate(rng.range(-0.5, 0.5), s * rng.range(0.4, 0.8), rng.range(-0.5, 0.5));
    b.scale(1, 0.62, 1);
    parts.push(b);
  }
  const g = merge(parts);
  jitter(g, n, 0.22, 2.6, 1);
  return groundAt(faceted(g));
}

/** Bioluminescent pod on a thin stalk. */
function podGeo(n, rng) {
  const stalk = new THREE.CylinderGeometry(0.045, 0.075, 0.85, 5, 1);
  stalk.translate(0, 0.42, 0);
  const bulb = new THREE.IcosahedronGeometry(0.30, 1);
  bulb.scale(1, 1.35, 1);
  bulb.translate(0, 1.05, 0);
  const g = merge([stalk, bulb]);
  return groundAt(faceted(g));
}

/** Dried stalk / kelp frond — thin, bent, nearly leafless. */
function stalkGeo(n, rng, height = 1.8) {
  const parts = [];
  const count = rng.int(3, 5);
  for (let i = 0; i < count; i++) {
    const h = height * rng.range(0.6, 1.15);
    const s = new THREE.CylinderGeometry(0.02, 0.055, h, 4, 3);
    const sp = s.attributes.position;
    const bend = rng.range(-0.3, 0.3), bz = rng.range(-0.3, 0.3);
    for (let k = 0; k < sp.count; k++) {
      const y = sp.getY(k) + h * 0.5;
      sp.setX(k, sp.getX(k) + bend * y * y / h);
      sp.setZ(k, sp.getZ(k) + bz * y * y / h);
    }
    s.translate(rng.range(-0.25, 0.25), h * 0.5, rng.range(-0.25, 0.25));
    parts.push(s);
  }
  const g = merge(parts);
  return groundAt(faceted(g));
}

/** Flat slab — ruin block, ice raft, tide-worn plate. */
function slabGeo(n, rng) {
  const g = new THREE.BoxGeometry(1.6, 0.55, 1.1, 3, 2, 2);
  jitter(g, n, 0.16, 2.4, 1);
  g.rotateY(rng.range(0, TAU));
  return groundAt(faceted(g));
}

/** Curved rib / bone arc, half-buried. */
function boneGeo(n, rng) {
  const parts = [];
  const segs = 7;
  for (let i = 0; i < segs; i++) {
    const t = i / (segs - 1);
    const a = lerp(-1.1, 1.1, t);
    const s = new THREE.CylinderGeometry(0.10 * (1 - Math.abs(a) * 0.4), 0.12 * (1 - Math.abs(a) * 0.4), 0.42, 5, 1);
    s.rotateZ(a * 0.95);
    s.translate(Math.sin(a) * 1.35, Math.cos(a) * 1.35 - 0.35, 0);
    parts.push(s);
  }
  const g = merge(parts);
  return groundAt(faceted(g));
}

/** Coral-ish branching cluster. */
function coralGeo(n, rng) {
  const parts = [];
  for (let i = 0; i < 6; i++) {
    const h = rng.range(0.5, 1.3);
    const c = new THREE.ConeGeometry(rng.range(0.10, 0.24), h, 5, 1);
    c.translate(0, h * 0.5, 0);
    c.rotateX(rng.range(-0.45, 0.45));
    c.rotateZ(rng.range(-0.45, 0.45));
    c.translate(rng.range(-0.5, 0.5), 0, rng.range(-0.5, 0.5));
    parts.push(c);
  }
  const g = merge(parts);
  return groundAt(faceted(g));
}

// ---------------------------------------------------------------------------
// Type table: form + material + placement rules
// ---------------------------------------------------------------------------

const TYPES = {
  boulder:   { make: (n) => rockGeo(n, 1, 0.45, 0.78), count: 220, scale: [1.2, 4.6], color: 0x7a4b34, rough: 0.95, maxSlopeUp: 0.62, cluster: 0.006, shadow: true, collide: 2.6 },
  rubble:    { make: (n) => rockGeo(n, 0, 0.5, 0.6),   count: 720, scale: [0.28, 1.0], color: 0x6b4530, rough: 0.98, maxSlopeUp: 0.45, cluster: 0.02 },
  fin:       { make: (n) => finGeo(n),                 count: 130, scale: [1.6, 5.2], color: 0x8a5237, rough: 0.94, maxSlopeUp: 0.80, cluster: 0.004, shadow: true, collide: 2.0 },
  driedstalk:{ make: (n, r) => stalkGeo(n, r, 1.6),    count: 420, scale: [0.5, 1.5], color: 0x8e7a52, rough: 1.0, maxSlopeUp: 0.86, cluster: 0.03 },

  erratic:   { make: (n) => rockGeo(n, 1, 0.4, 0.8),   count: 150, scale: [1.0, 3.4], color: 0x39414a, rough: 0.92, maxSlopeUp: 0.72, cluster: 0.008, shadow: true, collide: 2.2 },
  iceshard:  { make: (n) => crystalGeo(n, 5, 0.3, 0.4),count: 320, scale: [0.7, 3.0], color: 0x8fc4e0, rough: 0.22, maxSlopeUp: 0.60, cluster: 0.012, emissive: 0x1d5f8c, emissiveI: 0.35, shadow: true },
  drift:     { make: (n) => rockGeo(n, 0, 0.3, 0.32),  count: 520, scale: [1.2, 3.6], color: 0xdceaf4, rough: 1.0, maxSlopeUp: 0.30, cluster: 0.02 },

  glassblock:{ make: (n) => blockGeo(n, 0.34),         count: 300, scale: [0.6, 2.6], color: 0x141118, rough: 0.16, maxSlopeUp: 0.55, cluster: 0.01, shadow: true, collide: 1.6 },
  obelisk:   { make: (n) => spireGeo(n, 5, 0.22, 0.22),count: 110, scale: [1.6, 5.5], color: 0x1c1a20, rough: 0.28, maxSlopeUp: 0.78, cluster: 0.004, shadow: true, collide: 2.0 },
  cinder:    { make: (n) => rockGeo(n, 0, 0.55, 0.7),  count: 640, scale: [0.25, 0.9], color: 0x3a3134, rough: 0.99, maxSlopeUp: 0.40, cluster: 0.025, emissive: 0xff4d0a, emissiveI: 0.30 },

  megacrystal:{ make: (n) => crystalGeo(n, 6, 0.34, 0.5), count: 90, scale: [3.5, 13.0], color: 0x6fc7e8, rough: 0.10, maxSlopeUp: 0.70, cluster: 0.0035, emissive: 0x2f8fd0, emissiveI: 1.1, shadow: true, collide: 3.4 },
  crystal:   { make: (n) => crystalGeo(n, 6, 0.4, 0.42),  count: 300, scale: [0.9, 3.4], color: 0x8fd8f0, rough: 0.12, maxSlopeUp: 0.62, cluster: 0.012, emissive: 0x2f8fd0, emissiveI: 0.85 },
  palerock:  { make: (n) => rockGeo(n, 1, 0.38, 0.72),    count: 200, scale: [0.7, 2.6], color: 0x8d8878, rough: 0.95, maxSlopeUp: 0.60, cluster: 0.01, shadow: true },
  shardlet:  { make: (n) => crystalGeo(n, 5, 0.35, 0.35), count: 600, scale: [0.2, 0.8], color: 0xa8e8ff, rough: 0.14, maxSlopeUp: 0.45, cluster: 0.03, emissive: 0x2f8fd0, emissiveI: 0.7 },

  canopy:    { make: (n, r) => canopyGeo(n, r),   count: 260, scale: [1.8, 5.4], color: 0x3c6a2a, rough: 0.9, maxSlopeUp: 0.72, cluster: 0.006, shadow: true, collide: 1.1 },
  bush:      { make: (n, r) => bushGeo(n, r),     count: 520, scale: [0.6, 2.0], color: 0x2f5322, rough: 0.95, maxSlopeUp: 0.55, cluster: 0.02 },
  lumenpod:  { make: (n, r) => podGeo(n, r),      count: 420, scale: [0.6, 1.9], color: 0x8ffbc8, rough: 0.5, maxSlopeUp: 0.50, cluster: 0.025, emissive: 0x39d68a, emissiveI: 2.2 },
  ruinblock: { make: (n, r) => slabGeo(n, r),     count: 160, scale: [0.9, 3.2], color: 0x6a6b58, rough: 0.92, maxSlopeUp: 0.60, cluster: 0.005, shadow: true, collide: 2.0 },

  seaspire:  { make: (n) => spireGeo(n, 6, 0.14, 0.30), count: 130, scale: [2.0, 8.0], color: 0x494e52, rough: 0.78, maxSlopeUp: 0.85, cluster: 0.004, shadow: true, collide: 2.4 },
  wetrock:   { make: (n) => rockGeo(n, 1, 0.42, 0.55),  count: 520, scale: [0.4, 2.2], color: 0x5b5c52, rough: 0.42, maxSlopeUp: 0.5, cluster: 0.018 },
  coral:     { make: (n, r) => coralGeo(n, r),          count: 380, scale: [0.5, 1.8], color: 0x7a5c58, rough: 0.7, maxSlopeUp: 0.45, cluster: 0.02 },
  kelp:      { make: (n, r) => stalkGeo(n, r, 1.9),     count: 340, scale: [0.6, 1.7], color: 0x3d5a44, rough: 0.6, maxSlopeUp: 0.55, cluster: 0.03 },

  karsttower:{ make: (n) => spireGeo(n, 7, 0.28, 0.45), count: 120, scale: [2.6, 11.0], color: 0x272a31, rough: 0.95, maxSlopeUp: 0.72, cluster: 0.0035, shadow: true, collide: 3.0 },
  lichenpod: { make: (n, r) => podGeo(n, r),            count: 460, scale: [0.5, 1.6], color: 0x86f2d4, rough: 0.5, maxSlopeUp: 0.5, cluster: 0.03, emissive: 0x2fd6a8, emissiveI: 2.6 },
  bonearc:   { make: (n, r) => boneGeo(n, r),           count: 140, scale: [0.9, 3.0], color: 0x9a9484, rough: 0.85, maxSlopeUp: 0.55, cluster: 0.006, shadow: true },
};

const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _e = new THREE.Euler();
const _p = new THREE.Vector3();
const _s = new THREE.Vector3();
const _c = new THREE.Color();

/**
 * Place all of a biome's scatter types.
 * @returns {{group, colliders, dispose}}
 */
export function buildScatter({ types, heightAt, noise, rng, density = 1, keepOut = 20, range = 480, waterLevel = null }) {
  const group = new THREE.Object3D();
  const colliders = [];
  const disposables = [];

  for (let ti = 0; ti < types.length; ti++) {
    const key = types[ti];
    const T = TYPES[key];
    if (!T) continue;

    const geo = T.make(noise, rng);
    disposables.push(geo);
    const mat = new THREE.MeshStandardMaterial({
      color: 0xffffff, roughness: T.rough, metalness: T.rough < 0.3 ? 0.15 : 0.0,
      flatShading: true, vertexColors: false,
    });
    if (T.emissive) {
      mat.emissive = new THREE.Color(T.emissive);
      mat.emissiveIntensity = T.emissiveI || 1;
    }
    disposables.push(mat);

    const want = Math.round(T.count * density);
    const inst = new THREE.InstancedMesh(geo, mat, want);
    inst.castShadow = !!T.shadow;
    inst.receiveShadow = true;
    inst.instanceMatrix.setUsage(THREE.DynamicDrawUsage);

    const base = new THREE.Color(T.color);
    const cf = T.cluster;
    const clusterSeed = ti * 137.7;
    let placed = 0;
    let tries = 0;
    const maxTries = want * 26;

    while (placed < want && tries < maxTries) {
      tries++;
      // radial sampling biases toward the player without ever being uniform
      const a = rng() * TAU;
      const rr = keepOut + Math.pow(rng(), 0.62) * (range - keepOut);
      const x = Math.cos(a) * rr, z = Math.sin(a) * rr;

      // clustered density field
      const cl = noise.fbm2(x * cf + clusterSeed, z * cf - clusterSeed, 3) * 0.5 + 0.5;
      const falloff = lerp(1.0, 0.28, smoothstep(keepOut, range, rr));
      if (rng() > Math.pow(cl, 2.2) * falloff * 1.55) continue;

      const y = heightAt(x, z);
      if (waterLevel !== null && y < waterLevel - 0.15) continue;

      // slope rejection from a cheap central difference
      const e = 1.4;
      const dx = (heightAt(x + e, z) - heightAt(x - e, z)) / (2 * e);
      const dz = (heightAt(x, z + e) - heightAt(x, z - e)) / (2 * e);
      const up = 1 / Math.sqrt(1 + dx * dx + dz * dz);
      if (up < T.maxSlopeUp) continue;

      const sc = lerp(T.scale[0], T.scale[1], Math.pow(rng(), 1.9));
      _p.set(x, y - sc * 0.06, z);
      // settle onto the slope, but never fully — clutter stands proud
      _e.set(-dz * 0.55 + rng.gauss(0, 0.05), rng() * TAU, dx * 0.55 + rng.gauss(0, 0.05));
      _q.setFromEuler(_e);
      _s.set(sc * rng.range(0.82, 1.2), sc * rng.range(0.8, 1.35), sc * rng.range(0.82, 1.2));
      _m.compose(_p, _q, _s);
      inst.setMatrixAt(placed, _m);

      const v = 0.72 + rng() * 0.56;
      _c.copy(base).multiplyScalar(v);
      _c.offsetHSL((rng() - 0.5) * 0.035, (rng() - 0.5) * 0.12, 0);
      inst.setColorAt(placed, _c);

      if (T.collide && sc > T.collide && rr < 140) {
        const rad = sc * 0.55;
        colliders.push({
          min: new THREE.Vector3(x - rad, y - 1, z - rad),
          max: new THREE.Vector3(x + rad, y + sc * 1.6, z + rad),
        });
      }
      placed++;
    }

    inst.count = placed;
    inst.instanceMatrix.needsUpdate = true;
    if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
    inst.computeBoundingSphere();
    group.add(inst);
  }

  return {
    group,
    colliders,
    dispose() { for (const d of disposables) d.dispose(); },
  };
}

export const SCATTER_FORMS = { rockGeo, blockGeo, crystalGeo, finGeo, spireGeo, slabGeo, canopyGeo, bushGeo, podGeo, stalkGeo, coralGeo, boneGeo };
