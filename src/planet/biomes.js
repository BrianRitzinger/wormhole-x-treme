// Biome archetypes. Each one commits hard to a single dominant hue with one
// complementary accent, and owns its own terrain formation, ground shading
// rules, scatter list, sky, weather and audio key. The address seed picks one
// archetype and then jitters everything inside it, so two addresses that land
// on the same archetype still read as different places.

import * as THREE from 'three';
import { clamp, lerp, smoothstep } from '../core/rng.js';

const C = (hex) => new THREE.Color(hex);

// Shading scratch — build-time only, reused so the vertex loop never allocates.
export const shadeOut = { r: 0, g: 0, b: 0, glow: 0 };

function mix(out, a, b, t) {
  out.r = a.r + (b.r - a.r) * t;
  out.g = a.g + (b.g - a.g) * t;
  out.b = a.b + (b.b - a.b) * t;
}
function scale(out, m) { out.r *= m; out.g *= m; out.b *= m; }

// ---------------------------------------------------------------------------
// Archetype table. `height` and `shade` are factories closed over the world's
// own Noise instance, so every world's terrain is unique even within a type.
// ---------------------------------------------------------------------------

export const ARCHETYPES = [

  // ------------------------------------------------------------------ 1 ---
  {
    key: 'ferric_basin',
    title: 'Ferric Basin',
    ambientAudio: 'wind',
    exposure: 1.02,
    sun: { color: 0xff9552, intensity: 2.5, elev: 0.13, size: 0.055, halo: 1.6 },
    hemi: { sky: 0xffb083, ground: 0x4a2318, intensity: 0.55 },
    fog: { color: 0xbe7850, density: 0.00135 },
    sky: {
      zenith: 0x51364f, horizon: 0xd08553, ground: 0x8a5236,
      cloudHi: 0xffd2a6, cloudLo: 0x7c4a3e, cloud: 0.42, cloudScale: 1.5, cloudSpeed: 0.011,
      stars: 0.0, aurora: 0.0, hazePow: 3.0,
    },
    bodies: [{ type: 'rock', ang: 0.030, elev: 0.55, azim: 2.1, color: 0xc9b39a, dark: 0x53483d }],
    rim: { amp: 210, start: 520, end: 1500, freq: 0.00085, oct: 5 },
    weather: { kind: 'dust', count: 2600, color: 0xd6a173, size: 1.0, fall: 0.25, wind: [5.5, 0, 1.4], swirl: 2.2, box: 130, opacity: 0.30, additive: false },
    devils: 3,
    landmark: 'arch',
    scatter: ['boulder', 'rubble', 'fin', 'driedstalk'],
    glowColor: 0x000000,

    height(n) {
      const s = 0.00135;
      return (x, z) => {
        const w = n.warped2(x * s, z * s, 1.6, 5);
        // terrace the warped field into wind-cut mesa steps
        const u = w * 0.5 + 0.5;
        const steps = 4.5;
        const fl = Math.floor(u * steps);
        const fr = u * steps - fl;
        const terraced = (fl + smoothstep(0.62, 0.97, fr)) / steps;
        let y = (terraced * 2 - 1) * 46;
        // the basin floor drowns low ground into a salt flat
        const flat = smoothstep(-0.22, 0.10, terraced * 2 - 1);
        y = lerp(-9.5, y, flat);
        y += n.fbm2(x * 0.017 + 4, z * 0.017 - 2, 3) * 1.15;
        return y;
      };
    },
    shade(n) {
      const rust = C(0x8f4a2f), sed = C(0xc08052), dark = C(0x4d2a1e), salt = C(0xd9cfb4);
      return (x, z, h, up, o) => {
        const grain = n.fbm2(x * 0.09, z * 0.09, 2) * 0.5 + 0.5;
        const band = n.fbm2(x * 0.012, z * 0.012 + 17, 3) * 0.5 + 0.5;
        mix(o, rust, sed, clamp(band * 0.85 + grain * 0.3, 0, 1));
        mix(o, o, dark, smoothstep(0.86, 0.52, up));            // steep faces
        const saltAmt = smoothstep(-6.0, -8.8, h) * smoothstep(0.90, 0.985, up)
          * smoothstep(0.35, 0.65, n.fbm2(x * 0.004 + 9, z * 0.004, 3) * 0.5 + 0.5);
        mix(o, o, salt, saltAmt);
        scale(o, 0.86 + grain * 0.28);
        o.glow = 0;
      };
    },
  },

  // ------------------------------------------------------------------ 2 ---
  {
    key: 'glacial_shelf',
    title: 'Glacial Shelf',
    ambientAudio: 'wind',
    // Snow is near-total albedo, so this biome needs markedly less of
    // everything than a dark world or the lower half of the frame clips white.
    exposure: 0.86,
    sun: { color: 0xdff0ff, intensity: 2.0, elev: 0.24, size: 0.028, halo: 1.5 },
    hemi: { sky: 0x9fc4e8, ground: 0x2d4d6e, intensity: 0.5 },
    fog: { color: 0xa8c4da, density: 0.0030 },
    sky: {
      zenith: 0x7ea9cf, horizon: 0xdceaf4, ground: 0xc3d6e3,
      cloudHi: 0xffffff, cloudLo: 0x9db3c4, cloud: 0.62, cloudScale: 1.0, cloudSpeed: 0.020,
      stars: 0.0, aurora: 0.0, hazePow: 2.0,
    },
    bodies: [{ type: 'rock', ang: 0.024, elev: 0.72, azim: 4.4, color: 0xe4ecf4, dark: 0x63707d }],
    rim: { amp: 260, start: 480, end: 1400, freq: 0.00095, oct: 5 },
    weather: { kind: 'snow', count: 3400, color: 0xf2f9ff, size: 1.15, fall: 2.4, wind: [7.5, 0, 2.0], swirl: 1.6, box: 110, opacity: 0.62, additive: false },
    devils: 0,
    landmark: 'seracs',
    scatter: ['erratic', 'rubble', 'iceshard', 'drift'],
    glowColor: 0x2a7ec4,

    height(n) {
      return (x, z) => {
        let y = n.fbm2(x * 0.0016, z * 0.0016, 4) * 30;
        y += Math.pow(n.ridged2(x * 0.0055 + 31, z * 0.0055, 4), 2.2) * 20;
        // crevasse field — narrow, deep, following the flow direction
        const c = Math.abs(n.noise2(x * 0.0032 + 7, z * 0.0032 - 3));
        y -= smoothstep(0.075, 0.0, c) * 11;
        const c2 = Math.abs(n.noise2(x * 0.0061 - 12, z * 0.0061 + 5));
        y -= smoothstep(0.035, 0.0, c2) * 7;
        y += n.fbm2(x * 0.045, z * 0.045, 2) * 0.42;
        return y;
      };
    },
    shade(n) {
      const snow = C(0xe9f3fb), ice = C(0x74a6c6), deep = C(0x2f6c95), rock = C(0x484f58);
      return (x, z, h, up, o) => {
        const drift = n.fbm2(x * 0.06, z * 0.06, 2) * 0.5 + 0.5;
        mix(o, snow, ice, smoothstep(0.97, 0.80, up) * 0.9);
        mix(o, o, deep, smoothstep(0.94, 0.62, up) * smoothstep(6, -6, h));
        mix(o, o, rock, smoothstep(0.62, 0.34, up));
        scale(o, 0.90 + drift * 0.22);
        o.glow = smoothstep(0.90, 0.55, up) * smoothstep(4, -8, h) * 0.30;
      };
    },
  },

  // ------------------------------------------------------------------ 3 ---
  {
    key: 'obsidian_waste',
    title: 'Obsidian Waste',
    ambientAudio: 'alien_eerie',
    exposure: 1.15,
    sun: { color: 0xff6a33, intensity: 1.5, elev: 0.34, size: 0.038, halo: 2.8 },
    hemi: { sky: 0x8c3620, ground: 0x180d0b, intensity: 0.5 },
    fog: { color: 0x4e1a14, density: 0.0022 },
    sky: {
      zenith: 0x150a10, horizon: 0x8c2c19, ground: 0x2a0e0a,
      cloudHi: 0x9a3a24, cloudLo: 0x1b0e10, cloud: 0.70, cloudScale: 1.9, cloudSpeed: 0.016,
      stars: 0.35, aurora: 0.0, hazePow: 2.4,
    },
    bodies: [{ type: 'rock', ang: 0.038, elev: 0.42, azim: 3.6, color: 0x8c5545, dark: 0x241413 }],
    rim: { amp: 240, start: 500, end: 1500, freq: 0.0011, oct: 5 },
    weather: { kind: 'ash', count: 3000, color: 0x9b8f8c, size: 1.1, fall: 1.5, wind: [2.2, 0, 0.9], swirl: 1.9, box: 120, opacity: 0.40, additive: false },
    embers: { count: 900, color: 0xff8a2a, size: 1.6, rise: 3.2, box: 90 },
    devils: 0,
    landmark: 'vent',
    scatter: ['glassblock', 'rubble', 'obelisk', 'cinder'],
    glowColor: 0xff4d0a,

    height(n) {
      return (x, z) => {
        let y = n.fbm2(x * 0.0020, z * 0.0020, 4) * 14;
        y += Math.pow(n.ridged2(x * 0.0013 + 5, z * 0.0013, 3), 3.2) * 78;
        y -= smoothstep(0.80, 0.99, n.ridged2(x * 0.0038 + 13, z * 0.0038, 3)) * 6.5;
        y += n.fbm2(x * 0.035, z * 0.035, 3) * 0.7;
        return y;
      };
    },
    shade(n) {
      const glass = C(0x14121a), crust = C(0x2b2226), ash = C(0x4a4245), scorch = C(0x6d2a16);
      return (x, z, h, up, o) => {
        const g = n.fbm2(x * 0.05, z * 0.05, 3) * 0.5 + 0.5;
        mix(o, glass, crust, g);
        mix(o, o, ash, smoothstep(0.986, 0.999, up) * 0.7);
        mix(o, o, scorch, smoothstep(0.80, 0.45, up) * 0.6);
        scale(o, 0.85 + g * 0.35);
        // molten channels ride the same ridged fissure field the terrain cut
        o.glow = Math.pow(smoothstep(0.83, 0.995, n.ridged2(x * 0.0038 + 13, z * 0.0038, 3)), 1.5) * 4.0;
      };
    },
  },

  // ------------------------------------------------------------------ 4 ---
  {
    key: 'prism_steppe',
    title: 'Prism Steppe',
    ambientAudio: 'alien_calm',
    exposure: 1.28,
    sun: { color: 0xbfd0ff, intensity: 1.15, elev: 0.17, size: 0.020, halo: 1.2 },
    hemi: { sky: 0x4d78c8, ground: 0x1b2136, intensity: 0.75 },
    fog: { color: 0x1d2f52, density: 0.00125 },
    sky: {
      zenith: 0x080f2c, horizon: 0x27406e, ground: 0x0f1830,
      cloudHi: 0x4a6698, cloudLo: 0x101a34, cloud: 0.22, cloudScale: 1.2, cloudSpeed: 0.006,
      stars: 1.0, aurora: 1.0, hazePow: 2.0,
      auroraA: 0x4dffb0, auroraB: 0x9a5cff,
    },
    bodies: [
      { type: 'rock', ang: 0.042, elev: 0.50, azim: 5.3, color: 0xb9c6d8, dark: 0x3a4250 },
      { type: 'rock', ang: 0.016, elev: 0.31, azim: 1.2, color: 0xd8c8b0, dark: 0x40382e },
    ],
    rim: { amp: 150, start: 560, end: 1600, freq: 0.00080, oct: 4 },
    weather: { kind: 'motes', count: 1500, color: 0x9fe8ff, size: 1.5, fall: 0.12, wind: [1.0, 0, 0.5], swirl: 3.2, box: 100, opacity: 0.55, additive: true },
    devils: 0,
    landmark: 'cathedral',
    scatter: ['megacrystal', 'crystal', 'palerock', 'shardlet'],
    glowColor: 0x2f7fbf,

    height(n) {
      return (x, z) => {
        let y = n.warped2(x * 0.0011, z * 0.0011, 1.1, 4) * 19;
        y += smoothstep(0.15, 0.55, n.fbm2(x * 0.00082 + 21, z * 0.00082, 2) * 0.5 + 0.5) * 11;
        y += n.fbm2(x * 0.0075, z * 0.0075, 3) * 1.7;
        return y;
      };
    },
    shade(n) {
      const bone = C(0x9c9583), lich = C(0x5e6f6a), dark = C(0x35394a), frost = C(0xc8cede);
      return (x, z, h, up, o) => {
        const p = n.fbm2(x * 0.03, z * 0.03, 3) * 0.5 + 0.5;
        mix(o, bone, lich, smoothstep(0.30, 0.75, n.fbm2(x * 0.006 + 3, z * 0.006, 3) * 0.5 + 0.5));
        mix(o, o, frost, smoothstep(0.985, 1.0, up) * 0.35);
        mix(o, o, dark, smoothstep(0.88, 0.55, up));
        scale(o, 0.82 + p * 0.34);
        o.glow = smoothstep(0.62, 0.9, p) * 0.18;
      };
    },
  },

  // ------------------------------------------------------------------ 5 ---
  {
    key: 'verdant_relic',
    title: 'Verdant Relic',
    ambientAudio: 'alien_calm',
    exposure: 1.05,
    sun: { color: 0xfff0bc, intensity: 2.4, elev: 0.72, size: 0.024, halo: 1.8 },
    hemi: { sky: 0x9fd486, ground: 0x1a2413, intensity: 0.9 },
    fog: { color: 0x5f8a4e, density: 0.0048 },
    sky: {
      zenith: 0x2c5c48, horizon: 0xa8c47e, ground: 0x53703f,
      cloudHi: 0xf2f6d8, cloudLo: 0x6a8a5c, cloud: 0.55, cloudScale: 1.3, cloudSpeed: 0.009,
      stars: 0.0, aurora: 0.0, hazePow: 2.2,
    },
    bodies: [{ type: 'rock', ang: 0.020, elev: 0.62, azim: 0.7, color: 0xc7cfae, dark: 0x4a5040 }],
    rim: { amp: 190, start: 420, end: 1200, freq: 0.0011, oct: 5 },
    weather: { kind: 'spores', count: 1800, color: 0x9dffb8, size: 1.6, fall: 0.2, wind: [0.8, 0, 0.6], swirl: 2.8, box: 90, opacity: 0.5, additive: true },
    devils: 0,
    shafts: 9,
    landmark: 'monolith',
    scatter: ['canopy', 'bush', 'lumenpod', 'ruinblock'],
    glowColor: 0x39d68a,

    height(n) {
      return (x, z) => {
        let y = n.warped2(x * 0.0021, z * 0.0021, 1.9, 5) * 32;
        y -= smoothstep(0.42, 0.0, Math.abs(n.noise2(x * 0.0014 + 4, z * 0.0014 + 9))) * 8;
        y += n.fbm2(x * 0.02, z * 0.02, 3) * 1.0;
        return y;
      };
    },
    shade(n) {
      const moss = C(0x3f6127), loam = C(0x2a2617), stone = C(0x5a5c4a), deep = C(0x1d3318);
      return (x, z, h, up, o) => {
        const p = n.fbm2(x * 0.045, z * 0.045, 3) * 0.5 + 0.5;
        mix(o, moss, deep, smoothstep(0.35, 0.75, n.fbm2(x * 0.009 + 6, z * 0.009, 3) * 0.5 + 0.5));
        mix(o, o, loam, smoothstep(0.94, 0.70, up) * 0.8);
        mix(o, o, stone, smoothstep(0.66, 0.36, up));
        scale(o, 0.80 + p * 0.40);
        // bioluminescent mats pool in the damp hollows
        o.glow = smoothstep(0.74, 0.95, n.fbm2(x * 0.02 + 41, z * 0.02, 3) * 0.5 + 0.5)
          * smoothstep(0.90, 0.99, up) * 0.9;
      };
    },
  },

  // ------------------------------------------------------------------ 6 ---
  {
    key: 'tidal_shelf',
    title: 'Tidal Shelf',
    ambientAudio: 'wind',
    exposure: 1.08,
    padMin: 1.9,
    sun: { color: 0xffd8b8, intensity: 2.2, elev: 0.20, size: 0.026, halo: 2.4 },
    hemi: { sky: 0xbfd8e8, ground: 0x35443f, intensity: 0.85 },
    fog: { color: 0x9fb8c6, density: 0.00155 },
    sky: {
      zenith: 0x24507e, horizon: 0xcbd8dc, ground: 0x93a8b2,
      cloudHi: 0xffe6d0, cloudLo: 0x8296a4, cloud: 0.38, cloudScale: 1.1, cloudSpeed: 0.008,
      stars: 0.0, aurora: 0.0, hazePow: 2.6,
    },
    bodies: [
      { type: 'ringed', ang: 0.175, elev: 0.20, azim: 2.6, color: 0xd8c0a0, dark: 0x4a3c30, ringInner: 1.35, ringOuter: 2.35, ringTilt: 0.42 },
      { type: 'rock', ang: 0.014, elev: 0.55, azim: 4.9, color: 0xcfd8dd, dark: 0x424b52 },
    ],
    rim: { amp: 120, start: 620, end: 1800, freq: 0.0013, oct: 5 },
    weather: { kind: 'mist', count: 1400, color: 0xd8e6ee, size: 3.0, fall: 0.05, wind: [2.4, 0, 0.8], swirl: 1.4, box: 120, opacity: 0.20, additive: false },
    devils: 0,
    water: { level: 0, color: 0x1c4652, deep: 0x0a2430 },
    landmark: 'spires',
    scatter: ['seaspire', 'wetrock', 'coral', 'kelp'],
    glowColor: 0x1e6f7a,

    height(n) {
      return (x, z) => {
        let y = n.fbm2(x * 0.0024, z * 0.0024, 4) * 5.5 - 1.4;
        y += Math.pow(n.ridged2(x * 0.0020 + 8, z * 0.0020, 4), 4.0) * 30;
        y += n.fbm2(x * 0.028, z * 0.028, 2) * 0.26;
        return y;
      };
    },
    shade(n) {
      const sand = C(0x8b8474), algae = C(0x3f5b4c), rock = C(0x3b4045), wet = C(0x2a3138);
      return (x, z, h, up, o) => {
        const p = n.fbm2(x * 0.06, z * 0.06, 2) * 0.5 + 0.5;
        mix(o, sand, algae, smoothstep(0.3, 0.8, n.fbm2(x * 0.014 + 12, z * 0.014, 3) * 0.5 + 0.5));
        mix(o, o, wet, smoothstep(1.6, -0.4, h) * 0.85);        // tide line
        mix(o, o, rock, smoothstep(0.82, 0.45, up));
        scale(o, 0.84 + p * 0.32);
        o.glow = 0;
      };
    },
  },

  // ------------------------------------------------------------------ 7 ---
  {
    key: 'umbral_karst',
    title: 'Umbral Karst',
    ambientAudio: 'cave',
    exposure: 1.35,
    sun: { color: 0x9ab4e0, intensity: 0.6, elev: 0.09, size: 0.014, halo: 0.8 },
    hemi: { sky: 0x30456e, ground: 0x080a10, intensity: 0.55 },
    fog: { color: 0x101827, density: 0.0019 },
    sky: {
      zenith: 0x04060e, horizon: 0x141d2e, ground: 0x080b13,
      cloudHi: 0x2a3550, cloudLo: 0x080c16, cloud: 0.30, cloudScale: 1.6, cloudSpeed: 0.005,
      stars: 1.0, aurora: 0.0, hazePow: 1.6,
    },
    bodies: [
      { type: 'gas', ang: 0.230, elev: 0.34, azim: 1.5, color: 0xa88a68, dark: 0x2a2018, bandSeed: 3 },
      { type: 'rock', ang: 0.020, elev: 0.66, azim: 4.1, color: 0x9aa4b0, dark: 0x2c333c },
    ],
    rim: { amp: 300, start: 480, end: 1400, freq: 0.0012, oct: 5 },
    weather: { kind: 'motes', count: 1200, color: 0x7fd8c0, size: 1.3, fall: 0.06, wind: [0.5, 0, 0.3], swirl: 2.4, box: 100, opacity: 0.4, additive: true },
    devils: 0,
    landmark: 'towers',
    scatter: ['karsttower', 'boulder', 'lichenpod', 'bonearc'],
    glowColor: 0x2fd6a8,

    height(n) {
      return (x, z) => {
        let y = Math.pow(n.ridged2(x * 0.0024, z * 0.0024, 5), 2.6) * 92 - 20;
        y += n.fbm2(x * 0.00085 + 3, z * 0.00085, 3) * 24;
        y -= smoothstep(0.055, 0.0, Math.abs(n.noise2(x * 0.0017 - 5, z * 0.0017 + 2))) * 26;
        y += n.fbm2(x * 0.028, z * 0.028, 3) * 0.65;
        return y;
      };
    },
    shade(n) {
      const basalt = C(0x22252c), pale = C(0x545c66), dark = C(0x101218);
      return (x, z, h, up, o) => {
        const p = n.fbm2(x * 0.055, z * 0.055, 3) * 0.5 + 0.5;
        mix(o, basalt, pale, smoothstep(0.92, 0.999, up) * 0.75);
        mix(o, o, dark, smoothstep(0.75, 0.35, up));
        scale(o, 0.80 + p * 0.42);
        o.glow = smoothstep(0.72, 0.96, n.fbm2(x * 0.017 + 61, z * 0.017, 3) * 0.5 + 0.5)
          * smoothstep(0.88, 0.99, up) * 1.1;
      };
    },
  },
];

/**
 * Compose the final world description: an archetype plus per-address jitter
 * (sun azimuth, palette drift, density multipliers, celestial placement).
 */
export function pickBiome(seed, rng) {
  const idx = seed % ARCHETYPES.length;
  return { index: idx, def: ARCHETYPES[idx] };
}
