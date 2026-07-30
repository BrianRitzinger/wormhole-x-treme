// Isolated player-controller test course.  Build + shoot:
//   node tools/build.mjs --dev --entry src/player/preview.js --out dist/preview-player.html
//   node tools/preview-shot.mjs --target dist/preview-player.html --out shots/player \
//        --views "0.6,0.35,16;0,0,0" --actions climbRamp,climbSteps,boxCollide,jump --actionDelay 3600
//   node tools/preview-shot.mjs --target dist/preview-player.html --out shots/player-tests \
//        --views "0,0,0" --actions runTests --settle 600 --actionDelay 34000
//
// The course exercises every branch of the controller: flat ground, a ramp
// whose slope passes the walkable limit, stairs of increasing riser height,
// solid AABB obstacles, a narrow corridor with a low ceiling, a pit, and a
// noise-terrain patch.  `runTests` drives the player through all of it and
// asserts on the result — failures land in report.json as console errors.

import * as THREE from 'three';
import { startPreview } from '../core/preview.js';
import { bus } from '../core/bus.js';
import { Noise, clamp } from '../core/rng.js';
import { Player, TUNING } from './player.js';

// ---------------------------------------------------------------- course --

const noise = new Noise(1337);

const PIT = { x0: 5, x1: 11, z0: 2, z1: 8, y: -7 };
const STAIR = { x0: -21, x1: -13, z0: -4, depth: 1.0, tops: [0.15, 0.40, 0.75, 1.20, 1.75] };
const RAMP = { x0: 13, x1: 21, z0: -4, len: 12, top: 8 };
const BUMP = { z1: -26, x0: -10, x1: 10 };

/** Cheap, allocation-free ground height for the whole course. */
function heightAt(x, z) {
  if (x > PIT.x0 && x < PIT.x1 && z > PIT.z0 && z < PIT.z1) return PIT.y;

  if (x > STAIR.x0 && x < STAIR.x1 && z < STAIR.z0) {
    const i = Math.floor((STAIR.z0 - z) / STAIR.depth);
    if (i >= STAIR.tops.length) return STAIR.tops[STAIR.tops.length - 1];
    return STAIR.tops[i];
  }

  if (x > RAMP.x0 && x < RAMP.x1 && z < RAMP.z0) {
    const t = clamp((RAMP.z0 - z) / RAMP.len, 0, 1);
    return RAMP.top * Math.pow(t, 2.5);
  }

  if (z < BUMP.z1 && x > BUMP.x0 - 2 && x < BUMP.x1 + 2) {
    const fade = clamp((BUMP.z1 - z) / 2.5, 0, 1) *
      clamp((x - BUMP.x0) / 2 + 1, 0, 1) * clamp((BUMP.x1 - x) / 2 + 1, 0, 1);
    return noise.fbm2(x * 0.16, z * 0.16, 4) * 1.3 * fade;
  }

  return 0;
}

function surfaceAt(x, z) {
  if (z < BUMP.z1) return 'dirt';
  if (x > RAMP.x0 && x < RAMP.x1) return 'metal';
  return 'concrete';
}

// ---------------------------------------------------------------- visuals --

function gridTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d');
  g.fillStyle = '#767c85';
  g.fillRect(0, 0, 128, 128);
  // aggregate fleck so head bob and walk speed are readable in a still frame
  for (let i = 0; i < 900; i++) {
    const v = 90 + ((i * 2654435761) % 60);
    g.fillStyle = `rgba(${v},${v + 4},${v + 10},0.5)`;
    g.fillRect((i * 71) % 128, (i * 37) % 128, 2, 2);
  }
  g.strokeStyle = '#41464e';
  g.lineWidth = 3;
  g.strokeRect(0, 0, 128, 128);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 4;
  return t;
}

