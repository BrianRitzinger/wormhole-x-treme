// The event horizon — a disc of standing liquid held vertically inside the
// ring aperture, and the violent outward burst that forms it.
//
// Four pieces, all procedural, all shader-driven:
//   pool    — the surface itself: domain-warped caustics converging inward,
//             log-polar ripples, a raised meniscus at the rim, view-dependent
//             parallax so the centre reads as receding rather than painted.
//   funnel  — a lathe shell that erupts out along the aperture normal during
//             formation, stalls, and is sucked back into the plane.
//   halo    — an additive annulus just outside the aperture; the visible half
//             of the light spill (a PointLight does the physical half).
//   debris  — a modest point burst riding on top of the eruption.
//
// Everything on this page is authored so the disc is legible from either side
// and degrades to a thin bright sliver edge-on rather than vanishing.

import * as THREE from 'three';
import { bus } from '../core/bus.js';
import { clamp, smoothstep, smootherstep } from '../core/rng.js';

const TAU = Math.PI * 2;

// --- open() timeline, seconds --------------------------------------------
const T_VORTEX_IN = 0.34;   // aperture floods with an unstable vortex
const T_ERUPT = 0.80;   // the core lets go
const T_PEAK = 1.46;   // column fully extended  -> horizon:burst
const T_STALL = 1.86;   // it hangs there
const T_RETRACT = 2.70;   // dragged back into the plane
const T_SETTLE = 3.40;   // residual chop dies    -> horizon:open

// --- close() timeline, seconds -------------------------------------------
const C_DESTAB = 0.44;   // surface tension starts to fail
const C_SUCK = 0.88;   // collapses to a point   -> horizon:close
const C_AFTER = 1.50;   // afterimage burns out

// ---------------------------------------------------------------------------
// Shared GLSL: cheap 2D gradient noise. Deliberately only 2–3 octaves — this
// has to be screenshot through a software rasteriser.
// ---------------------------------------------------------------------------
const GLSL_NOISE = /* glsl */`
  vec2 hash22(vec2 p) {
    p = vec2(dot(p, vec2(127.1, 311.7)), dot(p, vec2(269.5, 183.3)));
    return -1.0 + 2.0 * fract(sin(p) * 43758.5453123);
  }
  float gnoise(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(mix(dot(hash22(i),                 f),
                   dot(hash22(i + vec2(1.0, 0.0)), f - vec2(1.0, 0.0)), u.x),
               mix(dot(hash22(i + vec2(0.0, 1.0)), f - vec2(0.0, 1.0)),
                   dot(hash22(i + vec2(1.0, 1.0)), f - vec2(1.0, 1.0)), u.x), u.y);
  }
  float fbm2o(vec2 p) { return gnoise(p) * 0.66 + gnoise(p * 2.07 + 7.3) * 0.34; }
  float fbm3o(vec2 p) {
    return gnoise(p) * 0.53 + gnoise(p * 2.03 + 11.7) * 0.28 + gnoise(p * 4.11 + 3.1) * 0.19;
  }
`;

// Object-space view direction, derived without inverse()/transpose() so the
// same code works whichever GLSL version three transpiles to.
const GLSL_VIEWDIR = /* glsl */`
  vec3 objViewDir(vec3 localPos) {
    vec4 mv = modelViewMatrix * vec4(localPos, 1.0);
    vec3 q = -mv.xyz;
    mat3 m = mat3(modelViewMatrix);
    return vec3(dot(m[0], q), dot(m[1], q), dot(m[2], q));
  }
`;

// ---------------------------------------------------------------------------
// Geometry helpers
// ---------------------------------------------------------------------------

