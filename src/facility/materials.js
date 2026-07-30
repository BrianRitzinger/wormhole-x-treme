// Procedural surfaces for the embarkation chamber.
//
// Everything here is drawn into a <canvas> at load time — the facility ships
// no image files. Materials are created once and shared by every merged
// bucket, so the whole room stays inside a couple of dozen draw calls.

import * as THREE from 'three';
import { makeRNG, Noise, clamp, worley2 } from '../core/rng.js';
import { concrete, metalPanel, stripes, glowSprite } from '../core/textures.js';

const AMBER = '#e8b21a';
const PALE = '#c3c9d2';

function canvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h || w;
  return c;
}

function tex(c, { srgb = true, repeat = 1, filter = THREE.LinearFilter } = {}) {
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(repeat, repeat);
  t.anisotropy = 8;
  t.magFilter = filter;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.needsUpdate = true;
  return t;
}

// ---------------------------------------------------------------------------
// Tread plate — the dais deck and the ramp surface.
// ---------------------------------------------------------------------------
function treadPlateCanvas(size = 512, seed = 17) {
  const c = canvas(size);
  const ctx = c.getContext('2d');
  const rng = makeRNG(seed);
  const n = new Noise(seed);

  ctx.fillStyle = '#6e757e';
  ctx.fillRect(0, 0, size, size);

  // uneven wear across the plate
  const img = ctx.getImageData(0, 0, size, size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const v = n.fbm2(x / size * 5, y / size * 5, 4) * 0.5 + 0.5;
      const k = 0.78 + v * 0.42;
      const i = (y * size + x) << 2;
      img.data[i] *= k; img.data[i + 1] *= k; img.data[i + 2] *= k;
    }
  }
  ctx.putImageData(img, 0, 0);

  const cell = size / 8;
  const bar = (cx, cy, ang) => {
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(ang);
    const w = cell * 0.62, h = cell * 0.17;
    ctx.fillStyle = 'rgba(0,0,0,0.42)';
    ctx.fillRect(-w / 2 + 1.5, -h / 2 + 1.5, w, h);
    ctx.fillStyle = 'rgba(210,216,224,0.55)';
    ctx.fillRect(-w / 2, -h / 2, w, h);
    ctx.fillStyle = 'rgba(255,255,255,0.35)';
    ctx.fillRect(-w / 2, -h / 2, w, h * 0.4);
    ctx.restore();
  };
  for (let gy = 0; gy < 8; gy++) {
    for (let gx = 0; gx < 8; gx++) {
      const cx = (gx + 0.5) * cell;
      const cy = (gy + 0.5) * cell;
      const a = ((gx + gy) % 2 === 0 ? 1 : -1) * 0.58;
      bar(cx - cell * 0.16, cy, a);
      bar(cx + cell * 0.16, cy, -a);
    }
  }
  // scuffs
  ctx.globalAlpha = 0.1;
  for (let i = 0; i < 260; i++) {
    ctx.strokeStyle = rng() < 0.5 ? '#000' : '#fff';
    const x = rng() * size, y = rng() * size;
    ctx.lineWidth = rng() * 1.4 + 0.3;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + (rng() - 0.5) * 60, y + (rng() - 0.5) * 20);
    ctx.stroke();
  }
  ctx.globalAlpha = 1;
  return c;
}

