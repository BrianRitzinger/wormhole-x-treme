// Procedural sky: a scattering-flavoured gradient dome carrying two layers of
// perspective-projected cloud, a sun disc with a mie halo, an optional star
// field and aurora curtains — plus real lit geometry for moons, gas giants and
// ring systems so the sky has parallax-free depth without any HDRI.

import * as THREE from 'three';
import { Noise, makeRNG, TAU } from '../core/rng.js';

const DOME_R = 3600;
const BODY_D = 2600;

const skyVert = /* glsl */`
  varying vec3 vDir;
  void main() {
    vDir = normalize(position);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const skyFrag = /* glsl */`
  precision highp float;
  varying vec3 vDir;
  uniform vec3 uZenith, uHorizon, uGround, uSunColor, uSunDir;
  uniform vec3 uCloudHi, uCloudLo, uAuroraA, uAuroraB;
  uniform float uTime, uCloud, uCloudScale, uCloudSpeed;
  uniform float uStars, uAurora, uSunSize, uHalo, uHazePow;

  float hash21(vec2 p) {
    p = fract(p * vec2(233.34, 851.73));
    p += dot(p, p + 23.45);
    return fract(p.x * p.y);
  }
  float vnoise(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    float a = hash21(i), b = hash21(i + vec2(1.0, 0.0));
    float c = hash21(i + vec2(0.0, 1.0)), d = hash21(i + vec2(1.0, 1.0));
    return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
  }
  float fbm(vec2 p) {
    float s = 0.0, a = 0.5;
    for (int i = 0; i < 5; i++) { s += a * vnoise(p); p *= 2.03; a *= 0.5; }
    return s;
  }
  float hash31(vec3 p) {
    p = fract(p * 0.1031);
    p += dot(p, p.yzx + 33.33);
    return fract((p.x + p.y) * p.z);
  }

  void main() {
    vec3 d = normalize(vDir);
    float h = d.y;

    // --- base scattering-ish gradient -------------------------------------
    float up = clamp(h, 0.0, 1.0);
    vec3 col = mix(uHorizon, uZenith, pow(up, 0.42));
    col = mix(col, uGround, smoothstep(0.0, -0.16, h));
    // thick band of haze piled against the horizon
    float haze = pow(1.0 - clamp(abs(h) * 3.2, 0.0, 1.0), uHazePow);
    col = mix(col, uHorizon, haze * 0.55);

    float sd = dot(d, uSunDir);

    // --- stars (before clouds so cloud occludes them) ----------------------
    if (uStars > 0.001) {
      vec3 sp = d * 130.0;
      vec3 ci = floor(sp);
      float r = hash31(ci);
      if (r > 0.972) {
        vec3 cp = ci + 0.5 + (vec3(hash31(ci + 1.0), hash31(ci + 2.0), hash31(ci + 3.0)) - 0.5) * 0.8;
        float dist = length(sp - cp);
        float tw = 0.6 + 0.4 * sin(uTime * (1.5 + r * 6.0) + r * 40.0);
        float s = smoothstep(0.42, 0.0, dist) * tw;
        vec3 tint = mix(vec3(0.75, 0.85, 1.0), vec3(1.0, 0.88, 0.72), hash31(ci + 7.0));
        col += tint * s * uStars * 1.4 * smoothstep(-0.02, 0.14, h);
      }
    }

    // --- aurora curtains ---------------------------------------------------
    if (uAurora > 0.001) {
      vec2 ap = vec2(atan(d.z, d.x) * 2.4, 1.0 / max(h + 0.16, 0.12));
      float curtain = fbm(vec2(ap.x * 2.2 + uTime * 0.035, ap.y * 0.45));
      float band = smoothstep(0.42, 0.86, curtain);
      float vert = smoothstep(0.02, 0.34, h) * smoothstep(0.95, 0.30, h);
      float ripple = 0.55 + 0.45 * sin(ap.x * 9.0 + curtain * 8.0 - uTime * 0.5);
      vec3 ac = mix(uAuroraA, uAuroraB, clamp(curtain * 1.4 - 0.2, 0.0, 1.0));
      col += ac * band * vert * ripple * uAurora * 0.85;
    }

    // --- cloud decks, projected onto a flat plane so they converge ---------
    if (uCloud > 0.001) {
      float hh = max(h, 0.012);
      vec2 pl = d.xz / hh;
      float t = uTime * uCloudSpeed;
      float lo = fbm(pl * (0.016 * uCloudScale) + vec2(t, t * 0.35));
      float hi = fbm(pl * (0.0055 * uCloudScale) + vec2(-t * 0.6, t * 0.2));
      float deck = smoothstep(0.46, 0.80, lo * 0.62 + hi * 0.55);
      float wisp = smoothstep(0.52, 0.92, hi) * 0.6;
      float cover = clamp((deck + wisp) * uCloud, 0.0, 1.0);
      cover *= smoothstep(0.0, 0.10, h);              // fade out at the horizon
      // cheap self-shadowing: sunward edges brighten
      float lit = clamp(0.35 + 0.9 * (lo - 0.42) + 0.6 * max(sd, 0.0), 0.0, 1.0);
      vec3 cc = mix(uCloudLo, uCloudHi, lit);
      cc += uSunColor * pow(max(sd, 0.0), 8.0) * 0.5 * cover;
      col = mix(col, cc, cover);
    }

    // --- sun disc + halo ---------------------------------------------------
    float disc = smoothstep(cos(uSunSize * 1.25), cos(uSunSize * 0.72), sd);
    float halo = pow(max(sd, 0.0), 22.0) * 0.5 + pow(max(sd, 0.0), 4.0) * 0.14;
    col += uSunColor * (disc * 5.0 + halo * uHalo);
    // horizon bloom on the sun's side
    col += uSunColor * pow(max(sd, 0.0), 3.0) * haze * uHalo * 0.35;

    gl_FragColor = vec4(col, 1.0);
  }
