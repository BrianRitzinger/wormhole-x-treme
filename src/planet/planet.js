// Procedural off-world destinations.
//
// The dialled address IS the seed: `hashString(addressString)` picks the biome
// archetype and then drives every noise field, palette drift, sun angle, scatter
// placement, celestial arrangement and name on the far side of the horizon.
// Nothing here loads — terrain, sky, clutter, weather and the artifact are all
// generated at build time from that one integer.

import * as THREE from 'three';
import { bus } from '../core/bus.js';
import { Noise, makeRNG, hashString, clamp, lerp, smoothstep, TAU } from '../core/rng.js';
import { ARCHETYPES } from './biomes.js';
import { buildTerrain } from './terrain.js';
import { buildSky } from './sky.js';
import { buildScatter } from './scatter.js';
import { buildWeather } from './weather.js';
import { buildLandmark, buildWater, buildShafts, buildArtifact } from './features.js';
import { ringDeckHeight } from '../ring/ring.js';
import { worldName, artifactName } from './naming.js';

const PAD_FLAT = 15;    // fully level out to here
const PAD_BLEND = 44;   // …then ease back into the natural surface

const _camPos = new THREE.Vector3();

/**
 * @param {string} addressString
 * @returns {import('../../ARCHITECTURE.md').World}
 */
