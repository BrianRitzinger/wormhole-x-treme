// The embarkation chamber — a 44 x 34 x 16 metre room blasted out of bedrock
// under a mountain, lined with poured concrete and steel ribbing, with the
// ring device on a raised dais at the far end.
//
// Construction strategy:
//   * every static surface is built as a plain BufferGeometry in world space
//     and dropped into a per-material "bucket"; each bucket merges down to a
//     single draw call.
//   * lighting is mostly *baked* — a cheap irradiance pass writes a vertex
//     colour onto every merged surface from a list of fake emitters, so the
//     room has real pools of light and darkness with only 8 dynamic lights.
//   * repeated props (lamps, crates, klaxons) are InstancedMesh, tinted per
//     instance from the same irradiance function.
//   * heightAt() is three analytic regions: floor, ramp slope, dais.

import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { bus, Phase } from '../core/bus.js';
import { makeRNG, clamp, lerp, smoothstep, TAU } from '../core/rng.js';
import { glowSprite } from '../core/textures.js';
import { RING_DECK } from '../ring/ring.js';
import { makeMaterials, stencilUV } from './materials.js';

// --- room metrics (metres) -------------------------------------------------
const HX = 17;            // half width  (x: -17 .. 17)
const HZ = 22;            // half length (z: -22 .. 22)
const CEIL = 16;          // ceiling height
const LINING = 11.5;      // top of the poured concrete lining; raw rock above

const DAIS_Y = 2.2;       // dais deck height
const DAIS_HX = 9;        // dais half width
const DAIS_Z = -12.5;     // dais front edge
const RAMP_Z = -3.5;      // ramp foot
const RAMP_HX = 6;        // ramp half width
const RAMP_A = Math.atan2(DAIS_Y, RAMP_Z - DAIS_Z);   // slope angle, ~13.7 deg

const RING_Z = -16.4;

// The transit deck. The ring's aperture floor sits `RING_DECK.sill` above
// whatever the device stands on, so the rear of the dais is raised by exactly
// that much and the walk ends level with the sill rather than at the bottom of
// it. The device lays its own steel plate inside the opening; the concrete
// stops a shadow gap short of it on every side.
const DECK_GAP = 0.06;
const PLAT_Y = DAIS_Y + RING_DECK.sill;             // 3.00
const PLAT_HX = DAIS_HX;
const PLAT_Z = RING_Z + RING_DECK.z1 + DECK_GAP;    // front edge of the platform
const PLATE_X = RING_DECK.hx + DECK_GAP;            // opening for the ring's plate
const PLATE_Z = RING_Z + RING_DECK.z0 - DECK_GAP;
const TRAMP_Z = DAIS_Z;                             // transit ramp foot
const TRAMP_HX = 3.9;
const TRAMP_A = Math.atan2(PLAT_Y - DAIS_Y, TRAMP_Z - PLAT_Z);   // ~19 deg

const CONSOLE_POS = [3.6, 0, -1.4];
const SPAWN_POS = [0, 0, 18.0];

const DOOR_HW = 6.5;      // blast door opening half width
const DOOR_H = 9.5;

const GAL_X0 = 11.5, GAL_X1 = HX;         // control gallery footprint
const GAL_Y = 4.9, GAL_TOP = 10.0;
const GAL_Z0 = -7.5, GAL_Z1 = 8.5;

// ---------------------------------------------------------------------------
// geometry helpers (module-scope scratch — nothing allocates per frame)
// ---------------------------------------------------------------------------
const _m4 = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _eul = new THREE.Euler();
const _p = new THREE.Vector3();
const _s = new THREE.Vector3();
const _c = new THREE.Color();

function place(geo, x, y, z, rx = 0, ry = 0, rz = 0) {
  if (rx || ry || rz) {
    _eul.set(rx, ry, rz, 'YXZ');
    _q.setFromEuler(_eul);
  } else _q.identity();
  _m4.compose(_p.set(x, y, z), _q, _s.set(1, 1, 1));
  geo.applyMatrix4(_m4);
  return geo;
}

const box = (w, h, d, x, y, z, rx, ry, rz) =>
  place(new THREE.BoxGeometry(w, h, d), x, y, z, rx, ry, rz);

const boxSeg = (w, h, d, sw, sh, sd, x, y, z, rx, ry, rz) =>
  place(new THREE.BoxGeometry(w, h, d, sw, sh, sd), x, y, z, rx, ry, rz);

const cyl = (rt, rb, h, seg, x, y, z, rx, ry, rz) =>
  place(new THREE.CylinderGeometry(rt, rb, h, seg), x, y, z, rx, ry, rz);

const tubeCyl = (r, len, seg, x, y, z, axis) => {
  const g = new THREE.CylinderGeometry(r, r, len, seg, 1);
  return place(g, x, y, z, axis === 'z' ? Math.PI / 2 : 0, 0, axis === 'x' ? Math.PI / 2 : 0);
};

const plane = (w, h, sw, sh, x, y, z, rx, ry, rz) =>
  place(new THREE.PlaneGeometry(w, h, sw, sh), x, y, z, rx, ry, rz);

/** Triplanar world-space UVs so texel density is uniform across merged parts. */
function worldUV(geo, scale) {
  const p = geo.attributes.position;
  const n = geo.attributes.normal;
  const uv = new Float32Array(p.count * 2);
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const ax = Math.abs(n.getX(i)), ay = Math.abs(n.getY(i)), az = Math.abs(n.getZ(i));
    let u, v;
    if (ay >= ax && ay >= az) { u = x; v = z; }
    else if (ax >= az) { u = z; v = y; }
    else { u = x; v = y; }
    uv[i * 2] = u * scale;
    uv[i * 2 + 1] = v * scale;
  }
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  return geo;
}

/** Collect geometries destined for one material. */
class Bucket {
  constructor(uvScale) { this.list = []; this.uvScale = uvScale; }
  add(...geos) {
    for (const g of geos) { if (this.uvScale) worldUV(g, this.uvScale); this.list.push(g); }
    return geos[geos.length - 1];
  }
  /** raw add — keeps the geometry's own UVs (used for atlas decals) */
  addRaw(...geos) { for (const g of geos) this.list.push(g); }
  merge() {
    if (!this.list.length) return null;
    const g = mergeGeometries(this.list, false);
    for (const s of this.list) s.dispose();
    this.list.length = 0;
    return g;
  }
}

