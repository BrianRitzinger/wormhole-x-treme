// Isolated preview for the wormhole travel sequence. Build + shoot:
//   node tools/build.mjs --dev --entry src/tunnel/preview.js --out dist/preview-tunnel.html
//   node tools/preview-shot.mjs --target dist/preview-tunnel.html --out shots/tunnel \
//        --views "0.06,0,0;0.22,0,0;0.45,0,0;0.68,0,0;0.86,0,0;0.97,0,0" --settle 800
//
// This one cannot use core/preview.js: that harness owns an orbit camera and
// the tunnel is a first-person shot. It exposes the same `window.__preview`
// control surface by hand so tools/preview-shot.mjs still drives it, with one
// deliberate reinterpretation — **setView's first argument is the normalised
// point in the flight**, 0..1, seeked deterministically. Pitch and distance
// are ignored. That makes each `--views` entry one frame of the trip, and the
// frames are reproducible run to run.
//
// Live keys: 1 replays, 2 pauses/resumes, 3 toggles bloom (judge the raw
// shells without it), 4 toggles the flight-parameter readout.

import { Engine } from '../core/engine.js';
import { WormholeTunnel, TUNNEL_DURATION } from './tunnel.js';

const engine = new Engine(document.getElementById('app') || document.body);
const tunnel = new WormholeTunnel({ seed: 'preview' });

// Point the composer at the tunnel's own scene and camera. Engine's default
// scene stays empty and unused.
engine.renderPass.scene = tunnel.scene;
engine.renderPass.camera = tunnel.camera;

let paused = false;
let loop = true;

const hud = document.createElement('div');
hud.style.cssText = `position:fixed;left:0;bottom:0;z-index:50;padding:6px 10px;
  background:rgba(6,9,14,.82);color:#7fe6dd;font:11px/1.5 ui-monospace,Menlo,Consolas,monospace;
  white-space:pre;pointer-events:none;display:none`;
document.body.appendChild(hud);

engine.onUpdate((dt) => {
  if (!paused) tunnel.update(dt, engine.camera.aspect);
  if (loop && !tunnel.active && !paused) tunnel.start();
  if (hud.style.display !== 'none') {
    hud.textContent =
      `t      ${tunnel.t.toFixed(2)} / ${TUNNEL_DURATION}\n` +
      `p      ${tunnel.progress.toFixed(3)}\n` +
      `travel ${tunnel.travel.toFixed(1)} m\n` +
      `fov    ${tunnel.camera.fov.toFixed(1)}\n` +
      `roll   ${(tunnel._roll * 57.2958).toFixed(1)}°`;
  }
});

engine.start();
tunnel.start();

const actions = {
  replay: () => { loop = true; paused = false; tunnel.start(); },
  pause: () => { paused = !paused; },
  nobloom: () => { engine.bloom.strength = engine.bloom.strength > 0 ? 0 : 0.48; },
  hud: () => { hud.style.display = hud.style.display === 'none' ? 'block' : 'none'; },
};

addEventListener('keydown', (e) => {
  const keys = Object.keys(actions);
  for (let i = 0; i < keys.length; i++) {
    if (e.code === 'Digit' + (i + 1)) actions[keys[i]]();
  }
});

window.__preview = {
  engine,
  scene: tunnel.scene,
  camera: tunnel.camera,
  tunnel,
  result: { actions },
  /** yaw is repurposed as the flight position, 0..1 — see the header. */
  setView(p) {
    loop = false;
    paused = true;
    tunnel.active = false;
    tunnel.seek(p);
  },
  setTarget() {},
  setSpin() {},
  action(name, ...a) { return actions[name] && actions[name](...a); },
  ready: true,
};