export function buildPlanet(addressString) {
  const seed = hashString(String(addressString));
  const rng = makeRNG(seed);
  const noise = new Noise(seed ^ 0x9e3779b9);

  const index = seed % ARCHETYPES.length;
  const def = ARCHETYPES[index];

  // ---------------------------------------------------------------- terrain
  const raw = def.height(noise);
  const rimAmp = def.rim.amp * rng.range(0.8, 1.25);
  const rimStart = def.rim.start * rng.range(0.9, 1.15);
  const rimEnd = def.rim.end * rng.range(0.9, 1.15);
  const rimFreq = def.rim.freq;
  const rimOct = def.rim.oct;

  // The playfield sits in a bowl: distant ranges rise from ~rimStart outward so
  // the skyline is always closed and the player never sees a mesh boundary.
  function withRim(x, z) {
    let y = raw(x, z);
    const r = Math.sqrt(x * x + z * z) * (0.80 + 0.45 * (noise.fbm2(x * 0.00055, z * 0.00055, 2) * 0.5 + 0.5));
    const t = smoothstep(rimStart, rimEnd, r);
    if (t > 0) {
      const ridge = noise.ridged2(x * rimFreq + 91, z * rimFreq - 17, rimOct);
      y += t * rimAmp * Math.pow(ridge, 1.9);
      y += t * rimAmp * 0.18 * noise.fbm2(x * rimFreq * 2.4, z * rimFreq * 2.4, 3);
    }
    return y;
  }

  let padY = withRim(0, 0);
  if (def.padMin != null) padY = Math.max(padY, def.padMin);
  padY = Math.round(padY * 100) / 100;

  /** The exact function that generated every terrain vertex. Allocation-free. */
  function heightAt(x, z) {
    const d = Math.sqrt(x * x + z * z);
    if (d <= PAD_FLAT) return padY + deckAt(x, z);
    const t = smoothstep(PAD_FLAT, PAD_BLEND, d);
    if (t >= 1) return withRim(x, z);
    return padY + (withRim(x, z) - padY) * t;
  }

  // ---------------------------------------------------------------- sky/light
  const sky = buildSky(def, rng, seed);
  const sunDir = sky.sunDir;

  const sun = new THREE.DirectionalLight(def.sun.color, def.sun.intensity);
  sun.position.copy(sunDir).multiplyScalar(180);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.camera.near = 20;
  sun.shadow.camera.far = 480;
  sun.shadow.bias = -0.0009;
  sun.shadow.normalBias = 0.55;
  const sd = 110;
  sun.shadow.camera.left = -sd; sun.shadow.camera.right = sd;
  sun.shadow.camera.top = sd; sun.shadow.camera.bottom = -sd;

  const hemi = new THREE.HemisphereLight(def.hemi.sky, def.hemi.ground, def.hemi.intensity);

  // ---------------------------------------------------------------- placement
  // Everything of interest sits in the half of the world the player faces when
  // they step out of the ring.
  const facing = rng() * TAU;
  const fx = Math.sin(facing), fz = Math.cos(facing);

  // The ring stands at the origin turned to `facing`, and presents its deck one
  // sill-height above whatever it lands on. Folding that into heightAt() shapes
  // the pad into a mound level with the aperture's floor with a walk-up out the
  // front, so an off-world ring is the same clear circle the facility's is.
  // Terrain is generated from heightAt, so the ground picks this up for free —
  // which is why the mesh is built only now that `facing` is known.
  const cf = Math.cos(-facing), sf = Math.sin(-facing);
  const deckAt = (x, z) => ringDeckHeight(x * cf + z * sf, -x * sf + z * cf);

  const shade = def.shade(noise);
  const terrain = buildTerrain({
    heightAt, shade, glowColor: def.glowColor, seed,
    roughness: def.key === 'tidal_shelf' ? 0.62 : 0.94,
  });

  const lmDist = rng.range(74, 108);
  const lmAngle = facing + rng.range(-0.34, 0.34);
  const lmX = Math.sin(lmAngle) * lmDist, lmZ = Math.cos(lmAngle) * lmDist;
  const landmark = buildLandmark(def.landmark, {
    rng, noise, heightAt, sunDir,
    position: new THREE.Vector3(lmX, heightAt(lmX, lmZ) - 1.2, lmZ),
  });

  const wname = worldName(seed);
  const aname = artifactName(seed, wname.proper);

  const artDist = rng.range(44, 86);
  const artAngle = facing + rng.range(-1.05, 1.05) + (rng.bool() ? 0.9 : -0.9);
  let ax = Math.sin(artAngle) * artDist, az = Math.cos(artAngle) * artDist;
  // keep it out of the landmark's footprint and, on ocean worlds, out of the sea
  for (let i = 0; i < 24; i++) {
    const dl = Math.hypot(ax - lmX, az - lmZ);
    const ok = dl > 34 && (!def.water || heightAt(ax, az) > def.water.level + 0.6);
    if (ok) break;
    const a = facing + rng.range(-1.6, 1.6);
    const d = rng.range(44, 88);
    ax = Math.sin(a) * d; az = Math.cos(a) * d;
  }
  const artifact = buildArtifact({
    rng, noise, heightAt,
    position: new THREE.Vector3(ax, heightAt(ax, az) - 0.35, az),
    name: aname.name, description: aname.description,
    accent: def.glowColor && def.glowColor !== 0x000000 ? def.glowColor : 0xb8f4ff,
  });

  // ---------------------------------------------------------------- clutter
  const scatter = buildScatter({
    types: def.scatter, heightAt, noise, rng,
    density: 1, keepOut: 22, range: 470,
    waterLevel: def.water ? def.water.level - 0.4 : null,
  });

  const weather = buildWeather(def, rng);

  const water = def.water ? buildWater({
    level: def.water.level, color: def.water.color, deep: def.water.deep,
    sky: def.sky, sunColor: def.sun.color, sunDir,
  }) : null;

  const shafts = def.shafts ? buildShafts({
    count: def.shafts, rng, heightAt, sunDir,
    color: def.sun.color, radius: 120,
  }) : null;

  // ---------------------------------------------------------------- assemble
  const group = new THREE.Object3D();
  group.name = `planet:${addressString}`;
  group.add(terrain.group);
  group.add(sky.group);
  group.add(scatter.group);
  group.add(landmark.group);
  group.add(artifact.object3D);
  group.add(weather.group);
  if (water) group.add(water.mesh);
  if (shafts) group.add(shafts.group);
  group.add(sun, sun.target, hemi);

  // ---------------------------------------------------------------- collision
  const colliders = landmark.colliders.concat(scatter.colliders);
  colliders.push({
    min: new THREE.Vector3(ax - 1.9, heightAt(ax, az) - 2, az - 1.9),
    max: new THREE.Vector3(ax + 1.9, heightAt(ax, az) + 1.6, az + 1.9),
  });

  bus.emit('interact:register', {
    id: 'artifact',
    position: artifact.position.clone(),
    radius: 3,
    label: 'Recover sample',
  });

  const fog = new THREE.FogExp2(def.fog.color, def.fog.density);
  const background = new THREE.Color(def.sky.horizon);

  // 5.5 m out along the facing is still on the ring's approach, so take the
  // deck into account rather than assuming the bare pad height.
  const spawnPos = new THREE.Vector3(fx * 5.5, 0, fz * 5.5);
  spawnPos.y = heightAt(spawnPos.x, spawnPos.z);

  const world = {
    id: String(addressString),
    displayName: wname.full,
    biome: def.key,
    biomeTitle: def.title,
    group,
    colliders,
    heightAt,
    spawn: { position: spawnPos, yaw: facing },
    ringAnchor: { position: new THREE.Vector3(0, padY, 0), yaw: facing },
    artifact,
    environment: {
      background,
      fog,
      lights: [sun, hemi],
      exposure: def.exposure,
      ambientAudio: def.ambientAudio,
    },

    update(dt, elapsed, playerPos) {
      const p = playerPos || _camPos.set(0, padY + 1.7, 0);
      sky.update(elapsed, p);
      weather.update(elapsed, p);
      artifact.update(dt, elapsed);
      if (water) water.update(elapsed);

      // keep the shadow frustum wrapped around the player
      sun.position.set(p.x + sunDir.x * 180, p.y + sunDir.y * 180, p.z + sunDir.z * 180);
      sun.target.position.set(p.x, p.y, p.z);

      for (let i = 0; i < weather.devils.length; i++) {
        const d = weather.devils[i];
        d.a += d.orbit * dt;
        const x = Math.cos(d.a) * d.r + Math.sin(elapsed * 0.21 + d.phase) * 12;
        const z = Math.sin(d.a) * d.r + Math.cos(elapsed * 0.17 + d.phase) * 12;
        d.mesh.position.set(x, heightAt(x, z) + 11, z);
        d.mesh.rotation.y += d.spin * dt;
        d.mesh.rotation.z = Math.sin(elapsed * 0.5 + d.phase) * 0.07;
      }
    },

    dispose() {
      bus.emit('interact:clear', { id: 'artifact' });
      terrain.dispose();
      sky.dispose();
      scatter.dispose();
      weather.dispose();
      landmark.dispose();
      artifact.dispose();
      if (water) water.dispose();
      if (shafts) shafts.dispose();
      group.clear();
    },
  };

  return world;
}

/** Number of distinct archetypes — used by the preview to flip through them. */
export const BIOME_COUNT = ARCHETYPES.length;

/** Find an address string that lands on archetype `i`. Used by tooling/preview. */
export function addressForBiome(i, salt = 0) {
  for (let k = 0; k < 20000; k++) {
    const s = `PREVIEW-${i}-${salt}-${k}`;
    if (hashString(s) % ARCHETYPES.length === i % ARCHETYPES.length) return s;
  }
  return `PREVIEW-${i}`;
}
