// Standalone preview harness for developing a single subsystem in isolation.
// Each subsystem ships a `preview.js` that calls startPreview(); the build tool
// can bundle that entry on its own, so subsystems can be verified without
// depending on any other subsystem's state of completion.

import * as THREE from 'three';
import { Engine } from './engine.js';

/**
 * @param {object} opts
 * @param {(ctx) => (Promise<object>|object)} opts.setup — receives
 *   { engine, scene, camera, THREE } and returns optional
 *   { update(dt, t), cameraTarget, cameraDistance, actions: {name: fn} }
 */
export async function startPreview(opts) {
  const engine = new Engine(document.getElementById('app') || document.body);
  const { scene, camera } = engine;

  scene.background = new THREE.Color(opts.background ?? 0x0a0d12);
  engine.applyEnvironment(opts.envPreset || 'chamber', opts.envTint || null, opts.envIntensity ?? 0.3);
  if (opts.fog !== false) scene.fog = new THREE.Fog(opts.fog ?? 0x0a0d12, 30, 180);

  if (opts.lights !== false) {
    scene.add(new THREE.HemisphereLight(0x93b6dd, 0x241d17, 0.55));
    const key = new THREE.DirectionalLight(0xfff0d8, 1.8);
    key.position.set(9, 16, 11);
    key.castShadow = true;
    key.shadow.mapSize.set(1024, 1024);
    key.shadow.camera.near = 1;
    key.shadow.camera.far = 90;
    const d = 26;
    key.shadow.camera.left = -d; key.shadow.camera.right = d;
    key.shadow.camera.top = d; key.shadow.camera.bottom = -d;
    scene.add(key);
    const rim = new THREE.DirectionalLight(0x6fa8ff, 0.7);
    rim.position.set(-12, 6, -14);
    scene.add(rim);
  }

  if (opts.grid !== false) {
    const grid = new THREE.GridHelper(120, 60, 0x2a3646, 0x151d28);
    grid.material.transparent = true;
    grid.material.opacity = 0.5;
    scene.add(grid);
    const floor = new THREE.Mesh(
      new THREE.PlaneGeometry(200, 200),
      new THREE.MeshStandardMaterial({ color: 0x1a2029, roughness: 0.95 })
    );
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = -0.02;
    floor.receiveShadow = true;
    scene.add(floor);
  }

  const result = (await opts.setup({ engine, scene, camera, THREE })) || {};

  // --- orbit camera ---
  const target = result.cameraTarget || new THREE.Vector3(0, opts.targetY ?? 3, 0);
  let dist = result.cameraDistance || opts.distance || 16;
  let yaw = opts.yaw ?? 0.6;
  let pitch = opts.pitch ?? 0.28;
  let autoSpin = opts.autoSpin ?? 0.12;
  let dragging = false;

  const el = engine.renderer.domElement;
  el.addEventListener('mousedown', () => (dragging = true));
  addEventListener('mouseup', () => (dragging = false));
  addEventListener('mousemove', (e) => {
    if (!dragging) return;
    yaw -= e.movementX * 0.005;
    pitch = Math.max(-1.2, Math.min(1.35, pitch + e.movementY * 0.005));
  });
  el.addEventListener('wheel', (e) => {
    dist = Math.max(2, Math.min(200, dist * (1 + Math.sign(e.deltaY) * 0.12)));
    e.preventDefault();
  }, { passive: false });
  addEventListener('keydown', (e) => {
    if (e.code === 'Space') autoSpin = autoSpin === 0 ? 0.12 : 0;
    const a = result.actions || {};
    for (const k of Object.keys(a)) {
      if (e.code === 'Digit' + (Object.keys(a).indexOf(k) + 1)) a[k]();
    }
  });

  engine.onUpdate((dt, t) => {
    if (autoSpin && !dragging) yaw += autoSpin * dt;
    camera.position.set(
      target.x + Math.sin(yaw) * Math.cos(pitch) * dist,
      target.y + Math.sin(pitch) * dist,
      target.z + Math.cos(yaw) * Math.cos(pitch) * dist
    );
    camera.lookAt(target);
    if (result.update) result.update(dt, t);
  });

  engine.start();

  // control surface for the automated screenshot tool
  window.__preview = {
    engine,
    scene,
    camera,
    result,
    setView(y, p, d) { yaw = y; pitch = p; if (d) dist = d; autoSpin = 0; },
    setTarget(x, y, z) { target.set(x, y, z); },
    setSpin(v) { autoSpin = v; },
    action(name, ...args) { return result.actions && result.actions[name] && result.actions[name](...args); },
    ready: true,
  };
  return window.__preview;
}
