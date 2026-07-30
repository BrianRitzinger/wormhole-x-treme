// Procedural texture factory. Everything here draws into a canvas or a
// DataTexture at runtime — the build ships zero image files.
//
// All generators are seeded and cached so repeated calls are cheap.

import * as THREE from 'three';
import { Noise, makeRNG, clamp, lerp, worley2 } from './rng.js';

const cache = new Map();
function cached(key, make) {
  if (cache.has(key)) return cache.get(key);
  const v = make();
  cache.set(key, v);
  return v;
}

function canvas(size, h) {
  const c = document.createElement('canvas');
  c.width = size;
  c.height = h || size;
  return c;
}

function finish(c, { repeat = 1, srgb = false, aniso = 8 } = {}) {
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(repeat, repeat);
  t.anisotropy = aniso;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.needsUpdate = true;
  return t;
}

/**
 * Derive a tangent-space normal map from a greyscale height canvas.
 * Wraps at the edges so tiling stays seamless.
 */
export function normalFromHeight(heightCanvas, strength = 2.0) {
  const s = heightCanvas.width;
  const h = heightCanvas.height;
  const src = heightCanvas.getContext('2d').getImageData(0, 0, s, h).data;
  const out = new Uint8Array(s * h * 4);
  const at = (x, y) => src[((((y + h) % h) * s + ((x + s) % s)) << 2)] / 255;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < s; x++) {
      const dx = (at(x + 1, y) - at(x - 1, y)) * strength;
      const dy = (at(x, y + 1) - at(x, y - 1)) * strength;
      let nx = -dx, ny = -dy, nz = 1;
      const l = Math.hypot(nx, ny, nz);
      nx /= l; ny /= l; nz /= l;
      const i = (y * s + x) << 2;
      out[i] = (nx * 0.5 + 0.5) * 255;
      out[i + 1] = (ny * 0.5 + 0.5) * 255;
      out[i + 2] = (nz * 0.5 + 0.5) * 255;
      out[i + 3] = 255;
    }
  }
  const t = new THREE.DataTexture(out, s, h, THREE.RGBAFormat);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.needsUpdate = true;
  return t;
}

