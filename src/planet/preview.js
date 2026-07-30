// Isolated preview for procedural worlds. Build + shoot:
//   node tools/build.mjs --dev --entry src/planet/preview.js --out dist/preview-planet.html
//   node tools/preview-shot.mjs --target dist/preview-planet.html --out shots/planet-b1 \
//        --actions biome1 --actionDelay 4000 --settle 2500
//
// Each `biomeN` action rebuilds the world on an address that hashes to that
// archetype and then walks the camera through four framings: eye height on the
// pad looking at the landmark, eye height looking at the artifact beacon, a
// high overview, and a low shot into the sun.

import * as THREE from 'three';
import { startPreview } from '../core/preview.js';
import { buildPlanet, BIOME_COUNT, addressForBiome } from './planet.js';

let current = null;
let scene = null;
let engine = null;
let preview = null;
let salt = 0;

function teardown() {
  if (!current) return;
  scene.remove(current.group);
  current.dispose();
  current = null;
}

function load(address) {
  teardown();
  const t0 = performance.now();
  current = buildPlanet(address);
  scene.add(current.group);
  scene.background = current.environment.background;
  scene.fog = current.environment.fog;
  engine.renderer.toneMappingExposure = current.environment.exposure;
  const info = `${current.displayName}  [${current.biomeTitle}]  built in ${(performance.now() - t0) | 0}ms`;
  console.log(info, '| artifact:', current.artifact.name);
  banner(info);
  return current;
}

let bannerEl = null;
function banner(text) {
  if (!bannerEl) {
    bannerEl = document.createElement('div');
    bannerEl.style.cssText = 'position:fixed;left:0;right:0;bottom:0;padding:6px 12px;' +
      'font:12px ui-monospace,Menlo,Consolas,monospace;color:#cfe3a0;background:rgba(6,10,8,.62);' +
      'letter-spacing:.06em;z-index:50;text-transform:uppercase;';
    document.body.appendChild(bannerEl);
  }
  bannerEl.textContent = text;
}

// --- camera framings --------------------------------------------------------

const timers = [];
function clearTimers() { for (const t of timers) clearTimeout(t); timers.length = 0; }

function eyeAt(x, z, lookYaw, dist = 7) {
  // orbit target placed so the camera ends up at eye height near the pad
  const y = current.heightAt(x, z) + 1.75;
  preview.setTarget(x, y, z);
  preview.setView(lookYaw, 0.02, dist);
}

function frameLandmark() {
  const p = current.ringAnchor.position;
  const yaw = current.spawn.yaw;
  // stand just behind the pad and look out along the spawn heading
  const bx = p.x - Math.sin(yaw) * 10, bz = p.z - Math.cos(yaw) * 10;
  eyeAt(bx, bz, yaw + Math.PI, 9);
}

function frameArtifact() {
  const a = current.artifact.position;
  const p = current.ringAnchor.position;
  const yaw = Math.atan2(a.x - p.x, a.z - p.z);
  const bx = a.x - Math.sin(yaw) * 26, bz = a.z - Math.cos(yaw) * 26;
  eyeAt(bx, bz, yaw + Math.PI, 22);
}

function frameOverview() {
  const p = current.ringAnchor.position;
  preview.setTarget(p.x, p.y + 20, p.z);
  preview.setView(current.spawn.yaw + Math.PI, 0.34, 210);
}

function frameSky() {
  const p = current.ringAnchor.position;
  preview.setTarget(p.x, p.y + 3, p.z);
  // look toward the sun, camera low
  const s = current.environment.lights[0].position;
  const yaw = Math.atan2(-s.x, -s.z);
  preview.setView(yaw, -0.16, 30);
}

function tour(i) {
  clearTimers();
  load(addressForBiome(i, salt));
  frameLandmark();
  timers.push(setTimeout(frameArtifact, 1500));
  timers.push(setTimeout(frameOverview, 2500));
  timers.push(setTimeout(frameSky, 3500));
}

startPreview({
  grid: false,
  lights: false,
  fog: false,
  autoSpin: 0,
  distance: 22,
  targetY: 2,
  setup(ctx) {
    scene = ctx.scene;
    engine = ctx.engine;
    // startPreview builds window.__preview after setup returns, so grab it lazily
    queueMicrotask(() => { preview = window.__preview; });

    const actions = {};
    for (let i = 0; i < BIOME_COUNT; i++) {
      actions['biome' + (i + 1)] = () => tour(i);
    }
    actions.next = () => tour((currentIndex() + 1) % BIOME_COUNT);
    actions.reseed = () => { salt++; tour(currentIndex()); };
    actions.eye = () => frameLandmark();
    actions.artifact = () => frameArtifact();
    actions.over = () => frameOverview();
    actions.sunward = () => frameSky();
    actions.collect = () => current && current.artifact.collect();

    function currentIndex() {
      if (!current) return 0;
      return Math.max(0, ['ferric_basin', 'glacial_shelf', 'obsidian_waste', 'prism_steppe',
        'verdant_relic', 'tidal_shelf', 'umbral_karst'].indexOf(current.biome));
    }

    // first world up
    queueMicrotask(() => { tour(0); });

    return {
      actions,
      update(dt, t) {
        if (current) current.update(dt, t, ctx.camera.position);
      },
    };
  },
});