`;

// --- procedural body surfaces ------------------------------------------------

function bandedTexture(seed, base, dark, bands = true) {
  const w = 256, h = 128;
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const ctx = c.getContext('2d');
  const img = ctx.createImageData(w, h);
  const n = new Noise(seed);
  const b = new THREE.Color(base), dk = new THREE.Color(dark);
  for (let y = 0; y < h; y++) {
    const v = y / h;
    for (let x = 0; x < w; x++) {
      const u = x / w;
      let t;
      if (bands) {
        const wob = n.fbm2(u * 6.0, v * 2.0, 3) * 0.10;
        t = 0.5 + 0.5 * Math.sin((v + wob) * Math.PI * 9.0 + n.fbm2(v * 14, 3.1, 2) * 2.0);
        t = t * 0.7 + (n.fbm2(u * 5, v * 22, 3) * 0.5 + 0.5) * 0.3;
      } else {
        // cratered rock: worley-ish pits via ridged noise
        const r = n.ridged2(u * 14 + 3, v * 7, 4);
        t = 1.0 - Math.pow(r, 3.0) * 0.9;
        t = t * 0.7 + (n.fbm2(u * 24, v * 12, 4) * 0.5 + 0.5) * 0.3;
      }
      const i = (y * w + x) << 2;
      img.data[i] = (dk.r + (b.r - dk.r) * t) * 255;
      img.data[i + 1] = (dk.g + (b.g - dk.g) * t) * 255;
      img.data[i + 2] = (dk.b + (b.b - dk.b) * t) * 255;
      img.data[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  return tex;
}

const ringVert = /* glsl */`
  varying float vR;
  void main() {
    vR = length(position.xy);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;
const ringFrag = /* glsl */`
  precision highp float;
  varying float vR;
  uniform float uInner, uOuter;
  uniform vec3 uColA, uColB;
  float h1(float x){ return fract(sin(x * 91.7) * 43758.5453); }
  void main() {
    float t = (vR - uInner) / (uOuter - uInner);
    float band = 0.0;
    for (int i = 0; i < 5; i++) {
      float f = 7.0 * pow(2.0, float(i));
      band += (h1(floor(t * f)) - 0.5) / pow(1.7, float(i));
    }
    float a = clamp(0.55 + band * 1.2, 0.0, 1.0);
    a *= smoothstep(0.0, 0.06, t) * smoothstep(1.0, 0.86, t);
    a *= 1.0 - smoothstep(0.34, 0.42, t) * smoothstep(0.50, 0.42, t) * 1.6; // Cassini-ish gap
    vec3 c = mix(uColA, uColB, clamp(band * 1.5 + 0.5, 0.0, 1.0));
    gl_FragColor = vec4(c, clamp(a, 0.0, 1.0) * 0.9);
  }
`;

/**
 * @returns {{group, sunDir:THREE.Vector3, update(t, camPos), dispose()}}
 */
export function buildSky(def, rng, seed) {
  const group = new THREE.Object3D();
  const disposables = [];

  // sun direction: archetype sets the elevation band, the address picks azimuth
  const elev = def.sun.elev * (0.8 + rng() * 0.45);
  const azim = rng() * TAU;
  const sunDir = new THREE.Vector3(
    Math.cos(elev) * Math.sin(azim),
    Math.sin(elev),
    Math.cos(elev) * Math.cos(azim)
  ).normalize();

  const s = def.sky;
  const uniforms = {
    uZenith: { value: new THREE.Color(s.zenith) },
    uHorizon: { value: new THREE.Color(s.horizon) },
    uGround: { value: new THREE.Color(s.ground) },
    uSunColor: { value: new THREE.Color(def.sun.color) },
    uSunDir: { value: sunDir.clone() },
    uCloudHi: { value: new THREE.Color(s.cloudHi) },
    uCloudLo: { value: new THREE.Color(s.cloudLo) },
    uAuroraA: { value: new THREE.Color(s.auroraA || 0x4dffb0) },
    uAuroraB: { value: new THREE.Color(s.auroraB || 0x9a5cff) },
    uTime: { value: 0 },
    uCloud: { value: s.cloud * (0.75 + rng() * 0.5) },
    uCloudScale: { value: s.cloudScale * (0.8 + rng() * 0.5) },
    uCloudSpeed: { value: s.cloudSpeed },
    uStars: { value: s.stars },
    uAurora: { value: s.aurora },
    uSunSize: { value: def.sun.size },
    uHalo: { value: def.sun.halo },
    uHazePow: { value: s.hazePow },
  };

  const domeGeo = new THREE.SphereGeometry(DOME_R, 48, 32);
  const domeMat = new THREE.ShaderMaterial({
    uniforms, vertexShader: skyVert, fragmentShader: skyFrag,
    side: THREE.BackSide, depthWrite: false, fog: false, toneMapped: true,
  });
  const dome = new THREE.Mesh(domeGeo, domeMat);
  dome.renderOrder = -1000;
  dome.frustumCulled = false;
  group.add(dome);
  disposables.push(domeGeo, domeMat);

  // --- celestial bodies as real geometry, lit by the sun light -------------
  for (const b of def.bodies || []) {
    const bAzim = azim + b.azim;
    const dir = new THREE.Vector3(
      Math.cos(b.elev) * Math.sin(bAzim),
      Math.sin(b.elev),
      Math.cos(b.elev) * Math.cos(bAzim)
    );
    const radius = BODY_D * Math.tan(b.ang);
    const tex = bandedTexture(seed + b.azim * 977, b.color, b.dark, b.type !== 'rock');
    const geo = new THREE.SphereGeometry(radius, 40, 28);
    const mat = new THREE.MeshStandardMaterial({
      map: tex, roughness: 0.95, metalness: 0, fog: false,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.copy(dir).multiplyScalar(BODY_D);
    mesh.rotation.z = 0.2 + rng() * 0.3;
    mesh.renderOrder = -900;
    mesh.frustumCulled = false;
    group.add(mesh);
    disposables.push(geo, mat, tex);

    if (b.type === 'ringed') {
      const rg = new THREE.RingGeometry(radius * b.ringInner, radius * b.ringOuter, 128, 3);
      const rm = new THREE.ShaderMaterial({
        uniforms: {
          uInner: { value: radius * b.ringInner },
          uOuter: { value: radius * b.ringOuter },
          uColA: { value: new THREE.Color(b.dark) },
          uColB: { value: new THREE.Color(b.color) },
        },
        vertexShader: ringVert, fragmentShader: ringFrag,
        transparent: true, depthWrite: false, side: THREE.DoubleSide, fog: false,
      });
      const ring = new THREE.Mesh(rg, rm);
      ring.position.copy(mesh.position);
      ring.rotation.x = -Math.PI / 2 + b.ringTilt;
      ring.rotation.z = 0.3;
      ring.renderOrder = -880;
      ring.frustumCulled = false;
      group.add(ring);
      disposables.push(rg, rm);
    }
  }

  return {
    group,
    sunDir,
    update(t, camPos) {
      uniforms.uTime.value = t;
      if (camPos) group.position.copy(camPos);
    },
    dispose() { for (const d of disposables) d.dispose(); },
  };
}
