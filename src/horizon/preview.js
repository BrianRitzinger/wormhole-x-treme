// Isolated preview for the event horizon.  Build + shoot:
//   node tools/build.mjs --dev --entry src/horizon/preview.js --out dist/preview-horizon.html
//   node tools/preview-shot.mjs --target dist/preview-horizon.html --out shots/horizon \
//        --views "0.6,0.22,15;2.4,0.10,11;1.57,0.05,13" --actions open --actionDelay 4000
//
// A stand-in ring gives the meniscus something to grip, and reference boxes sit
// in front of / behind / through the disc so transparency and depth sorting can
// be judged without the real facility existing.

import * as THREE from 'three';
import { startPreview } from '../core/preview.js';
import { bus } from '../core/bus.js';
import { EventHorizon } from './horizon.js';

const APERTURE = 3.2;
const CENTER_Y = 4.0;

startPreview({
  distance: 15,
  targetY: CENTER_Y,
  setup({ scene, engine }) {
    // --- stand-in ring so the rim has context -----------------------------
    const ringMat = new THREE.MeshStandardMaterial({
      color: 0x241f1a, metalness: 0.85, roughness: 0.45,
    });
    const ring = new THREE.Mesh(new THREE.TorusGeometry(APERTURE + 0.42, 0.44, 10, 54), ringMat);
    ring.position.y = CENTER_Y;
    scene.add(ring);

    // --- compositing references -------------------------------------------
    const boxMat = new THREE.MeshStandardMaterial({ color: 0x7d848c, roughness: 0.7, metalness: 0.2 });
    const warnMat = new THREE.MeshStandardMaterial({ color: 0xe8b21a, roughness: 0.8 });

    const inFront = new THREE.Mesh(new THREE.BoxGeometry(1.1, 2.4, 1.1), warnMat);
    inFront.position.set(-2.4, 1.2, 3.2);          // between camera and disc
    scene.add(inFront);

    const behind = new THREE.Mesh(new THREE.BoxGeometry(1.6, 3.2, 1.6), boxMat);
    behind.position.set(2.2, 1.6, -4.5);           // occluded by the disc
    scene.add(behind);

    const through = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.5, 9.0), boxMat);
    through.position.set(1.4, CENTER_Y + 0.6, 0);  // pierces the plane
    scene.add(through);

    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.22, 6, 10), boxMat);
    post.position.set(-5.5, 3, -1.5);
    scene.add(post);

    // --- the subject -------------------------------------------------------
    const horizon = new EventHorizon({ radius: APERTURE, height: CENTER_Y });
    window.__h = horizon;
    scene.add(horizon.group);

    bus.on('horizon:burst', () => engine.flash(0.55, 0xbfe6ff, 2.6));

    let auto = 0;
    return {
      cameraDistance: 15,
      update(dt, t) {
        horizon.update(dt, t);
        // idle demo loop so a plain screenshot always shows the calm pool
        if (auto === 0) { auto = 1; horizon.open(); }
      },
      actions: {
        // close() then open() in the same tick restarts the formation instantly
        open: () => { horizon.close(); horizon.open(); },
        burst: () => { horizon.close(); horizon.open(); },
        close: () => horizon.close(),
        // diagnostics: judge the raw surface without the bloom pass on top
        nobloom: () => { engine.bloom.strength = engine.bloom.strength > 0 ? 0 : 0.62; },
      },
    };
  },
});