/** Fine multi-octave grain, useful as a roughness/detail layer. */
export function grainCanvas(size = 256, seed = 1, octaves = 5, scale = 6) {
  const c = canvas(size);
  const ctx = c.getContext('2d');
  const img = ctx.createImageData(size, size);
  const n = new Noise(seed);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      // tileable fbm via 4-way blend
      const u = x / size, v = y / size;
      let s = 0, amp = 1, freq = scale, norm = 0;
      for (let o = 0; o < octaves; o++) {
        // sample on a torus so it tiles
        const a = u * Math.PI * 2, b = v * Math.PI * 2;
        s += amp * n.fbm3(Math.cos(a) * freq * 0.16, Math.sin(a) * freq * 0.16, (Math.cos(b) * freq * 0.16 + Math.sin(b) * freq * 0.16), 1);
        norm += amp; amp *= 0.5; freq *= 2;
      }
      const val = clamp(0.5 + 0.5 * (s / norm), 0, 1);
      const i = (y * size + x) << 2;
      const g = (val * 255) | 0;
      img.data[i] = img.data[i + 1] = img.data[i + 2] = g;
      img.data[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return c;
}

/**
 * Brushed / scratched metal panel plate.
 * Returns { map, normalMap, roughnessMap } ready for MeshStandardMaterial.
 */
export function metalPanel(opts = {}) {
  const {
    size = 512,
    seed = 7,
    base = '#5c6168',
    grid = 4,
    rivets = true,
    wear = 0.6,
    tint = null,
  } = opts;
  const key = `metal:${size}:${seed}:${base}:${grid}:${rivets}:${wear}:${tint}`;
  return cached(key, () => {
    const rng = makeRNG(seed);
    const c = canvas(size);
    const ctx = c.getContext('2d');
    const hc = canvas(size);
    const hx = hc.getContext('2d');

    ctx.fillStyle = base;
    ctx.fillRect(0, 0, size, size);
    hx.fillStyle = '#808080';
    hx.fillRect(0, 0, size, size);

    // subtle plate-to-plate value variation
    const cell = size / grid;
    for (let gy = 0; gy < grid; gy++) {
      for (let gx = 0; gx < grid; gx++) {
        const v = (rng() - 0.5) * 26;
        ctx.fillStyle = `rgba(${v > 0 ? 255 : 0},${v > 0 ? 255 : 0},${v > 0 ? 255 : 0},${Math.abs(v) / 255})`;
        ctx.fillRect(gx * cell, gy * cell, cell, cell);
      }
    }

    // brushed streaks
    ctx.globalAlpha = 0.05;
    for (let i = 0; i < size * 2.5; i++) {
      const y = rng() * size;
      const w = rng() * size * 0.7;
      const x = rng() * size;
      ctx.strokeStyle = rng() < 0.5 ? '#000' : '#fff';
      ctx.lineWidth = rng() * 1.6 + 0.3;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x + w, y + (rng() - 0.5) * 2);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;

    // panel seams (in both colour and height)
    const seam = (x0, y0, x1, y1) => {
      ctx.strokeStyle = 'rgba(0,0,0,0.55)';
      ctx.lineWidth = Math.max(2, size / 220);
      ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x1, y1); ctx.stroke();
      ctx.strokeStyle = 'rgba(255,255,255,0.14)';
      ctx.lineWidth = Math.max(1, size / 440);
      ctx.beginPath(); ctx.moveTo(x0 + 1.5, y0 + 1.5); ctx.lineTo(x1 + 1.5, y1 + 1.5); ctx.stroke();
      hx.strokeStyle = '#2a2a2a';
      hx.lineWidth = Math.max(2, size / 200);
      hx.beginPath(); hx.moveTo(x0, y0); hx.lineTo(x1, y1); hx.stroke();
    };
    for (let i = 0; i <= grid; i++) {
      const p = (i / grid) * size;
      seam(p, 0, p, size);
      seam(0, p, size, p);
    }

    // rivets
    if (rivets) {
      const inset = cell * 0.12;
      for (let gy = 0; gy < grid; gy++) {
        for (let gx = 0; gx < grid; gx++) {
          const corners = [
            [gx * cell + inset, gy * cell + inset],
            [(gx + 1) * cell - inset, gy * cell + inset],
            [gx * cell + inset, (gy + 1) * cell - inset],
            [(gx + 1) * cell - inset, (gy + 1) * cell - inset],
          ];
          for (const [x, y] of corners) {
            const r = Math.max(1.6, size / 190);
            const g = ctx.createRadialGradient(x - r * 0.3, y - r * 0.3, 0, x, y, r);
            g.addColorStop(0, 'rgba(255,255,255,0.45)');
            g.addColorStop(0.6, 'rgba(0,0,0,0.15)');
            g.addColorStop(1, 'rgba(0,0,0,0.4)');
            ctx.fillStyle = g;
            ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
            hx.fillStyle = '#c8c8c8';
            hx.beginPath(); hx.arc(x, y, r * 0.8, 0, Math.PI * 2); hx.fill();
          }
        }
      }
    }

    // grime in the corners / along seams
    if (wear > 0) {
      const n = new Noise(seed + 91);
      const img = ctx.getImageData(0, 0, size, size);
      for (let y = 0; y < size; y++) {
        for (let x = 0; x < size; x++) {
          const f = n.fbm2(x / size * 5, y / size * 5, 4) * 0.5 + 0.5;
          const dirt = clamp((f - 0.45) * 2.2, 0, 1) * wear;
          const i = (y * size + x) << 2;
          img.data[i] = lerp(img.data[i], 28, dirt * 0.45);
          img.data[i + 1] = lerp(img.data[i + 1], 24, dirt * 0.45);
          img.data[i + 2] = lerp(img.data[i + 2], 20, dirt * 0.45);
        }
      }
      ctx.putImageData(img, 0, 0);
    }

    if (tint) {
      ctx.globalCompositeOperation = 'multiply';
      ctx.fillStyle = tint;
      ctx.fillRect(0, 0, size, size);
      ctx.globalCompositeOperation = 'source-over';
    }

    // roughness: inverse-ish of the height detail, biased by grime
    const rc = canvas(size);
    const rctx = rc.getContext('2d');
    const src = ctx.getImageData(0, 0, size, size).data;
    const rimg = rctx.createImageData(size, size);
    for (let i = 0; i < size * size; i++) {
      const lum = (src[i * 4] + src[i * 4 + 1] + src[i * 4 + 2]) / 765;
      const r = clamp(0.9 - lum * 0.45, 0.18, 0.95);
      rimg.data[i * 4] = rimg.data[i * 4 + 1] = rimg.data[i * 4 + 2] = (r * 255) | 0;
      rimg.data[i * 4 + 3] = 255;
    }
    rctx.putImageData(rimg, 0, 0);

    return {
      map: finish(c, { srgb: true }),
      normalMap: normalFromHeight(hc, 1.6),
      roughnessMap: finish(rc),
    };
  });
}

