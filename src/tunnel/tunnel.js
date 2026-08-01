// The wormhole travel sequence — the trip itself.
//
// Renders into its own scene with its own camera, so `main.js` can point the
// composer's RenderPass at it for the duration of the flight and leave both
// the world and the player controller completely untouched.
//
// Four ideas do the work, in order of how much they matter:
//
//  1. The tube's far end drifts on TWO out-of-phase sinusoids per axis, so it
//     snakes in three dimensions instead of wobbling in one plane. The bend is
//     applied in the vertex shader and mirrored exactly in JS (same constants,
//     see CURVE) so the camera can bank into the curve the vertices took.
//  2. Everything is subtracted back to zero at the camera. The mouth of the
//     tube always sits centred on the eye and the drift builds with distance —
//     otherwise the whole tunnel slides sideways off screen.
//  3. Texture scrolls *toward* the camera. That, not the geometry, is what
//     reads as forward motion.
//  4. Two counter-rotating noise shells at different radii. One scrolling
//     texture reads flat and cheap; two shells shearing against each other
//     read as volume.

import * as THREE from 'three';
import { makeRNG, clamp, damp, lerp, smoothstep, TAU } from '../core/rng.js';
import { noiseTexture } from '../core/textures.js';

/**
 * Seconds of flight, pinned to the `transit` sound rather than chosen: that
 * cue whooshes in over 0–0.6, holds a muffled void to ~1.85, thuds at 2.02
 * and opens back up to the world by 2.6. The flight is timed to land its
 * arrival ramp on that thud, so the sound must be started when the flight
 * starts — not when transit() begins. See Game._flyTunnel.
 */
export const TUNNEL_DURATION = 2.6;

/** Metres of tube modelled ahead of the camera. */
const LENGTH = 270;
/** ...and behind, so the walls streak past the edges of a wide lens. */
const BEHIND = 14;
const RINGS = 96;
const RADIAL = 40;

/** Where the camera aims and takes its banking cue from. */
const LOOK_AHEAD = 80;

/**
 * The centreline. ONE source of truth: these constants are interpolated into
 * the GLSL below and read by centerline() in JS. If the two ever disagree the
 * camera flies through the wall, and it is not obvious from a still frame.
 */
const CURVE = {
  k1: 0.0300, k2: 0.0190,   // two wavelengths, deliberately not harmonics
  a1: 14.0, a2: 5.5,         // x: fundamental + cross-term
  b1: 11.0, b2: 4.5,         // y: same, driven by the other wavelength
  ramp: 70,                  // metres over which the drift is allowed in
};
// Amplitude has to beat the tube radius or the bend is invisible: at 6/4.6
// the vanishing point moved about 50px over the whole flight and the tunnel
// read as dead straight. It is the ratio to the radius that matters, not the
// absolute swing.

const F = (n) => n.toFixed(6);

const CENTERLINE_GLSL = /* glsl */`
  vec2 centerline(float z, vec2 ph) {
    float a = z * ${F(CURVE.k1)} + ph.x;
    float b = z * ${F(CURVE.k2)} + ph.y;
    return vec2(
      sin(a) * ${F(CURVE.a1)} + sin(b * 2.3 + 1.7) * ${F(CURVE.a2)},
      sin(b) * ${F(CURVE.b1)} + sin(a * 0.63 + 0.4) * ${F(CURVE.b2)}
    );
  }
`;

/** JS mirror of centerline(). Writes into `out`; allocates nothing. */
function centerline(z, ph, out) {
  const a = z * CURVE.k1 + ph.x;
  const b = z * CURVE.k2 + ph.y;
  out.x = Math.sin(a) * CURVE.a1 + Math.sin(b * 2.3 + 1.7) * CURVE.a2;
  out.y = Math.sin(b) * CURVE.b1 + Math.sin(a * 0.63 + 0.4) * CURVE.b2;
  return out;
}