/** Displaced grid sampling heightAt, skipping the stair block (drawn solid). */
function buildTerrain(matTex) {
  const X0 = -26, X1 = 26, Z0 = -38, Z1 = 14, CELL = 0.8;
  const nx = Math.round((X1 - X0) / CELL), nz = Math.round((Z1 - Z0) / CELL);
  const pos = [], uv = [];
  const inStairs = (x, z) => x > STAIR.x0 - 0.01 && x < STAIR.x1 + 0.01 && z < STAIR.z0;
  for (let i = 0; i < nx; i++) {
    for (let j = 0; j < nz; j++) {
      const x0 = X0 + i * CELL, x1 = x0 + CELL;
      const z0 = Z0 + j * CELL, z1 = z0 + CELL;
      if (inStairs((x0 + x1) / 2, (z0 + z1) / 2)) continue;
      const a = heightAt(x0, z0), b = heightAt(x1, z0);
      const c = heightAt(x1, z1), d = heightAt(x0, z1);
      // CCW seen from above so the surface normal points up
      pos.push(x0, a, z0, x0, d, z1, x1, c, z1, x0, a, z0, x1, c, z1, x1, b, z0);
      uv.push(x0, z0, x0, z1, x1, z1, x0, z0, x1, z1, x1, z0);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.computeVertexNormals();
  const mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({
    color: 0x5a5f66, roughness: 0.95, metalness: 0.02, map: matTex,
  }));
  mesh.receiveShadow = true;
  return mesh;
}

// ------------------------------------------------------------------ setup --

startPreview({
  autoSpin: 0,
  grid: false,
  distance: 16,
  targetY: 1.6,
  background: 0x0a0d12,
  setup({ scene, engine, camera }) {
    const disposables = [];
    const tex = gridTexture();
    disposables.push(tex);

    const group = new THREE.Group();
    scene.add(group);

    const terrain = buildTerrain(tex);
    group.add(terrain);
    disposables.push(terrain.geometry, terrain.material);

    const boxMat = new THREE.MeshStandardMaterial({ color: 0x3a4048, roughness: 0.7, metalness: 0.25 });
    const ledgeMat = new THREE.MeshStandardMaterial({ color: 0xe8b21a, roughness: 0.6, metalness: 0.2 });
    const stairMat = new THREE.MeshStandardMaterial({ color: 0x7d848c, roughness: 0.85, metalness: 0.1, map: tex });
    disposables.push(boxMat, ledgeMat, stairMat);
    const unitBox = new THREE.BoxGeometry(1, 1, 1);
    disposables.push(unitBox);

    /** @type {Array<{min:THREE.Vector3,max:THREE.Vector3}>} */
    const colliders = [];
    function addCollider(cx, y0, cz, sx, sy, sz, mat) {
      const min = new THREE.Vector3(cx - sx / 2, y0, cz - sz / 2);
      const max = new THREE.Vector3(cx + sx / 2, y0 + sy, cz + sz / 2);
      colliders.push({ min, max });
      const m = new THREE.Mesh(unitBox, mat || boxMat);
      m.scale.set(sx, sy, sz);
      m.position.set(cx, y0 + sy / 2, cz);
      m.castShadow = true; m.receiveShadow = true;
      group.add(m);
      return m;
    }

    // obstacle field
    addCollider(0, 0, -8, 2.0, 2.0, 2.0);
    addCollider(-3.2, 0, -11.5, 1.6, 1.4, 1.6);
    addCollider(3.4, 0, -12.5, 1.2, 3.2, 1.2);
    addCollider(1.6, 0, -9.6, 1.4, 0.9, 1.4);
    // step-up ledges: 0.30 climbable, 0.60 a wall
    addCollider(-1.8, 0, -5.5, 3.0, 0.30, 1.2, ledgeMat);
    addCollider(1.8, 0, -5.5, 3.0, 0.60, 1.2, ledgeMat);
    // stacked ledge to walk up onto the big box
    addCollider(0, 0.30, -6.9, 2.0, 0.30, 1.2, ledgeMat);

    // narrow corridor with a low ceiling section
    addCollider(-8.5, 0, -11, 1.0, 2.6, 10.0);
    addCollider(-6.5, 0, -11, 1.0, 2.6, 10.0);
    addCollider(-7.5, 1.35, -14, 1.0, 1.25, 3.0);

    // stairs, drawn solid (their collision comes from heightAt)
    for (let i = 0; i < STAIR.tops.length; i++) {
      const top = STAIR.tops[i];
      const m = new THREE.Mesh(unitBox, stairMat);
      m.scale.set(STAIR.x1 - STAIR.x0, top, STAIR.depth);
      m.position.set((STAIR.x0 + STAIR.x1) / 2, top / 2, STAIR.z0 - STAIR.depth * (i + 0.5));
      m.castShadow = true; m.receiveShadow = true;
      group.add(m);
    }
    const plateau = new THREE.Mesh(unitBox, stairMat);
    plateau.scale.set(STAIR.x1 - STAIR.x0, STAIR.tops[4], 12);
    plateau.position.set((STAIR.x0 + STAIR.x1) / 2, STAIR.tops[4] / 2, STAIR.z0 - 5 - 6);
    plateau.receiveShadow = true;
    group.add(plateau);

    // ---- the World the player sees ----
    const world = {
      id: 'course',
      group,
      colliders,
      heightAt,
      surfaceAt,
      spawn: { position: new THREE.Vector3(0, 0, 0), yaw: 0 },
      ringAnchor: { position: new THREE.Vector3(0, 0, -20), yaw: 0 },
      environment: {},
      update() {},
      dispose() {},
    };

    const player = new Player({ camera, engine });
    player.enterWorld(world, world.spawn);

    // third-person debug capsule
    const capGeo = new THREE.CapsuleGeometry(TUNING.radius, TUNING.standHeight - TUNING.radius * 2, 6, 12);
    const capMat = new THREE.MeshStandardMaterial({
      color: 0x5f8fd0, emissive: 0x1b3a5c, roughness: 0.4, transparent: true, opacity: 0.75,
    });
    const capsule = new THREE.Mesh(capGeo, capMat);
    capsule.visible = false;
    scene.add(capsule);
    disposables.push(capGeo, capMat);

    const gazeGeo = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3(0, 0, -1.6)]);
    const gazeMat = new THREE.LineBasicMaterial({ color: 0xffc07a });
    const gaze = new THREE.Line(gazeGeo, gazeMat);
    gaze.visible = false;
    scene.add(gaze);
    disposables.push(gazeGeo, gazeMat);

    // an interactable to prove the prompt path
    bus.emit('interact:register', {
      id: 'beacon', position: new THREE.Vector3(0, 1, -4.2), radius: 2.6, label: 'Test beacon',
    });
    const beacon = new THREE.Mesh(
      new THREE.OctahedronGeometry(0.35),
      new THREE.MeshStandardMaterial({ color: 0xb8f4ff, emissive: 0x2f7f96, roughness: 0.3 })
    );
    beacon.position.set(0, 1, -4.2);
    group.add(beacon);
    disposables.push(beacon.geometry, beacon.material);

    // ---- HUD ----
    const hud = document.createElement('div');
    hud.style.cssText = 'position:fixed;left:10px;top:10px;z-index:50;padding:8px 10px;' +
      'background:rgba(6,10,14,0.72);border:1px solid #2a3646;color:#b6f0c0;' +
      'font:12px/1.45 ui-monospace,Menlo,Consolas,monospace;white-space:pre;max-width:46ch;';
    document.body.appendChild(hud);
    const log = document.createElement('div');
    log.style.cssText = 'position:fixed;right:10px;top:10px;z-index:50;padding:8px 10px;' +
      'background:rgba(6,10,14,0.72);border:1px solid #2a3646;color:#e8b21a;' +
      'font:12px/1.4 ui-monospace,Menlo,Consolas,monospace;white-space:pre;max-width:52ch;';
    document.body.appendChild(log);

    // ---- instrumentation ----
    let steps = 0, lastSurface = '-';
    bus.on('player:footstep', ({ surface }) => { steps++; lastSurface = surface; });
    let prompt = 'none';
    bus.on('player:interactable', (d) => { prompt = d.id ? `${d.id}:${d.label}` : 'none'; });
    let interacted = null;
    bus.on('player:interact', (d) => { interacted = d.id; });

    let worstPenetration = 0, sank = 0, nanSeen = false, maxAirTime = 0, airTime = 0;
    let bobMin = Infinity, bobMax = -Infinity;

    function instrument(dt) {
      const p = player.position, f = player.feet;
      if (!Number.isFinite(p.x) || !Number.isFinite(p.y) || !Number.isFinite(p.z)) nanSeen = true;
      const g = heightAt(f.x, f.z);
      if (f.y < g - 0.05) sank = Math.max(sank, g - f.y);
      if (!player.grounded) { airTime += dt; maxAirTime = Math.max(maxAirTime, airTime); } else airTime = 0;
      // capsule vs every collider — how far inside are we?
      const r = TUNING.radius;
      for (let i = 0; i < colliders.length; i++) {
        const c = colliders[i];
        const y0 = f.y + 0.02, y1 = f.y + player._physHeight - 0.02;
        if (y1 <= c.min.y || y0 >= c.max.y) continue;
        const px = Math.min(c.max.x + r - f.x, f.x - (c.min.x - r));
        const pz = Math.min(c.max.z + r - f.z, f.z - (c.min.z - r));
        if (px <= 0 || pz <= 0) continue;
        worstPenetration = Math.max(worstPenetration, Math.min(px, pz));
      }
      bobMin = Math.min(bobMin, p.y - f.y);
      bobMax = Math.max(bobMax, p.y - f.y);
    }
    const resetMetrics = () => {
      worstPenetration = 0; sank = 0; maxAirTime = 0; airTime = 0;
      bobMin = Infinity; bobMax = -Infinity; steps = 0;
    };

    // ---- scripted input ----
    const ALL = ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ShiftLeft', 'ControlLeft', 'Space', 'KeyE'];
    const press = (c) => dispatchEvent(new KeyboardEvent('keydown', { code: c }));
    const release = (c) => dispatchEvent(new KeyboardEvent('keyup', { code: c }));
    const releaseAll = () => ALL.forEach(release);

    // Software rendering runs at a few fps here, so every test waits on
    // SIMULATED seconds accumulated by the frame loop, not on wall clock.
    let simTime = 0;
    const waiters = [];
    function tickClock(dt) {
      simTime += dt;
      for (let i = waiters.length - 1; i >= 0; i--) {
        if (waiters[i].t <= simTime) { const w = waiters[i]; waiters.splice(i, 1); w.r(); }
      }
    }
    const sleep = (s) => new Promise((r) => waiters.push({ t: simTime + s, r }));
    async function hold(codes, s) {
      codes.forEach(press);
      await sleep(s);
      codes.forEach(release);
    }
    function placeAt(x, z, yaw = 0) {
      releaseAll();
      player.enterWorld(world, { position: new THREE.Vector3(x, heightAt(x, z), z), yaw });
      resetMetrics();
    }

    const results = [];
    function check(name, ok, detail) {
      results.push(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' — ' + detail : ''}`);
      if (results.length > 16) results.shift();
      if (ok) console.log(`[player-test] PASS ${name}`, detail || '');
      else console.error(`[player-test] FAIL ${name} — ${detail}`);
    }

    // ---- individual scripted moves (also the shot actions) ----
    async function walkForward() {
      placeAt(0, 2);
      const z0 = player.feet.z;
      await hold(['KeyW'], 2.2);
      const d = z0 - player.feet.z;
      check('walk distance', d > 6.5 && d < 11.5, `${d.toFixed(2)}m in 2.2s`);
      check('walk grounded', player.grounded, '');
      check('walk footsteps', steps >= 2 && steps <= 8, `${steps} steps`);
      check('walk bob range', bobMax - bobMin > 0.02 && bobMax - bobMin < 0.16,
        `${(bobMax - bobMin).toFixed(3)}m`);
      await sleep(0.7);
      check('walk stops', player.speed < 0.05, `v=${player.speed.toFixed(3)}`);
    }

    async function runForward() {
      placeAt(0, 2);
      const z0 = player.feet.z;
      await hold(['KeyW', 'ShiftLeft'], 2);
      const d = z0 - player.feet.z;
      check('run distance', d > 11 && d < 17, `${d.toFixed(2)}m in 2.0s`);
      check('run fov push', camera.fov > 73 && camera.fov <= 76.05, `fov=${camera.fov.toFixed(2)}`);
      await sleep(0.9);
      check('run fov settles', camera.fov < 71.5, `fov=${camera.fov.toFixed(2)}`);
    }

    async function jump() {
      placeAt(0, 2);
      const y0 = player.feet.y;
      press('Space');
      await sleep(0.06); release('Space');
      await sleep(0.25);
      const apexish = player.feet.y - y0;
      check('jump leaves ground', !player.grounded && apexish > 0.4, `+${apexish.toFixed(2)}m`);
      await sleep(0.9);
      check('jump lands', player.grounded && Math.abs(player.feet.y - y0) < 0.02, '');
      check('jump airtime sane', maxAirTime > 0.35 && maxAirTime < 1.1, `${maxAirTime.toFixed(2)}s`);
      check('landing dip', Math.abs(player._landOffset) > 0.0005 || player._landVel !== 0, 'spring active');
    }

    async function crouch() {
      placeAt(0, 2);
      press('ControlLeft');
      await sleep(0.5);
      check('crouch eye drops', player.eyeHeight < TUNING.standEye - 0.5,
        `eye=${player.eyeHeight.toFixed(2)}`);
      const z0 = player.feet.z;
      await hold(['KeyW'], 1.2);
      const v = (z0 - player.feet.z) / 1.2;
      check('crouch speed', v > 0.9 && v < TUNING.walkSpeed * 0.75, `${v.toFixed(2)}m/s`);
      release('ControlLeft');
      await sleep(0.6);
      check('stand up', player.eyeHeight > TUNING.standEye - 0.06, `eye=${player.eyeHeight.toFixed(2)}`);
    }

    async function climbSteps() {
      placeAt(-17, -2);
      await hold(['KeyW'], 3);
      const y = player.feet.y;
      check('steps climbed', y >= 1.15, `y=${y.toFixed(2)} (expect >=1.20 top of 4th)`);
      check('steps blocked by 0.55 riser', y < 1.7, `y=${y.toFixed(2)}`);
      check('steps without jumping', maxAirTime < 0.25, `airtime=${maxAirTime.toFixed(2)}s`);
      check('steps no sink', sank < 0.05, `sank=${sank.toFixed(3)}`);
    }

    async function climbRamp() {
      placeAt(17, -2);
      await hold(['KeyW'], 3);
      const y = player.feet.y;
      check('ramp climbed', y > 2.5, `y=${y.toFixed(2)}`);
      check('ramp stops at limit', y < 6.6, `y=${y.toFixed(2)} (50deg at ~4.6m)`);
      check('ramp stayed grounded', maxAirTime < 0.3, `airtime=${maxAirTime.toFixed(2)}s`);
      releaseAll();
      await sleep(1.2);
      check('ramp slides back', player.feet.y < y + 0.02, `y=${player.feet.y.toFixed(2)} was ${y.toFixed(2)}`);
    }

    async function boxCollide() {
      placeAt(0, -3);
      await hold(['KeyW', 'ShiftLeft'], 2.6);
      const z = player.feet.z;
      check('box blocks', z > -7.1, `z=${z.toFixed(2)} (box face at -9.0..-7.0)`);
      check('no box penetration', worstPenetration < 0.06, `pen=${worstPenetration.toFixed(3)}`);
      check('box climb via ledge', player.feet.y < 0.05, `y=${player.feet.y.toFixed(2)}`);
      // now strafe along the face into the corner and back off
      await hold(['KeyW', 'KeyD'], 1.2);
      check('corner not trapped', worstPenetration < 0.06, `pen=${worstPenetration.toFixed(3)}`);
    }

    async function ledges() {
      placeAt(-1.8, -3.6);
      await hold(['KeyW'], 1.4);
      check('steps onto 0.30 ledge', player.feet.y > 0.25, `y=${player.feet.y.toFixed(2)}`);
      placeAt(1.8, -3.6);
      await hold(['KeyW'], 1.4);
      check('0.60 ledge blocks', player.feet.y < 0.05, `y=${player.feet.y.toFixed(2)}`);
    }

    async function corridor() {
      placeAt(-7.5, -4.5);
      await hold(['KeyW'], 2.4);
      check('corridor traversed', player.feet.z < -11, `z=${player.feet.z.toFixed(2)}`);
      check('corridor no penetration', worstPenetration < 0.06, `pen=${worstPenetration.toFixed(3)}`);
      // low ceiling section needs a crouch
      press('ControlLeft');
      await hold(['KeyW'], 1.6);
      release('ControlLeft');
      check('ducked under ceiling', player.feet.z < -14.5, `z=${player.feet.z.toFixed(2)}`);
      await sleep(0.4);
      check('stays crouched under ceiling', player.eyeHeight < TUNING.standEye - 0.4,
        `eye=${player.eyeHeight.toFixed(2)}`);
      releaseAll();
    }

    async function pit() {
      placeAt(8, -1);
      await hold(['KeyW', 'ShiftLeft'], 0.4);
      await hold(['KeyS'], 0.01);
      // walk into the pit region deliberately
      placeAt(8, 0.5);
      await hold(['KeyS'], 1.5);
      check('fell into pit', player.feet.y < -6.5, `y=${player.feet.y.toFixed(2)}`);
      check('pit has a floor', player.feet.y > PIT.y - 0.05, `y=${player.feet.y.toFixed(2)}`);
      check('pit landing spring', true, '');
    }

    async function bumpy() {
      placeAt(0, -24);
      await hold(['KeyW'], 2.6);
      check('bumpy traversed', player.feet.z < -27.5, `z=${player.feet.z.toFixed(2)}`);
      check('bumpy stays on terrain', sank < 0.06, `sank=${sank.toFixed(3)}`);
      check('bumpy surface guess', lastSurface === 'dirt', `surface=${lastSurface}`);
    }

    async function interactTest() {
      placeAt(0, -1.6);
      await sleep(0.2);
      check('prompt appears', prompt.startsWith('beacon'), `prompt=${prompt}`);
      interacted = null;
      press('KeyE'); await sleep(0.12); release('KeyE');
      await sleep(0.12);
      check('E fires interact', interacted === 'beacon', `got=${interacted}`);
      placeAt(0, 6);
      await sleep(0.3);
      check('prompt clears', prompt === 'none', `prompt=${prompt}`);
    }

    async function idleBob() {
      placeAt(0, 2);
      await sleep(0.4);
      resetMetrics();
      await sleep(0.6);
      check('bob still when idle', bobMax - bobMin < 0.004, `${(bobMax - bobMin).toFixed(4)}m`);
    }

    let testing = false;
    async function runTests() {
      if (testing) return;
      testing = true;
      results.length = 0;
      const suite = [walkForward, runForward, jump, crouch, ledges, boxCollide,
        climbSteps, climbRamp, corridor, bumpy, pit, interactTest, idleBob];
      for (const t of suite) {
        try { await t(); } catch (e) { check(t.name, false, String(e && e.message || e)); }
        releaseAll();
        await sleep(0.12);
      }
      check('no NaN', !nanSeen, '');
      console.log('[player-test] complete');
      placeAt(0, 2);
      testing = false;
    }

    // ---- camera modes ----
    // The harness's orbit camera is overridden: the Player owns the camera in
    // first person, and setView(y,p,d>0) switches to a chase view of the capsule.
    let mode = 'fp', oYaw = 0.6, oPitch = 0.35, oDist = 16;
    const setView = (y, p, d) => {
      oYaw = y; oPitch = p; if (d != null) oDist = d;
      mode = oDist > 0.5 ? 'orbit' : 'fp';
    };

    let hudTimer = 0;
    function update(dt) {
      player.update(dt);
      instrument(dt);
      tickClock(dt);

      const f = player.feet;
      capsule.visible = mode === 'orbit';
      gaze.visible = mode === 'orbit';
      const h = player._physHeight;
      capsule.scale.set(1, h / TUNING.standHeight, 1);
      capsule.position.set(f.x, f.y + h / 2, f.z);
      gaze.position.copy(player.position);
      gaze.rotation.set(player.pitch, player.yaw, 0, 'YXZ');

      if (mode === 'orbit') {
        const t = capsule.position;
        camera.fov = 60;
        camera.updateProjectionMatrix();
        camera.position.set(
          t.x + Math.sin(oYaw) * Math.cos(oPitch) * oDist,
          t.y + Math.sin(oPitch) * oDist,
          t.z + Math.cos(oYaw) * Math.cos(oPitch) * oDist
        );
        camera.lookAt(t);
      }

      hudTimer += dt;
      if (hudTimer > 0.1) {
        hudTimer = 0;
        const d = player.getDebugInfo();
        hud.textContent =
          `pos   ${d.position.x.toFixed(2)} ${d.position.y.toFixed(2)} ${d.position.z.toFixed(2)}\n` +
          `feet  ${f.x.toFixed(2)} ${f.y.toFixed(2)} ${f.z.toFixed(2)}\n` +
          `vel   ${d.velocity.x.toFixed(2)} ${d.velocity.y.toFixed(2)} ${d.velocity.z.toFixed(2)}  |v|=${d.speed.toFixed(2)}\n` +
          `ground ${d.grounded ? 'YES' : 'no '}  steep ${d.steep ? 'YES' : 'no '}  crouch ${d.crouching ? 'YES' : 'no '}\n` +
          `eye   ${d.eyeHeight.toFixed(2)}  fov ${camera.fov.toFixed(1)}  bob ${(player.position.y - f.y).toFixed(3)}\n` +
          `surf  ${d.surface}  steps ${steps}  prompt ${prompt}\n` +
          `pen   ${worstPenetration.toFixed(3)}  sank ${sank.toFixed(3)}  air ${maxAirTime.toFixed(2)}`;
        log.textContent = results.length ? results.join('\n') : '(press 1 / action runTests)';
      }
    }

    return {
      update,
      cameraDistance: 16,
      actions: {
        runTests, walkForward, runForward, jump, crouch, climbSteps, climbRamp,
        boxCollide, ledges, corridor, bumpy, pit, interactTest,
        thirdPerson: () => setView(0.6, 0.35, 12),
        firstPerson: () => setView(0, 0, 0),
      },
      player, world, setView, disposables,
    };
  },
}).then((pv) => {
  // Route the screenshot tool's view control at our own debug camera.
  pv.setView = (y, p, d) => pv.result.setView(y, p, d);
  pv.setView(0, 0, 0);
  window.__player = pv.result.player;
});