/** Rough cast concrete / bedrock for facility walls and floors. */
export function concrete(opts = {}) {
  const { size = 512, seed = 3, base = [92, 90, 86], speck = 0.5 } = opts;
  const key = `concrete:${size}:${seed}:${base.join()}:${speck}`;
  return cached(key, () => {
    const c = canvas(size);
    const ctx = c.getContext('2d');
    const hc = canvas(size);
    const hx = hc.getContext('2d');
    const n = new Noise(seed);
    const img = ctx.createImageData(size, size);
    const himg = hx.createImageData(size, size);
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const u = x / size, v = y / size;
        const f = n.fbm2(u * 8, v * 8, 5) * 0.5 + 0.5;
        const g = n.fbm2(u * 34 + 11, v * 34 + 7, 3) * 0.5 + 0.5;
        const w = worley2(u * 12, v * 12, seed).f1;
        const mix = clamp(f * 0.6 + g * 0.25 + (1 - w) * 0.2, 0, 1);
        const shade = 0.72 + mix * 0.5;
        const i = (y * size + x) << 2;
        img.data[i] = clamp(base[0] * shade, 0, 255);
        img.data[i + 1] = clamp(base[1] * shade, 0, 255);
        img.data[i + 2] = clamp(base[2] * shade, 0, 255);
        img.data[i + 3] = 255;
        const hv = clamp(mix * 255, 0, 255);
        himg.data[i] = himg.data[i + 1] = himg.data[i + 2] = hv;
        himg.data[i + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
    hx.putImageData(himg, 0, 0);

    // aggregate specks
    const rng = makeRNG(seed + 5);
    for (let i = 0; i < size * speck * 3; i++) {
      const x = rng() * size, y = rng() * size, r = rng() * 1.8 + 0.4;
      const dark = rng() < 0.5;
      ctx.fillStyle = dark ? 'rgba(0,0,0,0.22)' : 'rgba(255,255,255,0.12)';
      ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
    }

    return {
      map: finish(c, { srgb: true }),
      normalMap: normalFromHeight(hc, 1.1),
      roughnessMap: finish(grainCanvas(size, seed + 40, 4, 10)),
    };
  });
}

/** Emissive strip / warning-stripe decal sheet. */
export function stripes(opts = {}) {
  const { size = 256, a = '#e8b21a', b = '#1b1b1e', angle = 45, count = 8 } = opts;
  return cached(`stripes:${size}:${a}:${b}:${angle}:${count}`, () => {
    const c = canvas(size);
    const ctx = c.getContext('2d');
    ctx.fillStyle = b;
    ctx.fillRect(0, 0, size, size);
    ctx.save();
    ctx.translate(size / 2, size / 2);
    ctx.rotate((angle * Math.PI) / 180);
    ctx.fillStyle = a;
    const w = (size * 2) / count;
    for (let i = -count; i < count * 2; i++) {
      ctx.fillRect(-size + i * w, -size, w / 2, size * 2);
    }
    ctx.restore();
    return finish(c, { srgb: true });
  });
}

/** Radial glow sprite — used for lamp flares, particles, halos. */
export function glowSprite(opts = {}) {
  const { size = 128, inner = 'rgba(255,255,255,1)', outer = 'rgba(255,255,255,0)', power = 2 } = opts;
  return cached(`glow:${size}:${inner}:${outer}:${power}`, () => {
    const c = canvas(size);
    const ctx = c.getContext('2d');
    const img = ctx.createImageData(size, size);
    const parse = (s) => {
      const m = s.match(/rgba?\(([^)]+)\)/);
      const p = m[1].split(',').map((x) => parseFloat(x));
      return [p[0], p[1], p[2], p[3] === undefined ? 1 : p[3]];
    };
    const ci = parse(inner), co = parse(outer);
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const dx = (x + 0.5) / size * 2 - 1;
        const dy = (y + 0.5) / size * 2 - 1;
        const d = clamp(1 - Math.hypot(dx, dy), 0, 1);
        const t = Math.pow(d, power);
        const i = (y * size + x) << 2;
        img.data[i] = lerp(co[0], ci[0], t);
        img.data[i + 1] = lerp(co[1], ci[1], t);
        img.data[i + 2] = lerp(co[2], ci[2], t);
        img.data[i + 3] = lerp(co[3], ci[3], t) * 255;
      }
    }
    ctx.putImageData(img, 0, 0);
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    t.needsUpdate = true;
    return t;
  });
}

/** Soft round particle with a hard-ish core, for dust motes and sparks. */
export function particleSprite(size = 64) {
  return glowSprite({ size, power: 3.2 });
}

/** Generic tiling noise texture (greyscale) as a THREE.Texture. */
export function noiseTexture(size = 256, seed = 1, scale = 6) {
  return cached(`noisetex:${size}:${seed}:${scale}`, () => finish(grainCanvas(size, seed, 5, scale)));
}

/**
 * Blue-noise-ish RGBA texture for dithering / shader jitter.
 * Cheap white noise is fine for our purposes.
 */
export function randomTexture(size = 128, seed = 9) {
  return cached(`rand:${size}:${seed}`, () => {
    const rng = makeRNG(seed);
    const data = new Uint8Array(size * size * 4);
    for (let i = 0; i < data.length; i++) data[i] = (rng() * 255) | 0;
    const t = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.magFilter = t.minFilter = THREE.NearestFilter;
    t.needsUpdate = true;
    return t;
  });
}

/** Dispose everything the cache holds (used on teardown / hot reload). */
export function disposeTextureCache() {
  for (const v of cache.values()) {
    if (v && v.isTexture) v.dispose();
    else if (v && typeof v === 'object') {
      for (const k of Object.keys(v)) if (v[k] && v[k].isTexture) v[k].dispose();
    }
  }
  cache.clear();
}