// ---------------------------------------------------------------------------
// buildFacility
// ---------------------------------------------------------------------------
export function buildFacility({ rng } = {}) {
  const R = rng || makeRNG('facility');
  const M = makeMaterials(R);
  const group = new THREE.Object3D();
  group.name = 'facility';

  const disposables = [];   // geometries + cloned materials we own
  const colliders = [];
  const collider = (x0, y0, z0, x1, y1, z1) => {
    colliders.push({
      min: new THREE.Vector3(Math.min(x0, x1), Math.min(y0, y1), Math.min(z0, z1)),
      max: new THREE.Vector3(Math.max(x0, x1), Math.max(y0, y1), Math.max(z0, z1)),
    });
  };

  // =========================================================================
  // 1. Fake emitters — the light rig we bake from.
  // =========================================================================
  /** @type {{x:number,y:number,z:number,r:number,i:number,cr:number,cg:number,cb:number}[]} */
  const emitters = [];
  const WARM = [1.0, 0.63, 0.30];
  const COOL = [0.28, 0.52, 1.0];
  const emit = (x, y, z, r, i, c) =>
    emitters.push({ x, y, z, r, i, cr: c[0], cg: c[1], cb: c[2] });

  // ceiling work lamps, in two rows down the room plus a pair washing the dais
  const ceilLamps = [];
  for (const z of [-18.6, -10.5, -3.0, 4.5, 12.0, 19.0]) {
    for (const x of [-10.5, 10.5]) ceilLamps.push([x, 12.3, z]);
  }
  ceilLamps.push([-4.8, 10.6, -20.2], [4.8, 10.6, -20.2]);

  // wall-bracket lamps
  const wallLamps = [];
  for (const z of [-15.5, -7.0, 1.5, 10.0, 17.5]) wallLamps.push([-HX + 0.55, 5.9, z, 0]);
  for (const z of [-16.5, -10.5, 13.0, 18.5]) wallLamps.push([HX - 0.55, 5.9, z, Math.PI]);
  wallLamps.push([-11.5, 5.9, HZ - 0.55, -Math.PI / 2], [11.5, 5.9, HZ - 0.55, -Math.PI / 2]);
  wallLamps.push([-13.0, 4.6, -HZ + 0.55, Math.PI / 2], [13.0, 4.6, -HZ + 0.55, Math.PI / 2]);

  for (const [x, y, z] of ceilLamps) emit(x, y - 0.25, z, 9.0, 1.30, WARM);
  for (const [x, y, z] of wallLamps) emit(x, y, z, 7.0, 0.95, WARM);

  // control gallery glass — the cool counter-key
  for (let z = GAL_Z0 + 1.5; z <= GAL_Z1 - 1.5; z += 2.6) emit(12.3, 7.4, z, 10.0, 0.42, COOL);
  // floor-level emergency strips
  for (let z = -20; z <= 20; z += 3.0) {
    emit(-HX + 0.5, 0.35, z, 4.2, 0.20, COOL);
    emit(HX - 0.5, 0.35, z, 4.2, 0.20, COOL);
  }
  // dais shadow-gap underglow + console readout
  for (let x = -8; x <= 8; x += 2.5) emit(x, 0.35, DAIS_Z - 0.1, 4.0, 0.26, COOL);
  // the transit deck's own shadow gap, tracing the ring's plate and its lip
  for (let z = PLATE_Z; z <= PLAT_Z; z += 1.4) {
    emit(PLATE_X, PLAT_Y - 0.2, z, 3.0, 0.15, COOL);
    emit(-PLATE_X, PLAT_Y - 0.2, z, 3.0, 0.15, COOL);
  }
  for (let x = -8; x <= 8; x += 2.6) emit(x, DAIS_Y + 0.14, PLAT_Z + 0.1, 3.2, 0.14, COOL);
  emit(CONSOLE_POS[0], 1.35, CONSOLE_POS[2] + 0.3, 3.2, 0.55, [1.0, 0.72, 0.25]);
  // blast door frame strips
  emit(-DOOR_HW - 0.4, 5, HZ - 0.6, 6.0, 0.30, COOL);
  emit(DOOR_HW + 0.4, 5, HZ - 0.6, 6.0, 0.30, COOL);

  /** Irradiance at a point with a given normal. Used by the vertex bake and
   *  by per-instance prop tinting. Wrapped so back-faces aren't pitch black. */
  function irradiance(x, y, z, nx, ny, nz, out) {
    let r = 0, g = 0, b = 0;
    for (let e = 0; e < emitters.length; e++) {
      const em = emitters[e];
      const dx = em.x - x, dy = em.y - y, dz = em.z - z;
      const d2 = dx * dx + dy * dy + dz * dz;
      const att = em.i / (1 + d2 / (em.r * em.r));
      if (att < 0.006) continue;
      const d = Math.sqrt(d2) + 1e-4;
      let nd = (dx * nx + dy * ny + dz * nz) / d;
      nd = nd * 0.60 + 0.40;
      if (nd <= 0) continue;
      const k = att * nd;
      r += em.cr * k; g += em.cg * k; b += em.cb * k;
    }
    out[0] = r; out[1] = g; out[2] = b;
    return out;
  }

  const _irr = [0, 0, 0];

  /** Crude analytic occlusion — corners, ceiling, wall bases, under the gallery. */
  function occlusion(x, y, z, ny) {
    let ao = 1;
    const edge = Math.min(HX - Math.abs(x), HZ - Math.abs(z));
    ao *= 0.58 + 0.42 * smoothstep(0, 3.2, edge);
    ao *= 1 - 0.34 * smoothstep(9.0, 15.5, y);
    if (Math.abs(ny) < 0.55) ao *= 1 - 0.32 * smoothstep(2.8, 0.0, y);   // water staining
    if (x > 8.5 && y < GAL_Y + 0.4 && z > GAL_Z0 - 1.5 && z < GAL_Z1 + 1.5) ao *= 0.7;
    if (z < DAIS_Z && Math.abs(x) > DAIS_HX - 0.5 && y < 2.4) ao *= 0.72; // flank alcoves
    return ao;
  }

  const AMBIENT = [0.26, 0.28, 0.35];

  /** Write baked irradiance into a colour attribute on a merged geometry. */
  function bake(geo, gain = 1) {
    const pos = geo.attributes.position;
    const nrm = geo.attributes.normal;
    const n = pos.count;
    const col = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
      const nx = nrm.getX(i), ny = nrm.getY(i), nz = nrm.getZ(i);
      irradiance(x, y, z, nx, ny, nz, _irr);
      const ao = occlusion(x, y, z, ny);
      col[i * 3] = (AMBIENT[0] + _irr[0]) * ao * gain;
      col[i * 3 + 1] = (AMBIENT[1] + _irr[1]) * ao * gain;
      col[i * 3 + 2] = (AMBIENT[2] + _irr[2]) * ao * gain;
    }
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    return geo;
  }

  // =========================================================================
  // 2. Buckets
  // =========================================================================
  const B = {
    concrete: new Bucket(0.26),
    rock: new Bucket(0.16),
    steel: new Bucket(0.30),
    alloy: new Bucket(0.42),
    tread: new Bucket(0.55),
    hazard: new Bucket(0.55),
    rubber: new Bucket(0.4),
    grating: new Bucket(0.5),
    dark: new Bucket(0.35),
    decal: new Bucket(0),
    cool: new Bucket(0),
    warm: new Bucket(0),
    glass: new Bucket(0),
  };

  // -------------------------------------------------------------------------
  // 2a. Shell: floor, walls, cornice, rock band, ceiling
  // -------------------------------------------------------------------------
  B.concrete.add(plane(HX * 2, HZ * 2, 46, 60, 0, 0, 0, -Math.PI / 2));           // floor
  B.concrete.add(plane(HZ * 2, LINING, 44, 14, -HX, LINING / 2, 0, 0, Math.PI / 2));
  B.concrete.add(plane(HZ * 2, LINING, 44, 14, HX, LINING / 2, 0, 0, -Math.PI / 2));
  B.concrete.add(plane(HX * 2, LINING, 34, 14, 0, LINING / 2, -HZ, 0, 0));

  // +Z wall is pierced by the blast door
  const sideW = HX - DOOR_HW;
  B.concrete.add(plane(sideW, LINING, 12, 14, -DOOR_HW - sideW / 2, LINING / 2, HZ, 0, Math.PI));
  B.concrete.add(plane(sideW, LINING, 12, 14, DOOR_HW + sideW / 2, LINING / 2, HZ, 0, Math.PI));
  B.concrete.add(plane(DOOR_HW * 2, LINING - DOOR_H, 14, 4, 0, (LINING + DOOR_H) / 2, HZ, 0, Math.PI));

  // perimeter cornice — hides the concrete/rock joint and reads as structure
  B.steel.add(
    box(0.6, 0.75, HZ * 2, -HX + 0.3, LINING + 0.37, 0),
    box(0.6, 0.75, HZ * 2, HX - 0.3, LINING + 0.37, 0),
    box(HX * 2, 0.75, 0.6, 0, LINING + 0.37, -HZ + 0.3),
    box(HX * 2, 0.75, 0.6, 0, LINING + 0.37, HZ - 0.3),
  );

  // raw bedrock band above the lining, plus the rock ceiling
  {
    const rockNoise = makeRNG('rock');
    const displace = (g, amp, inward) => {
      const p = g.attributes.position;
      for (let i = 0; i < p.count; i++) {
        const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
        const h = Math.sin(x * 0.9 + z * 0.7) * 0.5 + Math.sin(x * 2.3 - z * 1.7 + 1.3) * 0.3
          + Math.sin(x * 4.1 + z * 3.3 + 2.7) * 0.2;
        p.setXYZ(i, x + inward[0] * h * amp, y + inward[1] * h * amp, z + inward[2] * h * amp);
      }
      g.computeVertexNormals();
      return g;
    };
    void rockNoise;
    const bandH = CEIL - LINING + 0.7;
    const bandY = LINING + bandH / 2 - 0.35;
    B.rock.add(displace(plane(HZ * 2, bandH, 44, 10, -HX + 0.15, bandY, 0, 0, Math.PI / 2), 0.5, [1, 0, 0]));
    B.rock.add(displace(plane(HZ * 2, bandH, 44, 10, HX - 0.15, bandY, 0, 0, -Math.PI / 2), 0.5, [-1, 0, 0]));
    B.rock.add(displace(plane(HX * 2, bandH, 34, 10, 0, bandY, -HZ + 0.15, 0, 0), 0.5, [0, 0, 1]));
    B.rock.add(displace(plane(HX * 2, bandH, 34, 10, 0, bandY, HZ - 0.15, 0, Math.PI), 0.5, [0, 0, -1]));
    B.rock.add(displace(plane(HX * 2, HZ * 2, 40, 52, 0, CEIL, 0, Math.PI / 2), 0.65, [0, -1, 0]));

    // exposed outcrops flanking the dais, where the lining was never poured
    for (const sx of [-1, 1]) {
      B.rock.add(displace(plane(7, 9, 10, 12, sx * (HX - 0.22), 4.5, -17.0, 0, sx > 0 ? -Math.PI / 2 : Math.PI / 2), 0.55, [-sx, 0, 0]));
      B.concrete.add(box(0.5, 9.2, 0.7, sx * (HX - 0.25), 4.6, -20.6));  // torn lining edge
      B.concrete.add(box(0.5, 9.2, 0.7, sx * (HX - 0.25), 4.6, -13.4));
    }
  }

  // -------------------------------------------------------------------------
  // 2b. Steel ribbing — pilasters and ceiling trusses every 4 m
  // -------------------------------------------------------------------------
  for (let i = 0; i <= 10; i++) {
    const z = -20 + i * 4;
    for (const sx of [-1, 1]) {
      B.steel.add(box(0.55, LINING, 1.1, sx * (HX - 0.275), LINING / 2, z));
      B.steel.add(box(0.22, 0.5, 1.4, sx * (HX - 0.62), LINING - 0.5, z));   // capital
      B.steel.add(box(0.22, 0.4, 1.3, sx * (HX - 0.62), 0.2, z));            // base plate
    }
    // I-beam truss across the ceiling
    const ty = 15.0;
    B.steel.add(
      box(HX * 2, 0.2, 1.0, 0, ty + 0.45, z),
      box(HX * 2, 0.2, 1.0, 0, ty - 0.45, z),
      box(HX * 2, 0.72, 0.3, 0, ty, z),
    );
    // haunches into the walls
    for (const sx of [-1, 1]) {
      B.steel.add(box(2.6, 0.28, 0.75, sx * (HX - 1.9), ty - 1.05, z, 0, 0, sx * 0.5));
    }
    // hanger rods to the rock ceiling
    for (const hx of [-8.5, 0, 8.5]) B.steel.add(tubeCyl(0.07, 1.1, 6, hx, ty + 1.0, z, 'y'));
  }

  // -------------------------------------------------------------------------
  // 2c. Dais, ramp, hazard kerbs
  // -------------------------------------------------------------------------
  const daisD = HZ + DAIS_Z;                       // depth of dais (z -22 .. -12.5)
  const daisCz = (-HZ + DAIS_Z) / 2;
  B.concrete.add(boxSeg(DAIS_HX * 2, DAIS_Y - 0.15, daisD, 18, 4, 10, 0, (DAIS_Y - 0.15) / 2, daisCz));
  B.tread.add(box(DAIS_HX * 2 + 0.24, 0.15, daisD + 0.12, 0, DAIS_Y - 0.075, daisCz - 0.06));
  // deck nosing + toe rail
  B.alloy.add(box(DAIS_HX * 2 + 0.3, 0.1, 0.16, 0, DAIS_Y - 0.02, DAIS_Z + 0.02));
  for (const sx of [-1, 1]) {
    B.alloy.add(box(0.16, 0.1, daisD, sx * (DAIS_HX + 0.1), DAIS_Y - 0.02, daisCz));
    B.hazard.add(box(0.12, 0.5, daisD - 0.4, sx * (DAIS_HX + 0.13), 1.6, daisCz));
  }
  // shadow gap underglow around the dais base
  B.cool.add(box(DAIS_HX * 2, 0.09, 0.06, 0, 0.30, DAIS_Z - 0.02));
  for (const sx of [-1, 1]) B.cool.add(box(0.06, 0.09, daisD - 0.5, sx * (DAIS_HX + 0.01), 0.30, daisCz));
  // recessed service panels in the dais face
  for (let i = 0; i < 5; i++) {
    const x = -7.2 + i * 3.6;
    B.dark.add(box(2.6, 1.1, 0.12, x, 1.15, DAIS_Z - 0.04));
    B.alloy.add(box(2.75, 0.12, 0.2, x, 1.76, DAIS_Z - 0.06));
    B.alloy.add(box(2.75, 0.12, 0.2, x, 0.54, DAIS_Z - 0.06));
  }

  // ramp: a slanted slab whose top face is the walking surface
  const cosA = Math.cos(RAMP_A), sinA = Math.sin(RAMP_A);
  const rampLen = Math.hypot(RAMP_Z - DAIS_Z, DAIS_Y);
  /** point on the ramp surface: t=0 foot, t=1 top, h metres along the normal */
  const onRamp = (x, t, h) => [
    x,
    t * DAIS_Y + h * cosA,
    lerp(RAMP_Z, DAIS_Z, t) + h * sinA,
  ];
  {
    const [bx, by, bz] = onRamp(0, 0.5, -2.0);
    B.concrete.add(box(RAMP_HX * 2 + 0.9, 4, rampLen + 1.2, bx, by, bz, RAMP_A));
    const [dx, dy, dz] = onRamp(0, 0.5, 0.03);
    B.tread.add(plane(RAMP_HX * 2, rampLen + 0.7, 22, 20, dx, dy, dz, RAMP_A - Math.PI / 2));
    for (const sx of [-1, 1]) {
      const [kx, ky, kz] = onRamp(sx * (RAMP_HX + 0.26), 0.5, 0.35);
      B.hazard.add(box(0.52, 0.7, rampLen + 0.6, kx, ky, kz, RAMP_A));
      const [cx2, cy2, cz2] = onRamp(sx * (RAMP_HX + 0.26), 0.5, 0.74);
      B.alloy.add(box(0.62, 0.1, rampLen + 0.6, cx2, cy2, cz2, RAMP_A));
      // emergency strip tucked under the kerb lip
      const [ex, ey, ez] = onRamp(sx * (RAMP_HX + 0.53), 0.5, 0.18);
      B.cool.add(box(0.04, 0.07, rampLen + 0.4, ex, ey, ez, RAMP_A));
      // ramp side skirt down to the floor
      collider(sx * RAMP_HX, 0, DAIS_Z, sx * (RAMP_HX + 0.55), 3.0, RAMP_Z);
    }
  }
  // -------------------------------------------------------------------------
  // 2c-ii. Transit deck — the raised platform that meets the aperture sill
  // -------------------------------------------------------------------------
  {
    const rise = PLAT_Y - DAIS_Y;
    // slab behind the ring's plate, and a strip down each flank of it
    const backD = PLATE_Z + HZ, backCz = (-HZ + PLATE_Z) / 2;
    B.concrete.add(boxSeg(PLAT_HX * 2, rise, backD, 18, 2, 6, 0, DAIS_Y + rise / 2, backCz));
    B.tread.add(box(PLAT_HX * 2 - 0.02, 0.12, backD - 0.02, 0, PLAT_Y - 0.055, backCz));
    const sideD = PLAT_Z - PLATE_Z, sideCz = (PLAT_Z + PLATE_Z) / 2;
    const sideW = PLAT_HX - PLATE_X, sideCx = (PLAT_HX + PLATE_X) / 2;
    for (const sx of [-1, 1]) {
      B.concrete.add(boxSeg(sideW, rise, sideD, 3, 2, 6, sx * sideCx, DAIS_Y + rise / 2, sideCz));
      B.tread.add(box(sideW - 0.02, 0.12, sideD, sx * sideCx, PLAT_Y - 0.055, sideCz));
      // shadow-gap underglow tracing the plate, the same trick as the dais base
      B.cool.add(box(0.05, 0.06, sideD - 0.2, sx * PLATE_X, PLAT_Y - 0.16, sideCz));
    }
    B.cool.add(box(PLATE_X * 2, 0.06, 0.05, 0, PLAT_Y - 0.16, PLATE_Z));

    // exposed front edge either side of the ramp: nosing, kerb, toe light
    const eW = PLAT_HX - TRAMP_HX, eCx = (PLAT_HX + TRAMP_HX) / 2;
    for (const sx of [-1, 1]) {
      B.alloy.add(box(eW, 0.1, 0.2, sx * eCx, PLAT_Y - 0.02, PLAT_Z + 0.04));
      // A low kerb, not a standing fin: the dais spot rakes straight across
      // this edge and anything taller blooms into a bar of solid amber.
      B.hazard.add(box(eW - 0.16, 0.16, 0.1, sx * eCx, PLAT_Y + 0.08, PLAT_Z + 0.06));
      // stanchion + rail so the drop off the front edge reads before you take it
      for (let i = 0; i < 3; i++) {
        const x = sx * (TRAMP_HX + 0.55 + i * 2.1);
        B.alloy.add(cyl(0.05, 0.05, 1.05, 6, x, PLAT_Y + 0.52, PLAT_Z - 0.1));
      }
      B.alloy.add(place(new THREE.CylinderGeometry(0.055, 0.055, eW - 0.3, 6),
        sx * eCx, PLAT_Y + 1.05, PLAT_Z - 0.1, 0, 0, Math.PI / 2));
    }

    // the ramp itself, built the same way as the main one
    const cosB = Math.cos(TRAMP_A), sinB = Math.sin(TRAMP_A);
    const trampLen = Math.hypot(TRAMP_Z - PLAT_Z, rise);
    const onTramp = (x, t, h) => [
      x,
      DAIS_Y + t * rise + h * cosB,
      lerp(TRAMP_Z, PLAT_Z, t) + h * sinB,
    ];
    const tLen = trampLen - 0.3;
    {
      const [bx, by, bz] = onTramp(0, 0.5, -0.6);
      B.concrete.add(box(TRAMP_HX * 2 + 0.7, 1.2, tLen, bx, by, bz, TRAMP_A));
      const [dx2, dy2, dz2] = onTramp(0, 0.5, 0.03);
      B.tread.add(plane(TRAMP_HX * 2, tLen, 16, 8, dx2, dy2, dz2, TRAMP_A - Math.PI / 2));
      for (const sx of [-1, 1]) {
        const [kx, ky, kz] = onTramp(sx * (TRAMP_HX + 0.22), 0.5, 0.30);
        B.hazard.add(box(0.44, 0.60, tLen, kx, ky, kz, TRAMP_A));
        const [ax, ay, az] = onTramp(sx * (TRAMP_HX + 0.22), 0.5, 0.63);
        B.alloy.add(box(0.54, 0.1, tLen, ax, ay, az, TRAMP_A));
        const [ex, ey, ez] = onTramp(sx * (TRAMP_HX + 0.46), 0.5, 0.15);
        B.cool.add(box(0.035, 0.05, tLen - 0.5, ex, ey, ez, TRAMP_A));
      }
    }
  }

  // dais front face is a wall either side of the ramp
  for (const sx of [-1, 1]) {
    collider(sx * RAMP_HX, 0, DAIS_Z - 0.4, sx * (DAIS_HX + 0.25), DAIS_Y - 0.05, DAIS_Z);
  }
  // dais flanks
  for (const sx of [-1, 1]) {
    collider(sx * DAIS_HX, 0, -HZ, sx * (DAIS_HX + 0.25), DAIS_Y - 0.05, DAIS_Z);
  }

  // -------------------------------------------------------------------------
  // 2d. Blast door
  // -------------------------------------------------------------------------
  {
    const dz = HZ + 0.55;
    // reveal / frame
    B.steel.add(
      box(0.7, DOOR_H + 0.7, 1.3, -DOOR_HW - 0.35, (DOOR_H + 0.7) / 2, HZ + 0.65),
      box(0.7, DOOR_H + 0.7, 1.3, DOOR_HW + 0.35, (DOOR_H + 0.7) / 2, HZ + 0.65),
      box(DOOR_HW * 2 + 1.4, 0.7, 1.3, 0, DOOR_H + 0.35, HZ + 0.65),
    );
    // leaf
    B.steel.add(box(DOOR_HW * 2, DOOR_H, 0.9, 0, DOOR_H / 2, dz + 0.45));
    for (let i = 0; i < 5; i++) {
      B.alloy.add(box(DOOR_HW * 2 - 0.3, 0.34, 0.34, 0, 1.1 + i * 1.85, dz + 0.02));
    }
    B.alloy.add(box(1.1, DOOR_H - 0.4, 0.28, 0, DOOR_H / 2, dz - 0.02));
    for (const sx of [-1, 1]) {
      B.alloy.add(box(0.5, DOOR_H - 0.6, 0.3, sx * (DOOR_HW - 0.45), DOOR_H / 2, dz - 0.02));
      for (let i = 0; i < 6; i++) {
        B.alloy.add(cyl(0.11, 0.11, 0.16, 8, sx * (DOOR_HW - 0.45), 0.9 + i * 1.55, dz - 0.2, Math.PI / 2));
      }
      // hydraulic rams flanking the opening
      B.alloy.add(cyl(0.42, 0.42, 7.6, 12, sx * (DOOR_HW + 1.15), 3.9, HZ - 0.55));
      B.alloy.add(cyl(0.24, 0.24, 3.0, 10, sx * (DOOR_HW + 1.15), 9.0, HZ - 0.55));
      B.steel.add(box(1.3, 0.5, 1.3, sx * (DOOR_HW + 1.15), 0.25, HZ - 0.55));
      B.steel.add(box(1.1, 0.45, 1.1, sx * (DOOR_HW + 1.15), 10.6, HZ - 0.55));
      B.cool.add(box(0.1, 8.6, 0.06, sx * (DOOR_HW + 0.72), 4.6, HZ - 0.02));
      collider(sx * (DOOR_HW + 0.6), 0, HZ - 1.2, sx * (DOOR_HW + 1.7), 4.0, HZ);
    }
    // hazard band across the foot of the leaf
    B.hazard.add(box(DOOR_HW * 2 - 0.1, 0.9, 0.1, 0, 0.55, dz - 0.02));
  }

  // retracted floor bollards in front of the door
  for (let i = -3; i <= 3; i++) {
    const x = i * 1.9;
    B.dark.add(cyl(0.34, 0.34, 0.06, 12, x, 0.02, HZ - 3.4));
    B.alloy.add(cyl(0.26, 0.26, 0.34, 10, x, 0.17, HZ - 3.4));
    B.hazard.add(cyl(0.27, 0.27, 0.1, 10, x, 0.36, HZ - 3.4));
  }

  // -------------------------------------------------------------------------
  // 2e. Control gallery
  // -------------------------------------------------------------------------
  {
    const gz = (GAL_Z0 + GAL_Z1) / 2, gd = GAL_Z1 - GAL_Z0, gw = GAL_X1 - GAL_X0;
    const gcx = (GAL_X0 + GAL_X1) / 2;
    B.concrete.add(box(gw, 0.65, gd + 1.4, gcx, GAL_Y - 0.32, gz));            // slab
    B.concrete.add(box(gw, 0.55, gd + 1.4, gcx, GAL_TOP + 0.27, gz));          // soffit
    B.concrete.add(box(gw, GAL_TOP - GAL_Y, 0.7, gcx, (GAL_TOP + GAL_Y) / 2, GAL_Z0 - 0.35));
    B.concrete.add(box(gw, GAL_TOP - GAL_Y, 0.7, gcx, (GAL_TOP + GAL_Y) / 2, GAL_Z1 + 0.35));
    B.dark.add(box(gw - 0.4, GAL_TOP - GAL_Y, 0.2, gcx + 0.2, (GAL_TOP + GAL_Y) / 2, GAL_Z1 - 0.2));

    // leaning armoured glass
    const tilt = Math.atan2(1.4, 4.1);
    const gg = new THREE.PlaneGeometry(gd, 4.34, 4, 2);
    gg.rotateY(-Math.PI / 2); gg.rotateZ(tilt); gg.translate(12.4, 7.55, gz);
    B.glass.addRaw(gg);
    // mullions + frame follow the same lean
    const mull = (zz, w) => {
      const g = new THREE.BoxGeometry(w, 4.5, 0.16);
      g.rotateY(-Math.PI / 2); g.rotateZ(tilt); g.translate(12.36, 7.55, zz);
      return g;
    };
    for (let z = GAL_Z0 + 2; z < GAL_Z1 - 1; z += 3.2) B.alloy.add(mull(z, 0.18));
    B.alloy.add(mull(GAL_Z0 + 0.1, 0.3), mull(GAL_Z1 - 0.1, 0.3));
    B.alloy.add(box(0.4, 0.3, gd, 13.15, 5.42, gz), box(0.4, 0.3, gd, 11.7, 9.68, gz));

    // interior silhouettes and monitor glow
    for (let i = 0; i < 5; i++) {
      const z = GAL_Z0 + 1.8 + i * 2.9;
      B.dark.add(box(1.5, 0.95, 1.5, 14.4, GAL_Y + 0.48, z));             // console block
      B.dark.add(box(0.35, 0.55, 1.2, 13.5, GAL_Y + 1.2, z, 0, 0, 0.3));  // angled panel back
      B.dark.add(box(0.6, 1.1, 0.6, 15.9, GAL_Y + 0.55, z + 1.1));        // chair
      B.dark.add(box(0.55, 0.9, 0.14, 15.9, GAL_Y + 1.45, z + 1.3));
      const scr = plane(1.15, 0.72, 1, 1, 13.42, GAL_Y + 1.36, z, 0, -Math.PI / 2 + 0.25, 0);
      B.warm.addRaw(scr);
    }
    // bank of monitors on the gallery back wall, facing the glass
    for (let i = 0; i < 6; i++) {
      const z = GAL_Z0 + 1.6 + (i % 3) * 2.6;
      const y = GAL_Y + 2.5 + Math.floor(i / 3) * 1.15;
      B.dark.add(box(0.16, 1.0, 1.7, 16.75, y, z));
      B.decal.addRaw(monitorQuad(16.63, y, z, 1.55, 0.9));
    }

    // cantilever struts under the slab
    for (const z of [GAL_Z0 + 1.5, gz, GAL_Z1 - 1.5]) {
      B.steel.add(box(4.4, 0.42, 0.6, 14.6, 3.85, z, 0, 0, 0.42));
      B.steel.add(box(0.5, 2.2, 0.5, HX - 0.25, 3.4, z));
    }
    // Cool spill strip along the outer lip of the slab. This used to be a
    // full-size panel across the whole underside, which bloomed into one solid
    // white bar across the frame; a narrow strip reads as a fixture instead.
    B.cool.add(box(0.5, 0.05, gd - 1.0, gcx - gw * 0.5 + 0.9, GAL_Y - 0.66, gz));
  }

  // -------------------------------------------------------------------------
  // 2f. Catwalks + caged ladder
  // -------------------------------------------------------------------------
  function railing(x0, z0, x1, z1, y, posts) {
    const dx = x1 - x0, dz = z1 - z0;
    const len = Math.hypot(dx, dz);
    const ang = Math.atan2(dx, dz);
    B.alloy.add(place(new THREE.CylinderGeometry(0.055, 0.055, len, 6), (x0 + x1) / 2, y + 1.1, (z0 + z1) / 2, Math.PI / 2, ang));
    B.alloy.add(place(new THREE.CylinderGeometry(0.04, 0.04, len, 6), (x0 + x1) / 2, y + 0.6, (z0 + z1) / 2, Math.PI / 2, ang));
    for (let i = 0; i <= posts; i++) {
      const t = i / posts;
      B.alloy.add(cyl(0.05, 0.05, 1.15, 6, x0 + dx * t, y + 0.575, z0 + dz * t));
    }
    B.steel.add(place(new THREE.BoxGeometry(0.05, 0.16, len), (x0 + x1) / 2, y + 0.08, (z0 + z1) / 2, 0, ang));
  }
  {
    const cy = 9.4;
    // long catwalk hugging the -X wall
    B.grating.add(plane(1.8, HZ * 2 - 1.0, 3, 40, -HX + 0.9, cy, 0, -Math.PI / 2));
    B.steel.add(box(0.14, 0.42, HZ * 2 - 1.0, -HX + 1.78, cy - 0.22, 0));
    B.steel.add(box(0.14, 0.42, HZ * 2 - 1.0, -HX + 0.08, cy - 0.22, 0));
    railing(-HX + 1.78, -HZ + 0.5, -HX + 1.78, HZ - 0.5, cy, 21);
    for (let z = -20; z <= 20; z += 4) {
      B.steel.add(box(1.7, 0.22, 0.3, -HX + 0.9, cy - 0.5, z, 0, 0, 0));
      B.steel.add(box(1.5, 0.2, 0.24, -HX + 0.85, cy - 0.95, z, 0, 0, 0.55));
    }
    // cross catwalk
    B.grating.add(plane(HX + 15.0, 1.6, 30, 3, 0.5, cy, 13.6, -Math.PI / 2));
    B.steel.add(box(HX + 15.0, 0.42, 0.14, 0.5, cy - 0.22, 12.82));
    B.steel.add(box(HX + 15.0, 0.42, 0.14, 0.5, cy - 0.22, 14.38));
    railing(-HX + 1.9, 12.82, HX - 0.9, 12.82, cy, 16);
    railing(-HX + 1.9, 14.38, HX - 0.9, 14.38, cy, 16);
    for (let x = -13; x <= 13; x += 5.2) B.steel.add(cyl(0.09, 0.09, 5.6, 6, x, cy + 2.6, 13.6));

    // caged ladder up to the catwalk
    const lz = 18.6, lx = -HX + 0.75;
    for (const o of [-0.28, 0.28]) B.alloy.add(cyl(0.05, 0.05, cy + 1.1, 6, lx, (cy + 1.1) / 2, lz + o));
    for (let i = 0; i < 30; i++) B.alloy.add(tubeCyl(0.035, 0.56, 5, lx, 0.35 + i * 0.32, lz, 'z'));
    for (let i = 0; i < 8; i++) {
      const g = new THREE.TorusGeometry(0.42, 0.028, 5, 12, Math.PI * 1.15);
      B.alloy.add(place(g, lx + 0.35, 2.6 + i * 1.0, lz, 0, Math.PI / 2, Math.PI * 0.42));
    }
    collider(lx - 0.5, 0, lz - 0.6, lx + 0.85, 3.0, lz + 0.6);
  }

  // -------------------------------------------------------------------------
  // 2g. Ventilation ducts
  // -------------------------------------------------------------------------
  for (const dx of [-6.5, 6.5]) {
    B.alloy.add(box(1.5, 1.5, 38, dx, 13.0, 0));
    for (let z = -18; z <= 18; z += 3.2) B.alloy.add(box(1.68, 1.68, 0.18, dx, 13.0, z));
    for (let z = -16; z <= 16; z += 8) {
      B.dark.add(box(1.3, 0.1, 1.2, dx, 12.23, z));
      for (let k = 0; k < 5; k++) B.alloy.add(box(1.25, 0.06, 0.12, dx, 12.2, z - 0.5 + k * 0.25, 0.5));
    }
    B.alloy.add(box(1.5, 2.6, 1.5, dx, 14.2, -19.7), box(1.5, 2.6, 1.5, dx, 14.2, 19.7));
    for (let z = -17; z <= 17; z += 4) {
      B.steel.add(box(0.1, 2.0, 0.14, dx - 0.82, 14.0, z), box(0.1, 2.0, 0.14, dx + 0.82, 14.0, z));
      B.steel.add(box(1.9, 0.14, 0.14, dx, 14.95, z));
    }
  }

  // -------------------------------------------------------------------------
  // 2h. Cable runs, conduit bundles, floor snakes
  // -------------------------------------------------------------------------
  for (const sx of [-1, 1]) {
    const wx = sx * (HX - 0.42);
    for (let k = 0; k < 4; k++) {
      B.rubber.add(tubeCyl(0.075, HZ * 2 - 1.2, 6, wx - sx * (k % 2) * 0.18, 0.36 + Math.floor(k / 2) * 0.19, 0, 'z'));
    }
    for (let k = 0; k < 5; k++) {
      // 'z' not 'x': these run the LENGTH of the chamber against the side
      // walls. With 'x' the 42.8 m run was laid across the room at the
      // aperture sill (3.0) and drew five bars straight through the ring.
      B.alloy.add(tubeCyl(0.105, HZ * 2 - 1.2, 7, sx * (HX - 0.32), 3.0 + k * 0.28, 0, 'z'));
    }
    for (let z = -20; z <= 20; z += 2.5) {
      B.steel.add(box(0.5, 0.1, 0.14, sx * (HX - 0.28), 2.86, z));
      B.steel.add(box(0.5, 0.12, 0.14, sx * (HX - 0.28), 0.22, z));
    }
    // emergency floor strips recessed at the wall base
    for (let z = -20.5; z <= 20.5; z += 3.0) {
      B.cool.add(box(0.05, 0.1, 1.7, sx * (HX - 0.06), 0.30, z));
    }
  }
  // ceiling catenaries between trusses
  {
    const pts = [];
    for (let i = 0; i < 5; i++) {
      const z = -14 + i * 7.5;
      for (let k = 0; k < 3; k++) {
        const sag = 1.1 + k * 0.25;
        const off = -1.4 + k * 1.4;
        pts.length = 0;
        const curve = new THREE.CatmullRomCurve3([
          new THREE.Vector3(-HX + 0.6, 13.9, z + off * 0.2),
          new THREE.Vector3(-HX * 0.45, 13.9 - sag, z + off * 0.5),
          new THREE.Vector3(0, 13.9 - sag * 1.25, z + off),
          new THREE.Vector3(HX * 0.45, 13.9 - sag, z + off * 0.5),
          new THREE.Vector3(HX - 0.6, 13.9, z + off * 0.2),
        ]);
        B.rubber.add(new THREE.TubeGeometry(curve, 26, 0.055, 5, false));
      }
    }
  }
  // heavy trunk cable from the console pedestal up onto the dais
  {
    const curve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(CONSOLE_POS[0] - 0.1, 0.12, CONSOLE_POS[2] - 0.5),
      new THREE.Vector3(2.4, 0.12, -2.6),
      new THREE.Vector3(2.9, 0.12, -3.6),
      ...(() => {
        const a = [];
        for (let i = 0; i <= 6; i++) {
          const t = i / 6;
          const [x, y, z] = onRamp(3.0 + Math.sin(t * 3) * 0.35, t, 0.12);
          a.push(new THREE.Vector3(x, y, z));
        }
        return a;
      })(),
      new THREE.Vector3(3.4, DAIS_Y + 0.12, -12.9),
      // up the transit ramp and onto the raised deck
      new THREE.Vector3(3.55, DAIS_Y + 0.5, -13.9),
      new THREE.Vector3(3.7, PLAT_Y + 0.12, -15.1),
      new THREE.Vector3(4.6, PLAT_Y + 0.12, -16.2),
    ]);
    B.rubber.add(new THREE.TubeGeometry(curve, 60, 0.095, 6, false));
    for (const sx of [-1, 1]) {
      const c2 = new THREE.CatmullRomCurve3([
        new THREE.Vector3(sx * (HX - 0.6), 0.12, -18),
        new THREE.Vector3(sx * 12.5, 0.12, -17.2),
        new THREE.Vector3(sx * 10.5, 0.12, -15.5),
        new THREE.Vector3(sx * 9.6, 0.9, -15.0),
        new THREE.Vector3(sx * 9.3, PLAT_Y + 0.1, -15.4),
        new THREE.Vector3(sx * 8.2, PLAT_Y + 0.1, -16.4),
      ]);
      B.rubber.add(new THREE.TubeGeometry(c2, 44, 0.075, 6, false));
    }
  }

  // -------------------------------------------------------------------------
  // 2i. Dialling console
  // -------------------------------------------------------------------------
  const consolePosition = new THREE.Vector3(CONSOLE_POS[0], CONSOLE_POS[1], CONSOLE_POS[2]);
  {
    const cx = CONSOLE_POS[0], cz = CONSOLE_POS[2];

    // One body, not a stack of plates. Everything above the cap is positioned
    // from CAP_Y and the deck's own normal, so the parts stay welded together
    // if any of it moves. The player approaches from +Z; that is the front.
    const CAP_Y = 1.24;                                // top face of the cap
    const TILT = 0.34;                                 // ~19.5° work surface
    const nY = Math.cos(TILT), nZ = Math.sin(TILT);    // the deck's normal

    B.dark.add(box(1.7, 0.12, 1.25, cx, 0.06, cz));                      // floor plinth
    B.alloy.add(box(1.45, 1.0, 1.0, cx, 0.62, cz));                      // body
    B.alloy.add(box(1.6, 0.14, 1.12, cx, CAP_Y - 0.07, cz));             // cap
    B.dark.add(box(1.32, 0.5, 0.16, cx, 0.62, cz + 0.5));                // vent slot
    for (let k = 0; k < 6; k++) B.alloy.add(box(1.3, 0.04, 0.08, cx, 0.42 + k * 0.08, cz + 0.53));

    // Angled lectern deck. TILT is POSITIVE so the near edge sits low and the
    // far edge rises — a surface you read from the front. Negative tilt raises
    // the near lip into a wall that hides the buttons behind it.
    const deckY = 1.42, deckZ = cz + 0.10;
    B.alloy.add(box(1.55, 0.16, 0.92, cx, deckY, deckZ, TILT));
    const panY = deckY + 0.06 * nY, panZ = deckZ + 0.06 * nZ;
    B.dark.add(box(1.32, 0.06, 0.72, cx, panY, panZ, TILT));             // recessed panel
    // Control buttons standing proud of the recess. lz runs up the deck, so it
    // moves a button -lz*nZ in Y and +lz*nY in Z — the deck's own axes.
    const btnY = panY + 0.055 * nY, btnZ = panZ + 0.055 * nZ;
    for (let r = 0; r < 3; r++) {
      for (let c2 = 0; c2 < 7; c2++) {
        const lx = -0.55 + c2 * 0.185, lz = -0.2 + r * 0.2;
        B.alloy.add(box(0.11, 0.05, 0.11, cx + lx, btnY - lz * nZ, btnZ + lz * nY, TILT));
      }
    }

    // Readout: a back panel standing on the cap with the screen on its front
    // face and a hood over the top. It was a bare plane floating at y 1.79
    // facing upward at the ceiling, which is why nothing read as a monitor.
    B.alloy.add(box(1.4, 0.78, 0.20, cx, CAP_Y + 0.39, cz - 0.46));      // back panel
    B.warm.addRaw(place(new THREE.PlaneGeometry(1.15, 0.42), cx, CAP_Y + 0.56, cz - 0.355));
    B.alloy.add(box(1.34, 0.08, 0.30, cx, CAP_Y + 0.82, cz - 0.40));     // visor hood

    // grab rails
    for (const sx of [-1, 1]) {
      B.alloy.add(tubeCyl(0.04, 0.95, 6, cx + sx * 0.8, 1.05, cz + 0.05, 'x'));
      B.alloy.add(cyl(0.04, 0.04, 0.22, 6, cx + sx * 0.8, 1.16, cz + 0.5));
      B.alloy.add(cyl(0.04, 0.04, 0.22, 6, cx + sx * 0.8, 1.16, cz - 0.4));
    }
    B.hazard.add(box(1.75, 0.1, 1.3, cx, 0.015, cz));                    // painted footprint
    collider(cx - 0.85, 0, cz - 0.65, cx + 0.85, 1.5, cz + 0.65);
  }

  // -------------------------------------------------------------------------
  // 2j. Floor markings & wall stencils
  // -------------------------------------------------------------------------
  function decalQuad(cell, x, y, z, w, h, rx, ry, rz) {
    const g = new THREE.PlaneGeometry(w, h);
    const { u0, v0, s } = stencilUV(cell);
    const uv = g.attributes.uv;
    for (let i = 0; i < uv.count; i++) {
      uv.setXY(i, u0 + uv.getX(i) * s, v0 + uv.getY(i) * s);
    }
    return place(g, x, y, z, rx, ry, rz);
  }
  function monitorQuad(x, y, z, w, h) {
    return place(new THREE.PlaneGeometry(w, h), x, y, z, 0, -Math.PI / 2, 0);
  }
  const FLAT = -Math.PI / 2;
  const FY = 0.014;
  {
    // lane lines flanking the walking route to the ramp
    for (const sx of [-1, 1]) {
      for (let z = -2.5; z < 20; z += 2.4) {
        B.decal.addRaw(decalQuad(0, sx * 7.5, FY, z, 0.55, 2.4, FLAT));
      }
    }
    // dashed centre line
    for (let z = 0; z < 19; z += 2.4) B.decal.addRaw(decalQuad(1, 0, FY, z, 0.5, 2.4, FLAT));
    // keep-clear box at the ramp foot
    for (let i = 0; i < 4; i++) {
      B.decal.addRaw(decalQuad(3, -4.5 + i * 3.0, FY, -1.6, 3.0, 3.0, FLAT));
    }
    // hazard chevron bands: ramp threshold and door threshold
    for (let i = -3; i <= 3; i++) {
      B.decal.addRaw(decalQuad(2, i * 1.9, FY, RAMP_Z + 0.6, 1.9, 1.6, FLAT, 0, 0));
      B.decal.addRaw(decalQuad(2, i * 1.9, FY, HZ - 2.0, 1.9, 1.6, FLAT, 0, Math.PI));
    }
    // caution bands across the dais flank alcove mouths
    for (const sx of [-1, 1]) {
      for (let i = 0; i < 4; i++) {
        B.decal.addRaw(decalQuad(13, sx * (DAIS_HX + 0.9), FY, -14 - i * 2.0, 1.7, 2.0, FLAT));
      }
    }
    // bay numerals and marks stencilled on the floor
    B.decal.addRaw(decalQuad(4, -10.5, FY, 8.0, 2.2, 2.2, FLAT));
    B.decal.addRaw(decalQuad(5, 10.5, FY, 8.0, 2.2, 2.2, FLAT));
    B.decal.addRaw(decalQuad(6, -10.5, FY, -6.0, 2.2, 2.2, FLAT));
    B.decal.addRaw(decalQuad(12, 0, FY, -6.5, 2.4, 2.4, FLAT));
    for (const [tx, tz] of [[-13, 2], [13, 2], [-13, -8], [13, -8], [-12, 16], [12, 16]]) {
      B.decal.addRaw(decalQuad(14, tx, FY, tz, 0.9, 0.9, FLAT));
    }
    // Transit deck markings, kept to the flanks. Anything painted across the
    // walk-through reads at a grazing angle as a bright bar under the circle —
    // which is the arch silhouette we just spent this work removing.
    for (const sx of [-1, 1]) {
      for (let i = 0; i < 3; i++) {
        B.decal.addRaw(decalQuad(13, sx * 8.25, PLAT_Y + FY, -15.6 - i * 2.0, 1.2, 2.0, FLAT));
      }
    }

    // ---- wall signage ----
    const wallDecal = (cell, sx, y, z, w, h) =>
      B.decal.addRaw(decalQuad(cell, sx * (HX - 0.06), y, z, w, h, 0, sx > 0 ? -Math.PI / 2 : Math.PI / 2));
    wallDecal(4, -1, 3.4, -6.0, 1.9, 1.9);
    wallDecal(8, -1, 3.2, 2.0, 1.5, 1.5);
    wallDecal(9, -1, 3.2, 9.5, 1.5, 1.5);
    wallDecal(5, -1, 3.4, 15.5, 1.9, 1.9);
    wallDecal(10, -1, 3.2, -14.0, 1.5, 1.5);
    wallDecal(6, 1, 3.4, -6.5, 1.9, 1.9);
    wallDecal(11, 1, 3.2, -13.0, 1.6, 1.6);
    wallDecal(7, 1, 3.4, 16.0, 1.9, 1.9);
    wallDecal(8, 1, 3.2, 10.5, 1.5, 1.5);
    // caution bands on the pilaster bases
    for (let i = 0; i <= 10; i++) {
      const z = -20 + i * 4;
      for (const sx of [-1, 1]) {
        B.decal.addRaw(decalQuad(13, sx * (HX - 0.56), 0.75, z, 1.0, 1.4, 0, sx > 0 ? -Math.PI / 2 : Math.PI / 2));
      }
    }
    // door-side marks
    B.decal.addRaw(decalQuad(12, -DOOR_HW - 2.2, 4.5, HZ - 0.06, 2.0, 2.0, 0, Math.PI, Math.PI));
    B.decal.addRaw(decalQuad(7, DOOR_HW + 2.2, 4.5, HZ - 0.06, 2.2, 2.2, 0, Math.PI, 0));
    // big numerals on the dais face
    B.decal.addRaw(decalQuad(4, -5.4, 1.15, DAIS_Z - 0.12, 1.3, 1.3, 0, 0, 0));
    B.decal.addRaw(decalQuad(5, 5.4, 1.15, DAIS_Z - 0.12, 1.3, 1.3, 0, 0, 0));
  }

  // =========================================================================
  // 3. Merge the static buckets into meshes
  // =========================================================================
  const meshes = [];
  function finish(bucket, material, opts = {}) {
    const g = bucket.merge();
    if (!g) return null;
    if (opts.bake !== false) bake(g, opts.gain ?? 1);
    const m = new THREE.Mesh(g, material);
    m.castShadow = !!opts.cast;
    m.receiveShadow = opts.receive !== false;
    m.matrixAutoUpdate = false;
    m.updateMatrix();
    group.add(m);
    meshes.push(m);
    disposables.push(g);
    return m;
  }

  finish(B.concrete, M.concrete, { cast: true });
  finish(B.rock, M.rock);
  finish(B.steel, M.steel, { cast: true });
  finish(B.alloy, M.alloy, { cast: true });
  finish(B.tread, M.tread);
  finish(B.hazard, M.hazard, { cast: true });
  finish(B.rubber, M.rubber);
  finish(B.grating, M.grating);
  finish(B.dark, M.darkTrim);
  finish(B.decal, M.stencil, { gain: 1.15, receive: false });
  finish(B.cool, M.coolStrip, { bake: false, receive: false });
  finish(B.warm, M.readout, { bake: false, receive: false });
  finish(B.glass, M.glass, { bake: false, receive: false });

  // =========================================================================
  // 4. Instanced props
  // =========================================================================
  const instanced = [];
  const propMats = [];
  const propMat = (base, tint) => {
    const m = base.clone();
    m.vertexColors = false;
    if (tint !== undefined) m.color = new THREE.Color(tint);
    propMats.push(m);
    return m;
  };

  /** Tint an instance from the baked light field (top-lit approximation). */
  function tintInstance(mesh, i, x, y, z, scale = 1) {
    irradiance(x, y, z, 0, 1, 0, _irr);
    const ao = occlusion(x, y, z, 1);
    _c.setRGB(
      (AMBIENT[0] + _irr[0]) * ao * scale,
      (AMBIENT[1] + _irr[1]) * ao * scale,
      (AMBIENT[2] + _irr[2]) * ao * scale
    );
    mesh.setColorAt(i, _c);
  }

  function addInstanced(geo, mat, placements, opts = {}) {
    const im = new THREE.InstancedMesh(geo, mat, placements.length);
    im.castShadow = !!opts.cast;
    im.receiveShadow = opts.receive !== false;
    for (let i = 0; i < placements.length; i++) {
      const pl = placements[i];
      _eul.set(pl[3] || 0, pl[4] || 0, pl[5] || 0, 'YXZ');
      _q.setFromEuler(_eul);
      const sc = pl[6] || 1;
      _m4.compose(_p.set(pl[0], pl[1], pl[2]), _q, _s.set(sc, sc, sc));
      im.setMatrixAt(i, _m4);
      tintInstance(im, i, pl[0], pl[1] + (opts.tintY || 0), pl[2], opts.tintGain ?? 1);
    }
    im.instanceMatrix.needsUpdate = true;
    if (im.instanceColor) im.instanceColor.needsUpdate = true;
    group.add(im);
    instanced.push(im);
    disposables.push(geo);
    return im;
  }

  // ---- caged sodium work lamp ------------------------------------------
  function lampGeometry(stem) {
    const parts = [];
    parts.push(cyl(0.30, 0.46, 0.34, 12, 0, -0.17, 0));                 // shade
    parts.push(cyl(0.30, 0.30, 0.1, 12, 0, 0.03, 0));                   // collar
    parts.push(cyl(0.16, 0.16, 0.16, 8, 0, 0.14, 0));                   // socket
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * TAU;
      parts.push(box(0.035, 0.42, 0.035, Math.cos(a) * 0.4, -0.32, Math.sin(a) * 0.4));
    }
    parts.push(place(new THREE.TorusGeometry(0.4, 0.022, 5, 14), 0, -0.5, 0, Math.PI / 2));
    parts.push(place(new THREE.TorusGeometry(0.31, 0.02, 5, 14), 0, -0.15, 0, Math.PI / 2));
    if (stem > 0) {
      parts.push(cyl(0.045, 0.045, stem, 6, 0, 0.2 + stem / 2, 0));
      parts.push(box(0.3, 0.1, 0.3, 0, 0.2 + stem, 0));
    }
    for (const p of parts) worldUV(p, 0.9);
    const g = mergeGeometries(parts, false);
    for (const p of parts) p.dispose();
    return g;
  }
  const lampMat = propMat(M.alloy, 0x6c737c);
  const ceilLampGeo = lampGeometry(1.5);
  addInstanced(ceilLampGeo, lampMat, ceilLamps.map(([x, y, z]) => [x, y, z]), { cast: true, tintY: 0.6 });

  // wall lamps hang off a bracket arm
  function wallLampGeometry() {
    const parts = [];
    const core = lampGeometry(0);
    parts.push(core);
    parts.push(box(0.22, 0.22, 0.9, 0, 0.45, -0.45));
    parts.push(box(0.4, 0.5, 0.16, 0, 0.5, -0.86));
    parts.push(box(0.16, 0.6, 0.16, 0, 0.35, -0.72, 0.7));
    for (let i = 1; i < parts.length; i++) worldUV(parts[i], 0.9);
    const g = mergeGeometries(parts, false);
    for (const p of parts) p.dispose();
    return g;
  }
  const wallLampGeo = wallLampGeometry();
  addInstanced(wallLampGeo, lampMat, wallLamps.map(([x, y, z, ry]) => [x, y, z, 0, ry]), { cast: false, tintY: 0.3 });

  // ---- bulbs -------------------------------------------------------------
  const bulbGeo = new THREE.SphereGeometry(0.19, 10, 8);
  const allBulbs = [
    ...ceilLamps.map(([x, y, z]) => [x, y - 0.16, z]),
    ...wallLamps.map(([x, y, z]) => [x, y - 0.16, z]),
  ];
  const bulbMesh = new THREE.InstancedMesh(bulbGeo, M.bulb, allBulbs.length);
  for (let i = 0; i < allBulbs.length; i++) {
    _q.identity();
    _m4.compose(_p.set(allBulbs[i][0], allBulbs[i][1], allBulbs[i][2]), _q, _s.set(1, 1, 1));
    bulbMesh.setMatrixAt(i, _m4);
  }
  bulbMesh.instanceMatrix.needsUpdate = true;
  group.add(bulbMesh);
  instanced.push(bulbMesh);
  disposables.push(bulbGeo);

  // ---- lamp haloes as a single Points cloud ------------------------------
  {
    const haloPos = [];
    const haloCol = [];
    for (const [x, y, z] of allBulbs) { haloPos.push(x, y, z); haloCol.push(1.5, 1.0, 0.48); }
    for (let z = GAL_Z0 + 1.2; z <= GAL_Z1 - 1.2; z += 2.0) { haloPos.push(12.5, 7.4, z); haloCol.push(0.30, 0.55, 1.05); }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(haloPos, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(haloCol, 3));
    const mat = new THREE.PointsMaterial({
      size: 2.6, map: glowSprite({ size: 128, power: 2.4 }), vertexColors: true,
      transparent: true, blending: THREE.AdditiveBlending, depthWrite: false,
      sizeAttenuation: true, fog: false,
    });
    propMats.push(mat);
    const pts = new THREE.Points(g, mat);
    pts.frustumCulled = false;
    group.add(pts);
    disposables.push(g);
  }

  // ---- klaxon beacons ----------------------------------------------------
  const klaxonSpots = [];
  for (const z of [-19, -8, 2, 12, 20]) {
    klaxonSpots.push([-HX + 0.45, 8.4, z, 0, Math.PI / 2]);
    klaxonSpots.push([HX - 0.45, 8.4, z, 0, -Math.PI / 2]);
  }
  klaxonSpots.push([-DOOR_HW - 1.4, DOOR_H + 1.2, HZ - 0.6, 0, Math.PI]);
  klaxonSpots.push([DOOR_HW + 1.4, DOOR_H + 1.2, HZ - 0.6, 0, Math.PI]);
  klaxonSpots.push([-6.0, DAIS_Y + 6.4, -HZ + 0.5, 0, 0]);
  klaxonSpots.push([6.0, DAIS_Y + 6.4, -HZ + 0.5, 0, 0]);
  {
    const housing = mergeGeometries([
      worldUV(box(0.62, 0.5, 0.34, 0, 0, -0.17), 0.9),
      worldUV(box(0.7, 0.14, 0.42, 0, 0.3, -0.16), 0.9),
      worldUV(box(0.16, 0.5, 0.2, -0.34, 0, -0.1), 0.9),
      worldUV(box(0.16, 0.5, 0.2, 0.34, 0, -0.1), 0.9),
    ], false);
    addInstanced(housing, propMat(M.steel, 0x5a6069), klaxonSpots, { tintY: 0 });
  }
  const domeGeo = new THREE.SphereGeometry(0.24, 14, 9, 0, TAU, 0, Math.PI / 2);
  domeGeo.rotateX(Math.PI / 2);
  const klaxonMesh = new THREE.InstancedMesh(domeGeo, M.klaxon, klaxonSpots.length);
  for (let i = 0; i < klaxonSpots.length; i++) {
    const pl = klaxonSpots[i];
    _eul.set(pl[3], pl[4], 0, 'YXZ');
    _q.setFromEuler(_eul);
    _m4.compose(_p.set(pl[0], pl[1], pl[2]), _q, _s.set(1, 1, 1));
    klaxonMesh.setMatrixAt(i, _m4);
  }
  klaxonMesh.instanceMatrix.needsUpdate = true;
  group.add(klaxonMesh);
  instanced.push(klaxonMesh);
  disposables.push(domeGeo);

  // ---- crates, cases, spools --------------------------------------------
  function crateGeometry(w, h, d) {
    const parts = [box(w, h, d, 0, h / 2, 0)];
    const t = 0.07;
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
      parts.push(box(0.13, h + 0.02, 0.13, sx * (w / 2 - 0.05), h / 2, sz * (d / 2 - 0.05)));
    }
    parts.push(box(w + 0.06, 0.12, d + 0.06, 0, h - 0.12, 0));
    parts.push(box(w * 0.5, 0.06, d * 0.5, 0, h + t / 2, 0));
    for (const p of parts) worldUV(p, 0.7);
    const g = mergeGeometries(parts, false);
    for (const p of parts) p.dispose();
    return g;
  }
  {
    const crateGeo = crateGeometry(1.25, 0.95, 0.95);
    const caseGeo = crateGeometry(0.85, 0.52, 0.6);
    const cratePl = [];
    const casePl = [];
    // clustered against the walls and in the alcoves either side of the dais
    const zones = [
      [-14.5, -19.5, -14.5, 1], [14.5, -19.5, -14.5, 1],
      [-14.8, -4, 8, 1], [14.8, 1, 11, 1],
      [-11.5, 18, 20.5, 1], [11.0, 18, 20.5, 1],
      [-15.0, -11, -8, 1], [12.5, -6, -2, 1],
    ];
    for (const [zx, z0, z1, n] of zones) {
      const count = 3 + Math.floor(R() * 3);
      for (let i = 0; i < count * n; i++) {
        const z = lerp(z0, z1, R());
        const x = zx + (R() - 0.5) * 2.2;
        const stack = R() < 0.22;
        const yaw = (R() - 0.5) * 0.5;
        cratePl.push([x, 0, z, 0, yaw, 0, 0.85 + R() * 0.4]);
        collider(x - 0.85, 0, z - 0.75, x + 0.85, stack ? 1.9 : 1.0, z + 0.75);
        if (stack) cratePl.push([x + (R() - 0.5) * 0.2, 0.95, z + (R() - 0.5) * 0.2, 0, yaw + (R() - 0.5) * 0.4, 0, 0.9]);
        if (R() < 0.5) {
          const cx2 = x + (R() - 0.5) * 2.4, cz2 = z + (R() - 0.5) * 1.6;
          casePl.push([cx2, 0, cz2, 0, R() * TAU, 0, 0.9 + R() * 0.3]);
        }
      }
    }
    addInstanced(crateGeo, propMat(M.steel, 0x5f666e), cratePl, { cast: true, tintY: 0.8 });
    addInstanced(caseGeo, propMat(M.alloy, 0x7b828b), casePl, { cast: true, tintY: 0.45 });

    // cable spools
    const spool = mergeGeometries([
      worldUV(cyl(0.9, 0.9, 0.12, 16, 0, 0.55, 0, Math.PI / 2), 0.7),
      worldUV(cyl(0.9, 0.9, 0.12, 16, 0, 0.55, 0.62, Math.PI / 2), 0.7),
      worldUV(cyl(0.55, 0.55, 0.6, 14, 0, 0.55, 0.31, Math.PI / 2), 0.7),
    ], false);
    const spoolPl = [
      [-13.8, 0, -16.5, 0, 0.4, 0, 1], [-12.2, 0, -18.6, 0, 1.1, 0, 0.9],
      [13.6, 0, -17.5, 0, -0.3, 0, 1.05], [-14.6, 0, 5.5, 0, 0.9, 0, 0.95],
      [13.9, 0, 19.0, 0, 2.2, 0, 1],
    ];
    addInstanced(spool, propMat(M.rubber, 0x33383f), spoolPl, { cast: true, tintY: 0.6 });
    for (const p of spoolPl) collider(p[0] - 0.95, 0, p[2] - 0.6, p[0] + 0.95, 1.4, p[2] + 0.6);
  }

  // ---- wheeled instrument carts -----------------------------------------
  {
    const cartBody = [];
    const cartWheel = [];
    const cartScreen = [];
    const mk = (ox, oz, yaw) => {
      const put = (arr, g) => arr.push(place(g, ox, 0, oz, 0, yaw));
      const local = (g) => g;
      put(cartBody, local(box(1.0, 0.06, 0.68, 0, 0.32, 0)));
      put(cartBody, local(box(1.0, 0.06, 0.68, 0, 0.72, 0)));
      put(cartBody, local(box(1.04, 0.08, 0.72, 0, 1.02, 0)));
      for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
        put(cartBody, local(cyl(0.03, 0.03, 1.0, 6, sx * 0.46, 0.55, sz * 0.3)));
      }
      put(cartBody, local(box(0.06, 0.5, 0.06, -0.46, 1.3, 0.28)));
      put(cartBody, local(box(0.06, 0.5, 0.06, -0.46, 1.3, -0.28)));
      put(cartBody, local(tubeCyl(0.035, 0.62, 6, -0.46, 1.55, 0, 'x')));
      // instrument stack
      put(cartBody, local(box(0.86, 0.26, 0.56, 0.02, 1.16, 0)));
      put(cartBody, local(box(0.86, 0.22, 0.56, 0.02, 1.4, 0)));
      for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
        put(cartWheel, local(cyl(0.11, 0.11, 0.07, 10, sx * 0.42, 0.11, sz * 0.26, 0, 0, Math.PI / 2)));
        put(cartWheel, local(box(0.07, 0.16, 0.07, sx * 0.42, 0.22, sz * 0.26)));
      }
      put(cartScreen, local(place(new THREE.PlaneGeometry(0.5, 0.16), 0.02, 1.42, 0.285)));
    };
    mk(-2.6, 1.8, 0.6);
    mk(6.6, -4.6, -1.1);
    mk(-7.4, -9.0, 2.4);
    for (const g of cartBody) B.alloy.list.push(worldUV(g, 0.8));
    for (const g of cartWheel) B.rubber.list.push(worldUV(g, 0.8));
    for (const g of cartScreen) B.cool.list.push(g);
    for (const [cx, cz] of [[-2.6, 1.8], [6.6, -4.6], [-7.4, -9.0]]) {
      collider(cx - 0.6, 0, cz - 0.5, cx + 0.6, 1.2, cz + 0.5);
    }
    // these buckets were already merged, so flush the extras into their own mesh
    finish(B.alloy, M.alloy, { cast: true });
    finish(B.rubber, M.rubber);
    finish(B.cool, M.coolStrip, { bake: false, receive: false });
  }

  // =========================================================================
  // 5. Volumetric shafts + dust
  // =========================================================================
  {
    const cones = [];
    let si = 0;
    for (const [x, y, z] of ceilLamps) {
      const h = y - 0.4;
      const g = new THREE.CylinderGeometry(0.28, 3.9, h, 18, 1, true);
      g.translate(0, -h / 2, 0);
      g.translate(x, y - 0.15, z);
      const seed = new Float32Array(g.attributes.position.count).fill((si++ % 7) / 7);
      g.setAttribute('aSeed', new THREE.BufferAttribute(seed, 1));
      cones.push(g);
    }
    // Two cool wedges out of the gallery glass. Kept narrow — at 4.2m base
    // they covered a third of the frame in solid additive white.
    for (let i = 0; i < 2; i++) {
      const z = GAL_Z0 + 4 + i * 7;
      const g = new THREE.CylinderGeometry(0.4, 2.1, 7.0, 12, 1, true);
      g.rotateZ(0.55);
      g.translate(9.5, 4.2, z);
      const seed = new Float32Array(g.attributes.position.count).fill(0.5);
      g.setAttribute('aSeed', new THREE.BufferAttribute(seed, 1));
      cones.push(g);
    }
    const merged = mergeGeometries(cones, false);
    for (const g of cones) g.dispose();
    const shaftMesh = new THREE.Mesh(merged, M.shaft);
    shaftMesh.frustumCulled = false;
    shaftMesh.renderOrder = 2;
    group.add(shaftMesh);
    disposables.push(merged);
  }

  {
    const N = 2600;
    const pos = new Float32Array(N * 3);
    const size = new Float32Array(N);
    const bright = new Float32Array(N);
    const phase = new Float32Array(N);
    for (let i = 0; i < N; i++) {
      const x = (R() - 0.5) * (HX * 2 - 2.5);
      const y = R() * 13;
      const z = (R() - 0.5) * (HZ * 2 - 2.5);
      pos[i * 3] = x; pos[i * 3 + 1] = y; pos[i * 3 + 2] = z;
      size[i] = 0.5 + R() * 1.5;
      irradiance(x, y + 0.35, z, 0, 1, 0, _irr);
      bright[i] = clamp((_irr[0] + _irr[1] * 0.6) * 0.85, 0.02, 1.6) * (0.4 + R() * 0.8);
      phase[i] = R();
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('aSize', new THREE.BufferAttribute(size, 1));
    g.setAttribute('aBright', new THREE.BufferAttribute(bright, 1));
    g.setAttribute('aPhase', new THREE.BufferAttribute(phase, 1));
    const pts = new THREE.Points(g, M.dust);
    pts.frustumCulled = false;
    pts.renderOrder = 3;
    group.add(pts);
    disposables.push(g);
  }

  // =========================================================================
  // 6. Dynamic lights — eight total, two casting shadows
  // =========================================================================
  const lights = [];
  const hemi = new THREE.HemisphereLight(0x4a6079, 0x1a130c, 0.5);
  lights.push(hemi);

  // Aimed at the middle of the ring, not at the deck it stands on — the device
  // is dark bronze against a dark wall and needs the key on its mass to read
  // as the focal point of the room.
  const daisSpot = new THREE.SpotLight(0xffc07a, 240, 34, 0.80, 0.5, 1.5);
  daisSpot.position.set(0, 13.5, -11.0);
  daisSpot.target.position.set(0, DAIS_Y + 4.0, RING_Z);
  daisSpot.castShadow = true;
  daisSpot.shadow.mapSize.set(1024, 1024);
  daisSpot.shadow.camera.near = 2;
  daisSpot.shadow.camera.far = 34;
  daisSpot.shadow.bias = -0.0022;
  lights.push(daisSpot, daisSpot.target);

  // Cool rim from behind and below the dais. Pure separation light: it throws
  // an edge on the ring's silhouette so it lifts off the back wall.
  const ringRim = new THREE.SpotLight(0x7fb0ff, 130, 26, 0.95, 0.7, 1.5);
  ringRim.position.set(0, PLAT_Y + 0.9, RING_Z - 5.2);
  ringRim.target.position.set(0, DAIS_Y + 4.2, RING_Z);
  lights.push(ringRim, ringRim.target);

  const floorSpot = new THREE.SpotLight(0xffb473, 70, 30, 0.8, 0.6, 1.6);
  floorSpot.position.set(0, 12.6, 2.5);
  floorSpot.target.position.set(0, 0, 1.0);
  floorSpot.castShadow = true;
  floorSpot.shadow.mapSize.set(1024, 1024);
  floorSpot.shadow.camera.near = 2;
  floorSpot.shadow.camera.far = 30;
  floorSpot.shadow.bias = -0.0022;
  lights.push(floorSpot, floorSpot.target);

  const warmA = new THREE.PointLight(0xffb066, 28, 26, 1.8);
  warmA.position.set(-10.5, 11.6, 12.0);
  const warmB = new THREE.PointLight(0xffb066, 24, 24, 1.8);
  warmB.position.set(10.5, 11.6, -10.5);
  const warmC = new THREE.PointLight(0xffc48a, 16, 18, 1.8);
  warmC.position.set(0, 6.0, -19.0);
  lights.push(warmA, warmB, warmC);

  const coolA = new THREE.PointLight(0x6ba4ff, 26, 26, 1.9);
  coolA.position.set(11.0, 6.6, 0.5);
  const coolB = new THREE.PointLight(0x5f8fd0, 14, 20, 2.0);
  coolB.position.set(0, 2.2, 19.5);
  lights.push(coolA, coolB);

  for (const l of lights) group.add(l);

  // =========================================================================
  // 7. Room-boundary colliders
  // =========================================================================
  const WALL = 0.8;
  collider(-HX - WALL, -1, -HZ - WALL, -HX + 0.8, CEIL, HZ + WALL);
  collider(HX - 0.8, -1, -HZ - WALL, HX + WALL, CEIL, HZ + WALL);
  collider(-HX - WALL, -1, -HZ - WALL, HX + WALL, CEIL, -HZ + 0.8);
  collider(-HX - WALL, -1, HZ - 0.8, HX + WALL, CEIL, HZ + WALL);
  // gallery cantilever struts reach down to head height near the +X wall
  for (const z of [GAL_Z0 + 1.5, (GAL_Z0 + GAL_Z1) / 2, GAL_Z1 - 1.5]) {
    collider(HX - 1.1, 0, z - 0.35, HX - 0.4, 4.6, z + 0.35);
  }
  // The cradle's flank hardware — clamp pockets, buttresses, drive machinery —
  // all of which lives outboard of the bore. Nothing inside |x| = 2.9, so the
  // aperture is a clear 5.8 m walk-through.
  for (const sx of [-1, 1]) {
    collider(sx * 2.9, PLAT_Y, RING_Z + RING_DECK.z0, sx * PLATE_X, PLAT_Y + 2.9, RING_Z + RING_DECK.z1);
  }

  // =========================================================================
  // 8. World record
  // =========================================================================
  bus.emit('interact:register', {
    id: 'console',
    position: consolePosition.clone(),
    radius: 2.6,
    label: 'Use dialling console',
  });

  let alarm = false;
  let alarmT = 0;
  const offPhase = bus.on('phase', ({ phase }) => {
    alarm = phase === Phase.DIALING;
    if (!alarm) {
      M.klaxon.color.setRGB(0.30, 0.035, 0.02);
      alarmT = 0;
    }
  });

  const klaxonIdle = new THREE.Color(0.30, 0.035, 0.02);
  const klaxonHot = new THREE.Color(4.2, 0.42, 0.16);

  function heightAt(x, z) {
    if (x > -DAIS_HX && x < DAIS_HX) {
      if (z <= DAIS_Z) {
        if (z <= PLAT_Z) return PLAT_Y;                       // transit deck
        if (x > -TRAMP_HX && x < TRAMP_HX) {                  // ramp onto it
          return DAIS_Y + (PLAT_Y - DAIS_Y) * ((TRAMP_Z - z) / (TRAMP_Z - PLAT_Z));
        }
        return DAIS_Y;
      }
      if (z < RAMP_Z && x > -RAMP_HX && x < RAMP_HX) {
        return DAIS_Y * ((RAMP_Z - z) / (RAMP_Z - DAIS_Z));
      }
    }
    return 0;
  }

  const world = {
    id: 'facility',
    group,
    colliders,
    heightAt,
    // yaw 0 looks down -Z. The player forward is (-sin yaw, -cos yaw), so this
    // is what puts the ring at the far end of the room in the opening frame.
    spawn: { position: new THREE.Vector3(SPAWN_POS[0], 0, SPAWN_POS[2]), yaw: 0 },
    ringAnchor: { position: new THREE.Vector3(0, DAIS_Y, RING_Z), yaw: 0 },
    consoleAnchor: { position: consolePosition, yaw: 0 },
    /** klaxon control, also driven automatically off the `phase` bus event */
    klaxons: {
      mesh: klaxonMesh,
      material: M.klaxon,
      setAlarm(v) { alarm = !!v; if (!v) M.klaxon.color.copy(klaxonIdle); },
      get alarm() { return alarm; },
    },
    environment: {
      background: new THREE.Color(0x070910),
      fog: new THREE.Fog(0x0a0d14, 7, 76),
      lights,
      exposure: 1.12,
      ambientAudio: 'facility',
    },
    update(dt, elapsed) {
      M.shaft.uniforms.uTime.value = elapsed;
      M.dust.uniforms.uTime.value = elapsed;
      if (alarm) {
        alarmT += dt;
        const k = Math.pow(Math.max(0, Math.sin(alarmT * 6.0)), 3.0);
        M.klaxon.color.copy(klaxonIdle).lerp(klaxonHot, k);
        warmC.intensity = 16 + k * 40;
        warmC.color.setRGB(1.0, 0.42 - k * 0.26, 0.32 - k * 0.24);
      } else if (warmC.intensity !== 16) {
        warmC.intensity = 16;
        warmC.color.setHex(0xffc48a);
      }
      // lazy flicker on one lamp so the room never feels static
      const f = 0.86 + 0.14 * Math.sin(elapsed * 11.3) * Math.sin(elapsed * 3.1);
      warmA.intensity = 28 * f;
    },
    dispose() {
      offPhase();
      bus.emit('interact:clear', { id: 'console' });
      for (const d of disposables) if (d && d.dispose) d.dispose();
      for (const m of propMats) m.dispose();
      M.dispose();
      group.clear();
    },
  };

  return world;
}