// ---------------------------------------------------------------------------
// Raw bedrock — visible where the concrete lining stops.
// ---------------------------------------------------------------------------
function rockCanvas(size = 512, seed = 41) {
  const c = canvas(size);
  const ctx = c.getContext('2d');
  const n = new Noise(seed);
  const img = ctx.createImageData(size, size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = x / size, v = y / size;
      const w = worley2(u * 7, v * 7, seed);
      const facet = clamp((w.f2 - w.f1) * 2.4, 0, 1);
      const f = n.warped2(u * 5, v * 5, 1.6, 5) * 0.5 + 0.5;
      const g = n.fbm2(u * 26, v * 26, 3) * 0.5 + 0.5;
      const shade = 0.4 + facet * 0.5 + f * 0.35 + g * 0.16;
      const i = (y * size + x) << 2;
      img.data[i] = clamp(78 * shade, 0, 255);
      img.data[i + 1] = clamp(70 * shade, 0, 255);
      img.data[i + 2] = clamp(62 * shade, 0, 255);
      img.data[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return c;
}

// ---------------------------------------------------------------------------
// Catwalk grating — an alpha mask so the walkways read as open steel.
// ---------------------------------------------------------------------------
function gratingCanvas(size = 128) {
  const c = canvas(size);
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, size, size);
  ctx.fillStyle = '#fff';
  for (let i = 0; i < 8; i++) ctx.fillRect(0, i * (size / 8), size, size / 8 * 0.34);
  for (let i = 0; i < 3; i++) ctx.fillRect(i * (size / 3), 0, size / 3 * 0.2, size);
  return c;
}

// ---------------------------------------------------------------------------
// Stencil atlas.  Sixteen 256px cells of floor markings and wall signage:
// hazard bands, lane bars, and an invented geometric mark language.  The
// numerals are drawn from segment primitives, not from any typeface.
// ---------------------------------------------------------------------------
const DIGIT_SEGS = {
  0: 'abcdef', 1: 'bc', 2: 'abged', 3: 'abgcd', 4: 'fgbc',
  5: 'afgcd', 6: 'afgedc', 7: 'abc', 8: 'abcdefg', 9: 'abcdfg',
};

function drawDigit(ctx, d, x, y, w, h, color) {
  const t = w * 0.24;
  const g = t * 0.34; // stencil bridge
  const segs = DIGIT_SEGS[d] || '';
  ctx.fillStyle = color;
  const hb = (px, py, pw) => ctx.fillRect(px + g, py, pw - g * 2, t);
  const vb = (px, py, ph) => ctx.fillRect(px, py + g, t, ph - g * 2);
  const mid = y + h / 2 - t / 2;
  if (segs.includes('a')) hb(x, y, w);
  if (segs.includes('d')) hb(x, y + h - t, w);
  if (segs.includes('g')) hb(x, mid, w);
  if (segs.includes('f')) vb(x, y, h / 2);
  if (segs.includes('b')) vb(x + w - t, y, h / 2);
  if (segs.includes('e')) vb(x, y + h / 2 - t / 2, h / 2 + t / 2);
  if (segs.includes('c')) vb(x + w - t, y + h / 2 - t / 2, h / 2 + t / 2);
}

function stencilAtlasCanvas(size = 1024) {
  const c = canvas(size);
  const ctx = c.getContext('2d');
  const S = size / 4;
  ctx.clearRect(0, 0, size, size);
  const cellAt = (i) => [(i % 4) * S, Math.floor(i / 4) * S];

  const push = (i) => {
    const [x, y] = cellAt(i);
    ctx.save();
    ctx.translate(x, y);
    return () => ctx.restore();
  };

  // 0 — solid lane bar (runs along its long axis)
  let pop = push(0);
  ctx.fillStyle = AMBER;
  ctx.fillRect(S * 0.34, 0, S * 0.32, S);
  pop();

  // 1 — dashed lane bar
  pop = push(1);
  ctx.fillStyle = PALE;
  for (let k = 0; k < 2; k++) ctx.fillRect(S * 0.36, k * S * 0.5 + S * 0.06, S * 0.28, S * 0.38);
  pop();

  // 2 — hazard chevrons
  pop = push(2);
  ctx.fillStyle = 'rgba(20,20,22,0.92)';
  ctx.fillRect(0, 0, S, S);
  ctx.fillStyle = AMBER;
  for (let k = -1; k < 3; k++) {
    ctx.beginPath();
    const o = k * S * 0.5;
    ctx.moveTo(0, o); ctx.lineTo(S * 0.5, o + S * 0.34); ctx.lineTo(S, o);
    ctx.lineTo(S, o + S * 0.22); ctx.lineTo(S * 0.5, o + S * 0.56); ctx.lineTo(0, o + S * 0.22);
    ctx.closePath(); ctx.fill();
  }
  pop();

  // 3 — keep-clear hatched square
  pop = push(3);
  ctx.strokeStyle = AMBER;
  ctx.lineWidth = S * 0.055;
  ctx.strokeRect(S * 0.07, S * 0.07, S * 0.86, S * 0.86);
  ctx.lineWidth = S * 0.03;
  for (let k = -4; k < 8; k++) {
    ctx.beginPath();
    ctx.moveTo(S * 0.07 + k * S * 0.16, S * 0.07);
    ctx.lineTo(S * 0.07 + k * S * 0.16 + S * 0.86, S * 0.93);
    ctx.stroke();
  }
  pop();

  // 4..7 — two-digit bay numbers
  const nums = ['01', '02', '07', '13'];
  for (let k = 0; k < 4; k++) {
    pop = push(4 + k);
    const col = k < 2 ? PALE : AMBER;
    drawDigit(ctx, +nums[k][0], S * 0.08, S * 0.18, S * 0.38, S * 0.64, col);
    drawDigit(ctx, +nums[k][1], S * 0.54, S * 0.18, S * 0.38, S * 0.64, col);
    pop();
  }

  // 8 — mark: broken ring around a triangle
  pop = push(8);
  ctx.strokeStyle = PALE;
  ctx.lineWidth = S * 0.07;
  ctx.beginPath(); ctx.arc(S / 2, S / 2, S * 0.36, 0.4, Math.PI * 2 - 0.4); ctx.stroke();
  ctx.fillStyle = PALE;
  ctx.beginPath();
  ctx.moveTo(S / 2, S * 0.28); ctx.lineTo(S * 0.72, S * 0.68); ctx.lineTo(S * 0.28, S * 0.68);
  ctx.closePath(); ctx.fill();
  pop();

  // 9 — mark: three bars over a dot
  pop = push(9);
  ctx.fillStyle = AMBER;
  for (let k = 0; k < 3; k++) ctx.fillRect(S * (0.2 + k * 0.22), S * 0.18, S * 0.13, S * 0.42);
  ctx.beginPath(); ctx.arc(S / 2, S * 0.76, S * 0.1, 0, Math.PI * 2); ctx.fill();
  pop();

  // 10 — mark: hexagon with a slash
  pop = push(10);
  ctx.strokeStyle = PALE;
  ctx.lineWidth = S * 0.075;
  ctx.beginPath();
  for (let k = 0; k < 6; k++) {
    const a = (k / 6) * Math.PI * 2 + Math.PI / 6;
    const px = S / 2 + Math.cos(a) * S * 0.36, py = S / 2 + Math.sin(a) * S * 0.36;
    k ? ctx.lineTo(px, py) : ctx.moveTo(px, py);
  }
  ctx.closePath(); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(S * 0.28, S * 0.72); ctx.lineTo(S * 0.72, S * 0.28); ctx.stroke();
  pop();

  // 11 — mark: nested arcs
  pop = push(11);
  ctx.strokeStyle = AMBER;
  for (let k = 0; k < 3; k++) {
    ctx.lineWidth = S * 0.08;
    ctx.beginPath();
    ctx.arc(S * 0.22, S * 0.78, S * (0.22 + k * 0.24), -Math.PI * 0.52, 0.02);
    ctx.stroke();
  }
  pop();

  // 12 — directional arrow
  pop = push(12);
  ctx.fillStyle = PALE;
  ctx.beginPath();
  ctx.moveTo(S / 2, S * 0.1);
  ctx.lineTo(S * 0.88, S * 0.5); ctx.lineTo(S * 0.66, S * 0.5);
  ctx.lineTo(S * 0.66, S * 0.9); ctx.lineTo(S * 0.34, S * 0.9);
  ctx.lineTo(S * 0.34, S * 0.5); ctx.lineTo(S * 0.12, S * 0.5);
  ctx.closePath(); ctx.fill();
  pop();

  // 13 — diagonal caution band
  pop = push(13);
  ctx.fillStyle = 'rgba(18,18,20,0.95)';
  ctx.fillRect(0, 0, S, S);
  ctx.fillStyle = AMBER;
  ctx.save();
  ctx.beginPath(); ctx.rect(0, 0, S, S); ctx.clip();
  for (let k = -4; k < 8; k++) {
    ctx.beginPath();
    ctx.moveTo(k * S * 0.3, 0); ctx.lineTo(k * S * 0.3 + S * 0.15, 0);
    ctx.lineTo(k * S * 0.3 + S * 0.15 + S, S); ctx.lineTo(k * S * 0.3 + S, S);
    ctx.closePath(); ctx.fill();
  }
  ctx.restore();
  pop();

  // 14 — tie-down point
  pop = push(14);
  ctx.strokeStyle = PALE;
  ctx.lineWidth = S * 0.06;
  ctx.beginPath(); ctx.arc(S / 2, S / 2, S * 0.34, 0, Math.PI * 2); ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(S * 0.16, S / 2); ctx.lineTo(S * 0.84, S / 2);
  ctx.moveTo(S / 2, S * 0.16); ctx.lineTo(S / 2, S * 0.84);
  ctx.stroke();
  pop();

  // 15 — tick strip
  pop = push(15);
  ctx.fillStyle = PALE;
  ctx.fillRect(0, S * 0.44, S, S * 0.06);
  for (let k = 0; k < 8; k++) {
    const tall = k % 4 === 0;
    ctx.fillRect(k * S * 0.125, S * 0.5, S * 0.035, tall ? S * 0.34 : S * 0.16);
  }
  pop();

  return c;
}

/** UV rect for an atlas cell, 4x4 grid, v flipped for texture space. */
export function stencilUV(cell) {
  const cx = cell % 4;
  const cy = Math.floor(cell / 4);
  return { u0: cx / 4, v0: 1 - (cy + 1) / 4, s: 0.25 };
}

// ---------------------------------------------------------------------------
// CRT panel used for gallery monitors and the console readout.
// ---------------------------------------------------------------------------
function screenCanvas(size = 256, seed = 5, hue = 'cool') {
  const c = canvas(size);
  const ctx = c.getContext('2d');
  const rng = makeRNG(seed);
  ctx.fillStyle = hue === 'cool' ? '#06121e' : '#0d0a03';
  ctx.fillRect(0, 0, size, size);
  const ink = hue === 'cool' ? '#79b8f0' : '#e8b21a';
  ctx.fillStyle = ink;
  // fake readout rows: bars, a plotted trace, a block of tick marks
  for (let r = 0; r < 14; r++) {
    const y = 12 + r * 16;
    if (rng() < 0.35) {
      ctx.globalAlpha = 0.85;
      ctx.fillRect(14, y, rng() * (size - 60) + 24, 5);
    } else {
      ctx.globalAlpha = 0.5;
      for (let k = 0; k < 10; k++) if (rng() < 0.65) ctx.fillRect(14 + k * 22, y, 12, 5);
    }
  }
  ctx.globalAlpha = 0.95;
  ctx.strokeStyle = ink;
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  for (let x = 0; x <= size; x += 8) {
    const y = size * 0.72 + Math.sin(x * 0.06) * 18 + (rng() - 0.5) * 10;
    x ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
  }
  ctx.stroke();
  // scanlines
  ctx.globalAlpha = 1;
  ctx.fillStyle = 'rgba(0,0,0,0.42)';
  for (let y = 0; y < size; y += 3) ctx.fillRect(0, y, size, 1.4);
  return c;
}

// ---------------------------------------------------------------------------
// Volumetric shaft — additive cone, brightest where you look through the most
// of it.  One merged mesh carries every shaft in the room.
// ---------------------------------------------------------------------------
const SHAFT_VERT = /* glsl */`
  varying float vT;
  varying vec3 vN;
  varying vec3 vV;
  varying float vSeed;
  attribute float aSeed;
  void main() {
    vT = uv.y;
    vSeed = aSeed;
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    vN = normalize(normalMatrix * normal);
    vV = normalize(-mv.xyz);
    gl_Position = projectionMatrix * mv;
  }
`;

const SHAFT_FRAG = /* glsl */`
  uniform vec3 uColor;
  uniform float uOpacity;
  uniform float uTime;
  varying float vT;
  varying vec3 vN;
  varying vec3 vV;
  varying float vSeed;
  void main() {
    // thickness through the cone wall approximated by the view/normal angle
    float f = abs(dot(normalize(vN), normalize(vV)));
    f = pow(clamp(f, 0.0, 1.0), 1.35);
    // uv.y is 1 at the lamp, 0 at the floor — brightest at the source
    float fall = pow(clamp(vT, 0.0, 1.0), 1.9);
    float flick = 0.9 + 0.1 * sin(uTime * (1.7 + vSeed * 2.3) + vSeed * 31.0);
    gl_FragColor = vec4(uColor, f * fall * uOpacity * flick);
  }
`;

const DUST_VERT = /* glsl */`
  attribute float aSize;
  attribute float aBright;
  attribute float aPhase;
  uniform float uTime;
  uniform float uPix;
  uniform float uSpan;
  varying float vB;
  void main() {
    vec3 p = position;
    p.y = mod(p.y + uTime * 0.075 + aPhase * uSpan, uSpan) + 0.35;
    p.x += sin(uTime * 0.12 + aPhase * 44.0) * 0.75;
    p.z += cos(uTime * 0.095 + aPhase * 37.0) * 0.75;
    vec4 mv = modelViewMatrix * vec4(p, 1.0);
    float dist = max(0.4, -mv.z);
    gl_PointSize = aSize * uPix * (16.0 / dist);
    gl_Position = projectionMatrix * mv;
    // Motes only read as motes up close. Without this falloff the far half of
    // the room clamps to 1px dots and the chamber fills with fireflies.
    float near = smoothstep(1.0, 3.5, dist);
    float far = 1.0 - smoothstep(11.0, 26.0, dist);
    vB = aBright * near * far;
  }
`;

const DUST_FRAG = /* glsl */`
  uniform vec3 uColor;
  uniform float uOpacity;
  varying float vB;
  void main() {
    float d = length(gl_PointCoord - 0.5);
    float a = smoothstep(0.5, 0.02, d);
    gl_FragColor = vec4(uColor * vB, a * vB * uOpacity);
  }
`;

/**
 * Build every material the chamber needs. Local canvas textures are owned
 * here and freed by dispose(); textures pulled from core/textures.js are
 * globally cached and deliberately left alone.
 */
export function makeMaterials(rng) {
  const owned = [];
  const keep = (t) => { owned.push(t); return t; };

  const conc = concrete({ size: 512, seed: 3, base: [102, 106, 114], speck: 0.7 });
  const steelTex = metalPanel({ size: 512, seed: 11, base: '#4a5058', grid: 3, wear: 0.7 });
  const alloyTex = metalPanel({ size: 512, seed: 23, base: '#8a919a', grid: 2, wear: 0.45 });
  const hazardTex = stripes({ size: 256, a: '#e8b21a', b: '#1b1b1e', angle: 52, count: 6 });

  const tread = keep(tex(treadPlateCanvas(512, 17)));
  const rockMap = keep(tex(rockCanvas(512, 41)));
  const gratingA = keep(tex(gratingCanvas(128), { srgb: false, filter: THREE.NearestFilter }));
  const stencil = keep(tex(stencilAtlasCanvas(1024)));
  stencil.wrapS = stencil.wrapT = THREE.ClampToEdgeWrapping;
  const screenCool = keep(tex(screenCanvas(256, 5, 'cool')));
  const screenWarm = keep(tex(screenCanvas(256, 9, 'warm')));

  const M = {};

  M.concrete = new THREE.MeshStandardMaterial({
    map: conc.map, normalMap: conc.normalMap, roughnessMap: conc.roughnessMap,
    color: 0x8a8f97, roughness: 1.0, metalness: 0.02, vertexColors: true,
    normalScale: new THREE.Vector2(0.85, 0.85),
  });

  M.rock = new THREE.MeshStandardMaterial({
    map: rockMap, color: 0x9a938a, roughness: 1.0, metalness: 0.0,
    vertexColors: true, flatShading: false,
  });

  M.steel = new THREE.MeshStandardMaterial({
    map: steelTex.map, normalMap: steelTex.normalMap, roughnessMap: steelTex.roughnessMap,
    color: 0x666d77, roughness: 0.78, metalness: 0.55, vertexColors: true,
  });

  M.alloy = new THREE.MeshStandardMaterial({
    map: alloyTex.map, normalMap: alloyTex.normalMap, roughnessMap: alloyTex.roughnessMap,
    color: 0x9aa1aa, roughness: 0.5, metalness: 0.75, vertexColors: true,
  });

  M.tread = new THREE.MeshStandardMaterial({
    map: tread, color: 0x9aa0a8, roughness: 0.62, metalness: 0.6, vertexColors: true,
  });

  M.hazard = new THREE.MeshStandardMaterial({
    map: hazardTex, color: 0xffffff, roughness: 0.7, metalness: 0.2, vertexColors: true,
  });

  M.rubber = new THREE.MeshStandardMaterial({
    color: 0x1d2026, roughness: 0.92, metalness: 0.1, vertexColors: true,
  });

  M.grating = new THREE.MeshStandardMaterial({
    map: alloyTex.map, alphaMap: gratingA, alphaTest: 0.45,
    color: 0x6a717a, roughness: 0.7, metalness: 0.7,
    side: THREE.DoubleSide, vertexColors: true,
  });

  M.stencil = new THREE.MeshStandardMaterial({
    map: stencil, transparent: true, roughness: 0.95, metalness: 0.0,
    color: 0xffffff, vertexColors: true, depthWrite: false,
    polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3,
  });

  M.glass = new THREE.MeshStandardMaterial({
    color: 0x14232f, roughness: 0.06, metalness: 0.35,
    transparent: true, opacity: 0.5, side: THREE.DoubleSide,
  });

  M.darkTrim = new THREE.MeshStandardMaterial({
    color: 0x25292f, roughness: 0.85, metalness: 0.35, vertexColors: true,
  });

  // --- emissives. Colour components above 1 push the bloom threshold. ---
  M.bulb = new THREE.MeshBasicMaterial({ color: new THREE.Color(4.0, 2.3, 1.05), fog: false });
  // Kept just over the bloom threshold in blue so the strips read as lit
  // fixtures. Higher and the long gallery strip blooms into a white sabre
  // slashing across the frame.
  M.coolStrip = new THREE.MeshBasicMaterial({ color: new THREE.Color(0.26, 0.52, 0.98) });
  M.warmStrip = new THREE.MeshBasicMaterial({ color: new THREE.Color(1.7, 1.0, 0.42) });
  M.klaxon = new THREE.MeshBasicMaterial({ color: new THREE.Color(0.30, 0.035, 0.02) });
  M.monitor = new THREE.MeshBasicMaterial({ map: screenCool, color: new THREE.Color(1.5, 1.5, 1.5) });
  M.readout = new THREE.MeshBasicMaterial({ map: screenWarm, color: new THREE.Color(1.8, 1.6, 1.1) });

  const glow = glowSprite({ size: 128, power: 2.4 });
  M.halo = new THREE.MeshBasicMaterial({
    map: glow, transparent: true, blending: THREE.AdditiveBlending,
    depthWrite: false, color: new THREE.Color(1.5, 1.0, 0.5), fog: false,
  });
  M.haloCool = new THREE.MeshBasicMaterial({
    map: glow, transparent: true, blending: THREE.AdditiveBlending,
    depthWrite: false, color: new THREE.Color(0.5, 0.85, 1.5), fog: false,
  });

  M.shaft = new THREE.ShaderMaterial({
    uniforms: {
      uColor: { value: new THREE.Color(1.0, 0.66, 0.34) },
      uOpacity: { value: 0.15 },
      uTime: { value: 0 },
    },
    vertexShader: SHAFT_VERT,
    fragmentShader: SHAFT_FRAG,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.FrontSide,
  });

  M.dust = new THREE.ShaderMaterial({
    uniforms: {
      uColor: { value: new THREE.Color(1.0, 0.78, 0.52) },
      uOpacity: { value: 0.30 },
      uTime: { value: 0 },
      uPix: { value: Math.min(typeof devicePixelRatio === 'number' ? devicePixelRatio : 1, 2) },
      uSpan: { value: 13.0 },
    },
    vertexShader: DUST_VERT,
    fragmentShader: DUST_FRAG,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });

  M.dispose = () => {
    for (const t of owned) t.dispose();
    for (const k of Object.keys(M)) {
      const m = M[k];
      if (m && m.isMaterial) m.dispose();
    }
  };

  return M;
}