/** Polar grid annulus (rIn may be 0) with an aPolar = (r01, angle) attribute. */
function polarGrid(rIn, rOut, rings, seg, rimBias = 1.0) {
  const vCount = (rings + 1) * (seg + 1);
  const pos = new Float32Array(vCount * 3);
  const polar = new Float32Array(vCount * 2);
  let k = 0, k2 = 0;
  for (let i = 0; i <= rings; i++) {
    const t = Math.pow(i / rings, rimBias);
    const rr = rIn + (rOut - rIn) * t;
    for (let j = 0; j <= seg; j++) {
      const a = (j / seg) * TAU;
      pos[k++] = Math.cos(a) * rr;
      pos[k++] = Math.sin(a) * rr;
      pos[k++] = 0;
      polar[k2++] = rr / rOut;
      polar[k2++] = a;
    }
  }
  const idx = new Uint32Array(rings * seg * 6);
  let m = 0;
  for (let i = 0; i < rings; i++) {
    for (let j = 0; j < seg; j++) {
      const a = i * (seg + 1) + j, b = a + 1, c = a + seg + 1, d = c + 1;
      idx[m++] = a; idx[m++] = c; idx[m++] = d;
      idx[m++] = a; idx[m++] = d; idx[m++] = b;
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('aPolar', new THREE.BufferAttribute(polar, 2));
  g.setIndex(new THREE.BufferAttribute(idx, 1));
  g.computeBoundingSphere();
  return g;
}

/** Open tube grid parameterised (u = angle 0..1, v = 0 at the plane, 1 at the mouth). */
function tubeGrid(segA, segV) {
  const vCount = (segV + 1) * (segA + 1);
  const pos = new Float32Array(vCount * 3);
  const par = new Float32Array(vCount * 2);
  let k = 0, k2 = 0;
  for (let i = 0; i <= segV; i++) {
    const v = i / segV;
    for (let j = 0; j <= segA; j++) {
      const u = j / segA;
      const a = u * TAU;
      pos[k++] = Math.cos(a);
      pos[k++] = Math.sin(a);
      pos[k++] = v;
      par[k2++] = u;
      par[k2++] = v;
    }
  }
  const idx = new Uint32Array(segV * segA * 6);
  let m = 0;
  for (let i = 0; i < segV; i++) {
    for (let j = 0; j < segA; j++) {
      const a = i * (segA + 1) + j, b = a + 1, c = a + segA + 1, d = c + 1;
      idx[m++] = a; idx[m++] = c; idx[m++] = d;
      idx[m++] = a; idx[m++] = d; idx[m++] = b;
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('aTube', new THREE.BufferAttribute(par, 2));
  g.setIndex(new THREE.BufferAttribute(idx, 1));
  return g;
}

// hoisted scratch for crossed() — no allocation on the hot path
const _c = new THREE.Vector3();
const _n = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _p = new THREE.Vector3();
const _ab = new THREE.Vector3();

export class EventHorizon {
  /**
   * @param {object} opts
   * @param {number} opts.radius   aperture radius, metres
   * @param {number} [opts.height] aperture centre height in ring-local space
   * @param {number} [opts.burstDir] +1 erupts along +Z, -1 along -Z
   */
  constructor({ radius = 3.2, height = 4.0, burstDir = 1 } = {}) {
    this.radius = radius;
    this.isOpen = false;

    this.group = new THREE.Object3D();
    this.group.name = 'event-horizon';

    this._burstLen = radius * 1.95;
    this._t = 0;
    this._phase = 'closed';      // closed | forming | open | closing
    this._resolveOpen = null;
    this._resolveClose = null;
    this._burstFired = false;

    // ---- shared uniforms ------------------------------------------------
    const col = (hex) => ({ value: new THREE.Color(hex) });
    this.u = {
      uTime: { value: 0 },
      uRadius: { value: radius },
      uDeep: col(0x1d5f8c),
      uMid: col(0x4fc9e8),
      uHot: col(0xdff2ff),
      uViolet: col(0x9a63d6),
      uEnergy: { value: 0 },     // 0 calm .. ~2 mid-burst
      uAgitate: { value: 1 },     // turbulence multiplier
      uSpin: { value: 0.35 },
      uVortex: { value: 0 },
      uOpacity: { value: 0 },
      uReveal: { value: 1.2 },   // radial wipe: 1.2 = empty, -0.2 = full
      uSuck: { value: 0 },
      uCalm: { value: 1 },
      uMeniscus: { value: 1 },
      uDir: { value: burstDir < 0 ? -1 : 1 },
      uGain: { value: 1.45 },
    };

    this._buildPool();
    this._buildFunnel();
    this._buildHalo();
    this._buildDebris();

    // The physical half of the light spill.
    this.light = new THREE.PointLight(0x4fc9e8, 0, radius * 9, 2);
    this.light.position.set(0, height, 0);
    this.group.add(this.light);
    this._lightWarm = new THREE.Color(0xdff2ff);
    this._lightCool = new THREE.Color(0x2f9fd8);
    this._lightViolet = new THREE.Color(0x9a63d6);

    for (const m of [this.pool, this.funnel, this.halo, this.debris]) m.position.y = height;
    this.mesh = this.pool;        // the surface other systems test against
    this.setVisible(false);
  }

  // -------------------------------------------------------------------------
  // Build
  // -------------------------------------------------------------------------

  _buildPool() {
    // Rim-biased tessellation: most of the vertices live where the meniscus is.
    const geo = polarGrid(0, this.radius, 40, 96, 0.78);
    geo.boundingSphere.radius = this.radius * 1.6;

    this.poolMat = new THREE.ShaderMaterial({
      uniforms: this.u,
      transparent: true,
      depthWrite: true,
      depthTest: true,
      side: THREE.DoubleSide,
      // nudge toward the camera so we never fight the ring's inner face
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
      vertexShader: /* glsl */`
        attribute vec2 aPolar;
        uniform float uTime, uRadius, uAgitate, uMeniscus, uSuck, uVortex;
        varying vec2 vLocal;
        varying float vR;
        varying vec3 vView;
        varying float vSide;
        varying float vLift;
        ${GLSL_NOISE}
        ${GLSL_VIEWDIR}

        void main() {
          float r = aPolar.x;
          float ang = aPolar.y;
          vec3 pos = position;

          // which side is the camera on? smoothly zero as it crosses the plane
          vec3 camObj = objViewDir(vec3(0.0));
          float side = clamp(camObj.z / (uRadius * 0.5), -1.0, 1.0);
          vSide = side;

          // the surface is pulled toward the centre while the vortex spins up
          pos.xy *= mix(1.0, 0.82, uSuck);

          // raised meniscus where the liquid grips the ring
          float lip = smoothstep(0.70, 1.0, r);
          float bulge = lip * lip * (1.6 - lip) * uMeniscus * uRadius * 0.10;
          // shallow dish so the centre sits behind the rim
          float dish = -(1.0 - r * r) * uRadius * 0.05;
          // travelling swells
          float sw = gnoise(pos.xy * 0.55 + vec2(uTime * 0.19, -uTime * 0.13)) * uRadius * 0.026 * uAgitate;
          sw += gnoise(pos.xy * 1.6 - vec2(uTime * 0.4, uTime * 0.22)) * uRadius * 0.012 * uAgitate;
          // the vortex tears the sheet before it erupts
          sw += sin(ang * 3.0 + uTime * 7.0 - r * 9.0) * uVortex * uRadius * 0.05 * (1.0 - r * 0.5);

          float lift = bulge + dish + sw;
          pos.z += side * lift;
          vLift = lift / uRadius;

          vLocal = pos.xy;
          vR = r;
          vView = objViewDir(pos);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(pos, 1.0);
        }
      `,
      fragmentShader: /* glsl */`
        precision highp float;
        uniform float uTime, uRadius, uEnergy, uAgitate, uSpin, uVortex,
                      uOpacity, uReveal, uSuck, uCalm, uMeniscus;
        uniform vec3 uDeep, uMid, uHot, uViolet;
        uniform float uGain;
        varying vec2 vLocal;
        varying float vR;
        varying vec3 vView;
        varying float vSide;
        varying float vLift;
        ${GLSL_NOISE}

        void main() {
          vec3 vd = normalize(vView);
          float facing = abs(vd.z);
          float fres = pow(1.0 - facing, 3.0);

          vec2 p = vLocal;
          float r = clamp(vR, 0.0, 1.0);
          float ang = atan(p.y, p.x);
          float t = uTime;

          // radial wipe used while the aperture floods (fills rim -> centre)
          float exists = smoothstep(uReveal - 0.02, uReveal + 0.16, r);
          if (exists <= 0.001) discard;

          // parallax: deep layers slide against the surface layers with view
          // angle, so the middle of the disc reads as a receding throat
          vec2 par = vd.xy / max(facing, 0.20);
          float depthMask = 1.0 - r * r;

          // whole surface shears, faster toward the centre — a drain, not a spin
          float swirl = uSpin * t * (0.30 + 0.70 / (r + 0.40)) + uVortex * 3.2 / (r + 0.25);
          float cs = cos(swirl), sn = sin(swirl);
          vec2 q = vec2(p.x * cs - p.y * sn, p.x * sn + p.y * cs);
          q *= mix(1.0, 2.2, uSuck);

          // --- domain warp -------------------------------------------------
          vec2 wq = q * 0.60;
          float w1 = fbm2o(wq + vec2(0.0, t * 0.09));
          float w2 = fbm2o(wq + vec2(5.2, 1.3) - vec2(t * 0.07, 0.0));
          vec2 warp = vec2(w1, w2) * (0.80 + uAgitate * 0.85);

          // --- converging caustics ----------------------------------------
          // two crossfaded copies zoom continuously inward, so features drift
          // toward the centre and disappear instead of scrolling
          float ph = t * 0.30;
          float f1 = fract(ph), f2 = fract(ph + 0.5);
          float bw = abs(1.0 - 2.0 * f1);
          vec2 base = (q + warp) * 0.72 - par * depthMask * 0.60;
          float n1 = fbm3o(base * exp2(f1) + 4.0);
          float n2 = fbm3o(base * exp2(f2) - 9.0);
          float caust = mix(n1, n2, bw);

          // normalise to roughly [-1,1] so the ridge below is a thin crest
          float cn = clamp(caust * 2.4, -1.0, 1.0);

          // specular filaments that catch and release
          float fil = pow(clamp(1.0 - abs(cn), 0.0, 1.0), 6.0);
          float gate = smoothstep(0.10, 0.80, fbm2o(q * 0.32 - vec2(t * 0.13, t * 0.06)) + 0.5);
          fil *= 0.25 + gate * 1.05;

          // --- inward spiralling ripples ----------------------------------
          float lr = log(max(r, 0.035));
          float rip = sin(lr * 9.0 + ang * 2.0 - t * 3.1 + cn * 2.4);
          rip += 0.55 * sin(lr * 15.0 - ang * 3.0 - t * 4.6);
          rip *= smoothstep(0.02, 0.20, r);

          // --- occasional larger travelling swells -------------------------
          float swell = 0.0;
          for (int i = 0; i < 2; i++) {
            float sp = fract(t * 0.13 + float(i) * 0.5);
            float rr = 1.10 - sp * 1.12;
            swell += smoothstep(0.12, 0.0, abs(r - rr)) * (1.0 - sp)
                   * (0.55 + 0.45 * sin(ang * 3.0 + t * 0.8));
          }

          // --- colour ------------------------------------------------------
          float lum = cn * 0.5 + 0.5;
          vec3 col = mix(uDeep * 0.20, uDeep * 1.15, smoothstep(0.05, 0.95, lum));
          col = mix(col, uMid * 0.42, smoothstep(0.55, 1.0, lum) * 0.70);
          // the throat is darker; the outer field catches more light
          col *= mix(0.38, 1.15, smoothstep(0.0, 0.80, r));
          col += uMid * rip * 0.085 * (0.30 + fil);
          col += uHot * fil * (0.32 + uEnergy * 1.1);
          col += uHot * swell * 0.22;
          col += uMid * max(vLift, 0.0) * 2.6;

          // fresnel edge brightening — also what keeps it visible edge-on
          col += mix(uMid, uViolet, 0.45) * fres * (0.35 + uEnergy * 0.7);

          // --- meniscus ------------------------------------------------------
          float lip = smoothstep(0.76, 0.985, r);
          float curl = 0.55 + 0.45 * sin(ang * 9.0 + t * 1.2 + cn * 3.0);
          col += uHot * pow(lip, 3.0) * uMeniscus * (0.30 + 0.32 * curl);
          float fringe = smoothstep(0.88, 1.0, r);
          col = mix(col, uViolet * 1.3, fringe * 0.55 * uMeniscus);

          // --- vortex core -----------------------------------------------
          float core = uVortex * pow(1.0 - smoothstep(0.0, 0.60, r), 3.0);
          col += mix(uHot, uViolet, 0.30) * core * 2.6;
          col *= 1.0 + uEnergy * 0.60;

          // A dozen additive terms stack up well past 1.0 and the pool
          // saturates to a white hole. Roll off softly instead of clamping so
          // the caustic structure survives, then push the peak back above 1
          // by a controlled amount so it still drives the bloom.
          col = (col / (1.0 + col * 0.60)) * uGain;

          float a = uOpacity * exists * smoothstep(1.004, 0.975, r);
          a = clamp(a * (0.88 + fres * 0.40), 0.0, 1.0);
          gl_FragColor = vec4(col, a);
        }
      `,
    });

    this.pool = new THREE.Mesh(geo, this.poolMat);
    this.pool.renderOrder = 4;
    this.group.add(this.pool);
  }

  _buildFunnel() {
    const geo = tubeGrid(72, 34);

    this.funnelMat = new THREE.ShaderMaterial({
      uniforms: Object.assign({
        uLen: { value: 0 },
        uWidth: { value: 0.4 },
        uRagged: { value: 1 },
        uFOpacity: { value: 0 },
      }, this.u),
      transparent: true,
      depthWrite: false,
      depthTest: true,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      vertexShader: /* glsl */`
        attribute vec2 aTube;
        uniform float uTime, uRadius, uLen, uWidth, uRagged, uDir;
        varying float vV;
        varying float vRag;
        varying vec3 vView;
        varying vec3 vNrmObj;
        ${GLSL_NOISE}
        ${GLSL_VIEWDIR}

        void main() {
          float v = aTube.y;
          float a = aTube.x * ${TAU.toFixed(7)};

          // twist: the column screws itself outward
          float tw = (v * 2.6) * (0.5 + uWidth) + uTime * 1.6;
          float aa = a + tw;

          // profile: grips the aperture, necks down, then flares at the mouth
          float neck = mix(0.97, 0.46, smoothstep(0.0, 0.30, v));
          float flare = mix(neck, 1.62, pow(smoothstep(0.28, 1.0, v), 1.25));
          float rad = uRadius * flare * mix(0.55, 1.0, uWidth);

          // ragged, turbulent leading edge
          float n1 = gnoise(vec2(aa * 1.5, v * 3.0 - uTime * 2.4));
          float n2 = gnoise(vec2(aa * 3.4, v * 6.2 - uTime * 3.6));
          float rag = (n1 * 0.62 + n2 * 0.38) * uRagged * (0.12 + v * 1.7);
          vRag = rag;
          rad *= 1.0 + rag * 0.55;

          float z = uLen * pow(v, 0.86) + rag * uRadius * 0.30 * step(0.05, v);
          vec3 pos = vec3(cos(aa) * rad, sin(aa) * rad, z * uDir);

          vNrmObj = vec3(cos(aa), sin(aa), 0.0);
          vV = v;
          vView = objViewDir(pos);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(pos, 1.0);
        }
      `,
      fragmentShader: /* glsl */`
        precision highp float;
        uniform float uTime, uFOpacity, uEnergy, uRagged;
        uniform vec3 uDeep, uMid, uHot, uViolet;
        varying float vV;
        varying float vRag;
        varying vec3 vView;
        varying vec3 vNrmObj;
        ${GLSL_NOISE}

        void main() {
          if (uFOpacity <= 0.002) discard;
          vec3 vd = normalize(vView);
          // grazing the shell means more glowing liquid between us and the far side
          float graze = 1.0 - abs(dot(normalize(vNrmObj), vd));
          float thick = pow(clamp(graze, 0.0, 1.0), 1.6);

          // streaks running up the column
          float st = fbm2o(vec2(vV * 5.0 - uTime * 3.2, atan(vNrmObj.y, vNrmObj.x) * 2.4));
          float streak = 0.55 + 0.75 * pow(clamp(1.0 - abs(st * 2.0), 0.0, 1.0), 3.0);

          vec3 col = mix(uHot, uMid, 0.35);
          col = mix(col, uViolet * 1.5, smoothstep(0.35, 1.0, vV) * 0.75);
          col = mix(col, uHot * 1.4, smoothstep(0.55, 0.95, vV) * 0.45); // hot mouth
          col *= (0.55 + vV * 0.95) * streak * (0.6 + uEnergy * 0.8);

          // ragged dissolve at the leading edge
          float diss = smoothstep(0.80 + vRag * 0.30, 1.02, vV);
          float base = smoothstep(0.0, 0.10, vV);   // hide the seam at the plane

          float a = uFOpacity * (0.16 + thick * 1.05) * streak * base * (1.0 - diss * 0.92);
          a *= clamp(1.0 - vRag * 0.5, 0.05, 1.0);
          gl_FragColor = vec4(col * a, a);
        }
      `,
    });

    this.funnel = new THREE.Mesh(geo, this.funnelMat);
    this.funnel.frustumCulled = false;
    this.funnel.renderOrder = 6;
    this.funnel.visible = false;
    this.group.add(this.funnel);
  }

  _buildHalo() {
    const HALO_IN = 0.985, HALO_OUT = 1.75;
    const geo = polarGrid(this.radius * HALO_IN, this.radius * HALO_OUT, 6, 72, 1.0);
    this.haloMat = new THREE.ShaderMaterial({
      uniforms: Object.assign({
        uHalo: { value: 0 },
        uHaloIn: { value: HALO_IN / HALO_OUT },
      }, this.u),
      transparent: true,
      depthWrite: false,
      depthTest: true,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      vertexShader: /* glsl */`
        attribute vec2 aPolar;
        uniform float uRadius;
        varying vec2 vP;
        void main() {
          vP = aPolar;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */`
        precision highp float;
        uniform float uTime, uHalo, uEnergy, uHaloIn;
        uniform vec3 uMid, uHot, uViolet;
        varying vec2 vP;
        ${GLSL_NOISE}
        void main() {
          if (uHalo <= 0.002) discard;
          float k = clamp((vP.x - uHaloIn) / (1.0 - uHaloIn), 0.0, 1.0);
          float fall = pow(1.0 - k, 3.0);
          float flick = 0.75 + 0.35 * fbm2o(vec2(vP.y * 2.2, uTime * 0.9));
          vec3 col = mix(mix(uHot, uMid, 0.4), uViolet, smoothstep(0.0, 0.7, k) * 0.7);
          float a = fall * uHalo * flick * (0.5 + uEnergy * 0.7);
          gl_FragColor = vec4(col * a, a);
        }
      `,
    });
    this.halo = new THREE.Mesh(geo, this.haloMat);
    this.halo.renderOrder = 7;
    this.group.add(this.halo);
  }

  _buildDebris() {
    const N = 240;
    const pos = new Float32Array(N * 3);
    const seed = new Float32Array(N * 2);
    // deterministic scatter — a fixed spiral so it never needs Math.random
    for (let i = 0; i < N; i++) {
      const gr = 2.399963;                    // golden angle
      const a = i * gr;
      const u = (i + 0.5) / N;
      const spread = 0.20 + Math.pow(u, 0.6) * 0.95;
      const speed = 1.4 + (1 - u) * 5.4;
      pos[i * 3 + 0] = Math.cos(a) * spread * speed * 0.55;
      pos[i * 3 + 1] = Math.sin(a) * spread * speed * 0.55;
      pos[i * 3 + 2] = speed * (0.7 + 0.6 * ((i * 7919) % 97) / 97);
      seed[i * 2 + 0] = ((i * 5711) % 101) / 101;
      seed[i * 2 + 1] = 0.55 + 0.45 * (((i * 3313) % 89) / 89);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('aSeed', new THREE.BufferAttribute(seed, 2));

    this.debrisMat = new THREE.ShaderMaterial({
      uniforms: Object.assign({ uBurst: { value: -1 } }, this.u),
      transparent: true,
      depthWrite: false,
      depthTest: true,
      blending: THREE.AdditiveBlending,
      vertexShader: /* glsl */`
        attribute vec2 aSeed;
        uniform float uBurst, uRadius, uDir;
        varying float vFade;
        void main() {
          float tt = uBurst * aSeed.y;
          // thrown out, dragged back — same arc the column takes
          float k = tt * (1.0 - 0.34 * tt);
          vec3 p = vec3(position.xy * k, position.z * k * uDir);
          p.z += sign(uDir) * 0.05;
          vFade = clamp(1.0 - tt * 0.44, 0.0, 1.0) * step(0.0, uBurst);
          vec4 mv = modelViewMatrix * vec4(p, 1.0);
          gl_PointSize = (18.0 + aSeed.x * 26.0) * vFade * (uRadius * 2.2 / max(-mv.z, 0.5));
          gl_Position = projectionMatrix * mv;
        }
      `,
      fragmentShader: /* glsl */`
        precision highp float;
        uniform vec3 uHot, uViolet;
        varying float vFade;
        void main() {
          if (vFade <= 0.002) discard;
          vec2 d = gl_PointCoord - 0.5;
          float g = clamp(1.0 - length(d) * 2.0, 0.0, 1.0);
          g = pow(g, 2.6);
          vec3 col = mix(uHot, uViolet, 0.35);
          float a = g * vFade * 0.85;
          gl_FragColor = vec4(col * a, a);
        }
      `,
    });

    this.debris = new THREE.Points(geo, this.debrisMat);
    this.debris.frustumCulled = false;
    this.debris.renderOrder = 8;
    this.debris.visible = false;
    this.group.add(this.debris);
  }

  setVisible(v) {
    this.pool.visible = v;
    this.halo.visible = v;
    if (!v) {
      this.funnel.visible = false;
      this.debris.visible = false;
      this.light.intensity = 0;
    }
  }

  // -------------------------------------------------------------------------
  // Public API
  // -------------------------------------------------------------------------

  /** Vortex -> outward eruption -> collapse back -> calm pool. */
  open() {
    if (this._phase === 'forming' && this._openPromise) return this._openPromise;
    if (this._phase === 'open') return Promise.resolve();

    this._phase = 'forming';
    this._t = 0;
    this._burstFired = false;
    this.pool.scale.setScalar(1);
    this.halo.scale.setScalar(1);
    this.setVisible(true);
    this.funnel.visible = true;
    this.debris.visible = true;
    this.u.uOpacity.value = 0;
    this.u.uReveal.value = 1.2;

    this._openPromise = new Promise((res) => { this._resolveOpen = res; });
    return this._openPromise;
  }

  /** Surface tension fails, the pool is sucked to a point, afterimage burns out. */
  close() {
    if (this._phase === 'closed') return Promise.resolve();
    if (this._phase === 'closing' && this._closePromise) return this._closePromise;

    this.isOpen = false;
    this._phase = 'closing';
    this._t = 0;
    this._closeFired = false;
    this.funnel.visible = false;
    this.debris.visible = false;

    this._closePromise = new Promise((res) => { this._resolveClose = res; });
    return this._closePromise;
  }

  /** True if the segment a->b punches through the open disc this frame. */
  crossed(a, b) {
    if (!this.isOpen) return false;
    this.pool.updateMatrixWorld();
    _c.setFromMatrixPosition(this.pool.matrixWorld);
    this.pool.getWorldQuaternion(_q);
    _n.set(0, 0, 1).applyQuaternion(_q);
    const da = _p.copy(b).sub(_c).dot(_n);
    const db = _p.copy(a).sub(_c).dot(_n);
    if (Math.sign(da) === Math.sign(db)) return false;
    const t = db / (db - da);
    _p.copy(a).addScaledVector(_ab.copy(b).sub(a), t);
    return _p.distanceTo(_c) < this.radius;
  }

  // -------------------------------------------------------------------------
  // Per-frame
  // -------------------------------------------------------------------------

  update(dt, elapsed) {
    const u = this.u;
    u.uTime.value = elapsed !== undefined ? elapsed : u.uTime.value + dt;

    if (this._phase === 'forming') this._stepForming(dt);
    else if (this._phase === 'open') this._stepOpen(dt);
    else if (this._phase === 'closing') this._stepClosing(dt);
  }

  /** The formation burst. Everything below is one continuous curve set. */
  _stepForming(dt) {
    const u = this.u;
    this._t += dt;
    const t = this._t;
    const L = this._burstLen;

    // --- the surface floods the aperture, then a vortex spins up ----------
    u.uReveal.value = 1.2 - smootherstep(0, T_VORTEX_IN, t) * 1.4;
    u.uOpacity.value = smoothstep(0, T_VORTEX_IN * 0.7, t);

    const vortex = smoothstep(0.02, T_VORTEX_IN, t) * (1 - smoothstep(T_ERUPT - 0.22, T_ERUPT + 0.10, t));
    u.uVortex.value = vortex;
    u.uSuck.value = vortex * 0.85;

    // --- the column ------------------------------------------------------
    let len = 0;
    if (t > T_ERUPT) {
      if (t < T_PEAK) {
        const p = (t - T_ERUPT) / (T_PEAK - T_ERUPT);
        len = L * (1 - Math.pow(1 - p, 2.9));            // punches out, decelerating
      } else if (t < T_STALL) {
        const p = (t - T_PEAK) / (T_STALL - T_PEAK);
        len = L * (1 + 0.035 * Math.sin(p * Math.PI));   // hangs, breathing
      } else if (t < T_RETRACT) {
        const p = (t - T_STALL) / (T_RETRACT - T_STALL);
        len = L * (1 - smootherstep(0, 1, p) * 0.995);   // dragged back in
      }
    }
    const lk = len / L;
    this.funnelMat.uniforms.uLen.value = len;
    this.funnelMat.uniforms.uWidth.value = 0.30 + lk * 0.85;
    this.funnelMat.uniforms.uRagged.value = 0.45 + lk * 1.15;
    const fo = smoothstep(T_ERUPT, T_ERUPT + 0.14, t)
             * (1 - smoothstep(T_RETRACT - 0.40, T_RETRACT + 0.05, t));
    this.funnelMat.uniforms.uFOpacity.value = fo;
    this.funnel.visible = fo > 0.003;

    // debris rides the first half of the eruption
    const bt = t - T_ERUPT + 0.02;
    this.debrisMat.uniforms.uBurst.value = bt > 0 && bt < 2.6 ? bt : -1;
    this.debris.visible = bt > 0 && bt < 2.6;

    // --- energy, turbulence, spin ---------------------------------------
    const eruptE = smoothstep(T_ERUPT - 0.08, T_PEAK, t) * (1 - smoothstep(T_PEAK, T_RETRACT, t));
    const energy = vortex * 0.9 + eruptE * 2.0
                 + (1 - smoothstep(T_RETRACT, T_SETTLE, t)) * 0.35;
    u.uEnergy.value = energy;
    u.uAgitate.value = 0.55 + vortex * 2.0 + eruptE * 2.4
                     + (1 - smoothstep(T_RETRACT, T_SETTLE + 0.6, t)) * 0.9;
    u.uSpin.value = 0.30 + vortex * 4.0 + eruptE * 1.2;
    u.uMeniscus.value = 0.25 + smoothstep(T_ERUPT, T_RETRACT, t) * 0.75;
    u.uCalm.value = smoothstep(T_RETRACT, T_SETTLE, t);

    this.haloMat.uniforms.uHalo.value = 0.20 + energy * 0.55;
    this._driveLight(energy);

    if (!this._burstFired && t >= T_PEAK) {
      this._burstFired = true;
      this.isOpen = true;
      bus.emit('horizon:burst');
    }

    if (t >= T_SETTLE) {
      this._phase = 'open';
      this.isOpen = true;
      this._settleT = 0;
      this.funnel.visible = false;
      this.debris.visible = false;
      u.uVortex.value = 0;
      u.uSuck.value = 0;
      bus.emit('horizon:open');
      if (this._resolveOpen) { this._resolveOpen(); this._resolveOpen = null; }
    }
  }

  /** Calm pool with a slow breathing energy. */
  _stepOpen(dt) {
    const u = this.u;
    this._settleT += dt;
    const breathe = 0.06 * Math.sin(u.uTime.value * 0.55) + 0.05 * Math.sin(u.uTime.value * 0.23 + 1.7);
    u.uOpacity.value = 1;
    u.uReveal.value = -0.2;
    u.uEnergy.value = 0.22 + breathe;
    u.uAgitate.value = 0.85 + breathe * 1.4;
    u.uSpin.value = 0.30;
    u.uMeniscus.value = 1;
    u.uCalm.value = 1;
    this.haloMat.uniforms.uHalo.value = 0.30 + breathe;
    this._driveLight(0.30 + breathe);
  }

  /** Destabilise, break, suck to a point, afterimage. */
  _stepClosing(dt) {
    const u = this.u;
    this._t += dt;
    const t = this._t;

    if (t < C_SUCK) {
      const d = smoothstep(0, C_DESTAB, t);
      u.uAgitate.value = 0.85 + d * 3.0;
      u.uSpin.value = 0.30 + d * 3.6 + smoothstep(C_DESTAB, C_SUCK, t) * 9.0;
      u.uMeniscus.value = 1 - d * 0.85;              // surface tension lets go
      u.uEnergy.value = 0.22 + d * 0.8;

      const s = t < C_DESTAB ? 1 : 1 - Math.pow((t - C_DESTAB) / (C_SUCK - C_DESTAB), 2.4) * 0.985;
      this.pool.scale.setScalar(Math.max(s, 0.015));
      u.uSuck.value = (1 - s) * 1.4;
      u.uOpacity.value = 1;
      this.haloMat.uniforms.uHalo.value = 0.30 + (1 - s) * 1.1;
      this.halo.scale.setScalar(Math.max(s * 0.6 + 0.4, 0.05));
      this._driveLight(0.30 + (1 - s) * 2.2);
    } else {
      if (!this._closeFired) {
        this._closeFired = true;
        this.pool.visible = false;
        u.uOpacity.value = 0;
        bus.emit('horizon:close');
      }
      // afterimage: the collapse point blooms outward and dies
      const p = clamp((t - C_SUCK) / (C_AFTER - C_SUCK), 0, 1);
      this.halo.scale.setScalar(0.06 + p * 1.05);
      this.haloMat.uniforms.uHalo.value = 2.2 * Math.pow(1 - p, 2.2);
      this._driveLight(2.4 * Math.pow(1 - p, 2.6));
      if (t >= C_AFTER) {
        this._phase = 'closed';
        this.setVisible(false);
        this.pool.scale.setScalar(1);
        this.halo.scale.setScalar(1);
        this.haloMat.uniforms.uHalo.value = 0;
        this._openPromise = null;
        if (this._resolveClose) { this._resolveClose(); this._resolveClose = null; }
      }
    }
  }

  /** Light spill colour/intensity follow the surface state. */
  _driveLight(energy) {
    const e = clamp(energy, 0, 3);
    this.light.intensity = 0.8 + e * e * 13;
    this.light.distance = this.radius * (5.5 + e * 3.0);
    // calm pool is cool teal; the burst goes white-hot with a violet edge
    this.light.color.copy(this._lightCool)
      .lerp(this._lightWarm, clamp(e * 0.55, 0, 1))
      .lerp(this._lightViolet, clamp((e - 1.2) * 0.35, 0, 0.35));
  }

  dispose() {
    this.group.remove(this.pool, this.funnel, this.halo, this.debris, this.light);
    for (const m of [this.pool, this.funnel, this.halo, this.debris]) {
      m.geometry.dispose();
      m.material.dispose();
    }
    this.light.dispose && this.light.dispose();
    this._resolveOpen = null;
    this._resolveClose = null;
    this._phase = 'closed';
    this.isOpen = false;
  }
}
