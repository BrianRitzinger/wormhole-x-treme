// Isolated preview for the facility, framed on the dialling console.  Build + shoot:
//   node tools/build.mjs --dev --entry src/facility/preview.js --out dist/preview-facility.html
//   node tools/preview-shot.mjs --target dist/preview-facility.html --out shots/console \
//     --views "0,0.06,3.4;1.5708,0.06,3.4;0.7854,0.28,3.6;3.1416,0.05,3.2"
//
// The console is a small prop in a large room, so this frames it tightly at
// roughly standing eye height rather than showing the chamber. Yaw 0 is the
// player's approach from +Z; 1.5708 is the side view that reveals whether the
// lectern, hood and button recess actually stack into one body.

import * as THREE from 'three';
import { startPreview } from '../core/preview.js';
import { makeRNG } from '../core/rng.js';
import { buildFacility } from './facility.js';

// Must match CONSOLE_POS in facility.js.
const CONSOLE = [3.6, 0, -1.4];

startPreview({
  distance: 3.4,
  yaw: 0,
  pitch: 0.06,
  autoSpin: 0,
  background: 0x05070a,
  fog: 0x05070a,
  lights: false,
  grid: false,
  setup({ scene }) {
    const world = buildFacility({ rng: makeRNG('facility') });
    scene.add(world.group);
    return {
      // Mid-height on the console body, so the whole prop sits in frame.
      cameraTarget: new THREE.Vector3(CONSOLE[0], 1.2, CONSOLE[2]),
      cameraDistance: 3.4,
    };
  },
});