const SHELL_VERT = /* glsl */`
  uniform float uTravel;
  uniform vec2 uPhase;
  varying vec2 vUv;
  varying float vZ;
${CENTERLINE_GLSL}
  void main() {
    vUv = uv;
    vZ = position.z;
    // Relative to the camera's own ring, weighted in with distance: the mouth
    // stays on the eye, the far end is what drifts.
    vec2 c = centerline(position.z - uTravel, uPhase) - centerline(-uTravel, uPhase);
    float w = smoothstep(0.0, ${F(CURVE.ramp)}, -position.z);
    vec3 p = position + vec3(c * w, 0.0);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
  }
`;

const SHELL_FRAG = /* glsl */`
  uniform sampler2D uNoiseA, uNoiseB;
  uniform vec3 uColorNear, uColorFar;
  uniform float uScroll, uSpin, uIntensity, uFade, uRepeatV;
  uniform float uScaleA, uScaleB, uStreak, uContrast, uThreshold, uBase;
  varying vec2 vUv;
  varying float vZ;

  void main() {
    float d = -vZ;                       // metres ahead of the eye
    float u = vUv.x + uSpin;             // shells counter-rotate on uSpin
    float v = vUv.y * uRepeatV + uScroll;

    // Sampling is deliberately ANISOTROPIC: many tiles around the
    // circumference, very few along the axis. Isotropic sampling gives blobs
    // of cloud; this gives filaments that run with the direction of travel,
    // which is the whole read. uScaleA/B/Streak must stay INTEGERS — u wraps
    // at the cylinder seam and a fractional scale tears a visible diagonal.
    float a = texture2D(uNoiseA, vec2(u * uScaleA, v)).r;
    float b = texture2D(uNoiseB, vec2(u * uScaleB - uSpin * 1.6, v * 2.3 + uScroll * 0.5)).r;

    // Carve rather than fade: below the threshold is genuinely black, so the
    // wisps have gaps to be wisps in.
    float m = a * b;
    float n = max(m - uThreshold, 0.0) / (1.0 - uThreshold);
    n = pow(n, uContrast);

    // ...but carving alone gives sparks on black, not a wormhole. The wash is
    // the soft body of the shell — uncarved, low amplitude. Filaments over
    // membrane is what reads as volume.
    float wash = smoothstep(0.08, 0.60, m) * uBase;

    // A third, hugely stretched layer: speed lines gating the wisps.
    float streak = texture2D(uNoiseA, vec2(u * uStreak, v * 0.11 + uScroll * 1.35)).r;
    // The wash is gated hard by the streak too. Give it a floor and it fills
    // every lane between the filaments and the frame goes flat.
    float gate = smoothstep(0.25, 0.85, streak);
    n = n * (0.12 + gate * 1.5) + wash * (0.05 + gate * 1.25);

    // Inverse-square-ish falloff. Without it every shell is at full strength
    // all the way down the tube and the frame washes out to white.
    float atten = 1.0 / (1.0 + d * d * 0.00014);
    float near = smoothstep(-6.0, 11.0, d);
    float far = 1.0 - smoothstep(${F(LENGTH * 0.62)}, ${F(LENGTH)}, d);
    vec3 col = mix(uColorNear, uColorFar, smoothstep(8.0, 120.0, d));

    gl_FragColor = vec4(col * n * uIntensity * atten * near * far * uFade, 1.0);
  }
`;

const DISC_FRAG = /* glsl */`
  uniform vec3 uColorCore, uColorEdge;
  uniform float uIntensity, uFade;
  varying vec2 vUv;
  void main() {
    // Gaussians, not powers of (1-r): a power falloff has a plateau in the
    // middle and a hard shoulder, which reads as a solid ball hanging in the
    // tube rather than a light at the end of it.
    float r = length(vUv - 0.5) * 2.0;
    float core = exp(-r * r * 16.0);
    float halo = exp(-r * r * 2.2);
    vec3 col = mix(uColorEdge, uColorCore, core);
    // The halo is still worth ~0.02 out at the quad's corners, which on black
    // draws the plane's own square. Take it to zero inside the boundary.
    float a = (core * 1.30 + halo * 0.40) * smoothstep(1.0, 0.6, r);
    gl_FragColor = vec4(col * a * uIntensity * uFade, 1.0);
  }
`;

const DISC_VERT = /* glsl */`
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

/** A cylinder laid along -Z, open both ends, viewed from inside. */
function tubeGeometry(radius) {
  const g = new THREE.CylinderGeometry(radius, radius, LENGTH + BEHIND, RADIAL, RINGS, true);
  g.rotateX(-Math.PI / 2);          // +Y (and uv.v = 1) now points down -Z
  g.translate(0, 0, BEHIND - (LENGTH + BEHIND) / 2);
  return g;
}

/**
 * Speed envelope, metres/second. Bursts out of the aperture, settles into the
 * cruise, then accelerates into the arrival so the last half second lands with
 * the thud in the `transit` sound.
 */
function speedAt(t) {
  const p = t / TUNNEL_DURATION;
  const burst = 1.0 + 1.5 * Math.exp(-t * 5.0);
  const arrive = 1.0 + 1.4 * smoothstep(0.72, 1.0, p);
  return 96 * burst * arrive;
}

export class WormholeTunnel {
  constructor({ seed = 'tunnel' } = {}) {
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x02030a);
    this.camera = new THREE.PerspectiveCamera(88, 16 / 9, 0.1, LENGTH * 1.4);

    this.active = false;
    this.t = 0;
    this.travel = 0;

    this._phase = new THREE.Vector2();
    this._roll = 0;
    this._resolve = null;

    // hoisted scratch — update() allocates nothing
    this._c0 = new THREE.Vector2();
    this._c1 = new THREE.Vector2();
    this._look = new THREE.Vector3();

    const noiseA = noiseTexture(256, 41, 5);
    const noiseB = noiseTexture(256, 87, 12);
    this._sharedTextures = true;   // cached in textures.js — not ours to dispose

    // wall / outer wisp / inner wisp. The two wisp shells spin opposite ways.
    this.shells = [
      this._makeShell({
        radius: 17.5, order: 0, noiseA, noiseB,
        colorNear: 0x2a1b6e, colorFar: 0x0a0620,
        repeatV: 2.0, intensity: 0.70, spin: -0.035, scrollMul: 0.9,
        scaleA: 6, scaleB: 10, streak: 3, contrast: 1.4, threshold: 0.34,
        base: 0.34,
      }),
      this._makeShell({
        radius: 12.0, order: 1, noiseA, noiseB,
        colorNear: 0x7a4fe0, colorFar: 0x2fd8d0,
        repeatV: 2.6, intensity: 0.90, spin: 0.22, scrollMul: 1.15,
        scaleA: 10, scaleB: 16, streak: 5, contrast: 1.5, threshold: 0.30,
        base: 0.22,
      }),
      this._makeShell({
        radius: 6.6, order: 2, noiseA, noiseB,
        colorNear: 0xbdfbff, colorFar: 0x8a63ff,
        repeatV: 3.4, intensity: 0.60, spin: -0.30, scrollMul: 1.5,
        scaleA: 14, scaleB: 22, streak: 7, contrast: 1.7, threshold: 0.32,
        base: 0.10,
      }),
    ];

    // The light at the end of it. Sits in the tunnel mouth for most of the
    // flight, then rushes the camera over the last half second.
    this.discMat = new THREE.ShaderMaterial({
      transparent: true, blending: THREE.AdditiveBlending,
      depthWrite: false, depthTest: false,
      uniforms: {
        uColorCore: { value: new THREE.Color(0xffffff) },
        uColorEdge: { value: new THREE.Color(0x59e8ff) },
        uIntensity: { value: 1 },
        uFade: { value: 0 },
      },
      vertexShader: DISC_VERT,
      fragmentShader: DISC_FRAG,
    });
    this.discGeo = new THREE.PlaneGeometry(1, 1);
    this.disc = new THREE.Mesh(this.discGeo, this.discMat);
    this.disc.renderOrder = 3;
    this.disc.frustumCulled = false;
    this.scene.add(this.disc);

    this.reseed(seed);
  }

  _makeShell(o) {
    const geo = tubeGeometry(o.radius);
    const mat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      depthTest: false,
      uniforms: {
        uNoiseA: { value: o.noiseA },
        uNoiseB: { value: o.noiseB },
        uColorNear: { value: new THREE.Color(o.colorNear) },
        uColorFar: { value: new THREE.Color(o.colorFar) },
        uTravel: { value: 0 },
        uPhase: { value: new THREE.Vector2() },
        uScroll: { value: 0 },
        uSpin: { value: 0 },
        uIntensity: { value: o.intensity },
        uFade: { value: 0 },
        uRepeatV: { value: o.repeatV },
        uScaleA: { value: o.scaleA },
        uScaleB: { value: o.scaleB },
        uStreak: { value: o.streak },
        uContrast: { value: o.contrast },
        uThreshold: { value: o.threshold },
        uBase: { value: o.base },
      },
      vertexShader: SHELL_VERT,
      fragmentShader: SHELL_FRAG,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.renderOrder = o.order;
    mesh.frustumCulled = false;
    this.scene.add(mesh);
    return { mesh, mat, spinRate: o.spin, scrollMul: o.scrollMul, repeatV: o.repeatV };
  }

  /**
   * Re-derive the flight from an address. The address is the world seed, so
   * the same destination always looks like the same trip.
   */
  reseed(key) {
    const rng = makeRNG('tunnel:' + String(key));
    this._phase.set(rng() * TAU, rng() * TAU);

    // House palette, nudged per destination — teal core, violet falloff.
    // Violet is kept well off full saturation: at 0.7+ it stops being the
    // body of a wormhole and becomes flat magenta the moment it covers the
    // frame, which it does.
    const teal = new THREE.Color().setHSL(0.487 + (rng() - 0.5) * 0.05, 0.82, 0.58);
    const violet = new THREE.Color().setHSL(0.725 + (rng() - 0.5) * 0.06, 0.52, 0.46);
    const deep = violet.clone().multiplyScalar(0.22);

    // Violet is the body of the thing and teal is what it burns toward, so
    // the walls streaming past read violet and the vanishing point reads
    // cyan — the same two ends of the palette the event horizon uses.
    const white = new THREE.Color(0xffffff);
    this.shells[0].mat.uniforms.uColorNear.value.copy(violet).multiplyScalar(0.55);
    this.shells[0].mat.uniforms.uColorFar.value.copy(deep).multiplyScalar(0.5);
    this.shells[1].mat.uniforms.uColorNear.value.copy(violet);
    this.shells[1].mat.uniforms.uColorFar.value.copy(teal);
    this.shells[2].mat.uniforms.uColorNear.value.copy(teal).lerp(white, 0.55);
    this.shells[2].mat.uniforms.uColorFar.value.copy(violet).lerp(white, 0.30);
    this.discMat.uniforms.uColorEdge.value.copy(teal).lerp(white, 0.25);

    for (const s of this.shells) s.mat.uniforms.uPhase.value.copy(this._phase);
    this._apply(0);
  }

  /** Rewind to the mouth of the tunnel. */
  reset() {
    this.t = 0;
    this.travel = 0;
    this._roll = 0;
    this._apply(0);
  }

  /**
   * Fly it. Resolves when the flight is over; the last frame is left standing
   * so the caller can cut away on a bright frame rather than a black one.
   */
  start(key) {
    if (key !== undefined) this.reseed(key);
    this.reset();
    this.active = true;
    return new Promise((res) => { this._resolve = res; });
  }

  stop() {
    this.active = false;
    const r = this._resolve;
    this._resolve = null;
    if (r) r();
  }

  /** 0..1 through the flight. */
  get progress() { return clamp(this.t / TUNNEL_DURATION, 0, 1); }

  /**
   * Step to a normalised point in the flight by re-integrating from the start.
   * Travel is an integral, so it cannot simply be evaluated — but ~175 fixed
   * steps of arithmetic is nothing, and it makes preview frames reproducible.
   */
  seek(p) {
    this.reset();
    const target = clamp(p, 0, 1) * TUNNEL_DURATION;
    const step = 1 / 60;
    while (this.t < target - 1e-6) {
      const dt = Math.min(step, target - this.t);
      this.t += dt;
      this.travel += speedAt(this.t) * dt;
    }
    this._apply(0);
  }

  update(dt, aspect) {
    if (!this.active) return;
    this.t += dt;
    this.travel += speedAt(this.t) * dt;

    if (aspect && aspect !== this.camera.aspect) this.camera.aspect = aspect;
    this._apply(dt);

    if (this.t >= TUNNEL_DURATION) {
      this.active = false;
      const r = this._resolve;
      this._resolve = null;
      if (r) r();
    }
  }

  /** Push the current state into uniforms and the camera. dt may be 0. */
  _apply(dt) {
    const t = this.t;
    const p = this.progress;

    // Picks up straight from the whiteout, so it must not start on black —
    // fade in fast and ride a decaying surge, which is the shove out of the
    // aperture. Without it the first half-second looks like the cruise.
    const fade = smoothstep(0.0, 0.22, t) * (1 + 1.7 * Math.exp(-t * 5.5));
    const arrive = smoothstep(0.74, 1.0, p);

    for (const s of this.shells) {
      const u = s.mat.uniforms;
      u.uTravel.value = this.travel;
      u.uScroll.value = this.travel * (s.repeatV / LENGTH) * s.scrollMul;
      u.uSpin.value = s.spinRate * t;
      u.uFade.value = fade;
    }

    // --- camera: fly the same curve the vertices were bent along -----------
    const c0 = centerline(-this.travel, this._phase, this._c0);
    const c1 = centerline(-LOOK_AHEAD - this.travel, this._phase, this._c1);
    const w = smoothstep(0, CURVE.ramp, LOOK_AHEAD);
    const ax = (c1.x - c0.x) * w;
    const ay = (c1.y - c0.y) * w;

    // Lens punches open on entry, then eases back to the cruise angle.
    this.camera.fov = lerp(52, 90, smoothstep(0, 0.34, t)) - smoothstep(0.34, 1.1, t) * 4
      + arrive * 10;
    this.camera.aspect = this.camera.aspect || 16 / 9;
    this.camera.updateProjectionMatrix();

    this.camera.position.set(0, 0, 0);
    this.camera.up.set(0, 1, 0);
    // Lean toward the bend without letting the mouth slide off the screen.
    this._look.set(ax * 0.30, ay * 0.30, -LOOK_AHEAD);
    this.camera.lookAt(this._look);

    // Bank into the curve: tunnel bending right, right side drops. On a
    // radially symmetric frame roll is invisible on its own — it only reads
    // against the asymmetry the bend puts in the picture.
    const wantRoll = clamp(-ax * 0.030, -0.5, 0.5);
    this._roll = dt > 0 ? damp(this._roll, wantRoll, 4.5, dt) : wantRoll;
    this.camera.rotateZ(this._roll);

    // --- the far light -----------------------------------------------------
    const dz = lerp(-LENGTH * 0.82, -2.6, arrive * arrive);
    const dw = smoothstep(0, CURVE.ramp, -dz);
    const dc = centerline(dz - this.travel, this._phase, this._c1);
    this.disc.position.set(
      (dc.x - c0.x) * dw,
      (dc.y - c0.y) * dw,
      dz
    );
    const size = lerp(46, 210, arrive * arrive);
    this.disc.scale.set(size, size, 1);
    this.discMat.uniforms.uFade.value = Math.min(fade, 1.4);
    this.discMat.uniforms.uIntensity.value = 0.42 + arrive * 3.4;
  }

  dispose() {
    for (const s of this.shells) {
      this.scene.remove(s.mesh);
      s.mesh.geometry.dispose();
      s.mat.dispose();
    }
    this.shells.length = 0;
    this.scene.remove(this.disc);
    this.discGeo.dispose();
    this.discMat.dispose();
    // uNoiseA/uNoiseB come from the shared texture cache — disposing them here
    // would pull them out from under every other subsystem.
  }
}
