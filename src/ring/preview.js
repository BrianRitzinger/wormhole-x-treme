// Isolated preview for the ring device.  Build + shoot:
//   node tools/build.mjs --dev --entry src/ring/preview.js --out dist/preview-ring.html
//   node tools/preview-shot.mjs --target dist/preview-ring.html --out shots/ring \
//     --views "0.35,0.14,17;2.6,0.10,15;1.25,0.55,21" --actions fast --actionDelay 13000
//
// Lit to the art bible rather than to the harness defaults: warm practical key
// from above-front, cool fill from below, hard rim from behind, real darkness
// in between. What you see here is what the facility should look like.

import * as THREE from 'three';
import { startPreview } from '../core/preview.js';
import { makeRNG } from '../core/rng.js';
import { randomAddress, ORIGIN_GLYPH } from '../core/glyphs.js';
import { concrete } from '../core/textures.js';
import { RingDevice, ringDeckHeight } from './ring.js';

startPreview({
  distance: 17,
  targetY: 4.2,
  yaw: 0.35,
  pitch: 0.14,
  autoSpin: 0,
  background: 0x070a0e,
  fog: 0x070a0e,
  lights: false,
  grid: false,
  setup({ scene }) {
    const ring = new RingDevice({ rng: makeRNG('ring'), audio: null });
    scene.add(ring.group);

    // --- floor: rough cast concrete, shaped by the device's own deck curve so
    //     this preview shows what a world sees when it folds `ringDeckHeight`
    //     into its terrain — a mound level with the sill and a walk-up out front.
    const cc = concrete({ size: 256, seed: 12, base: [78, 78, 74] });
    for (const t of [cc.map, cc.normalMap, cc.roughnessMap]) t.repeat.set(9, 9);
    const fg = new THREE.PlaneGeometry(80, 80, 200, 200);
    fg.rotateX(-Math.PI / 2);
    {
      const p = fg.attributes.position;
      for (let i = 0; i < p.count; i++) p.setY(i, ringDeckHeight(p.getX(i), p.getZ(i)));
      fg.computeVertexNormals();
    }
    const floor = new THREE.Mesh(
      fg,
      new THREE.MeshStandardMaterial({
        color: 0x5a5f66, map: cc.map, normalMap: cc.normalMap,
        roughnessMap: cc.roughnessMap, roughness: 1, metalness: 0.05,
      })
    );
    floor.receiveShadow = true;
    scene.add(floor);

    // --- practical lighting ---
    scene.add(new THREE.HemisphereLight(0x2d3d52, 0x120e0a, 0.45));

    const key = new THREE.DirectionalLight(0xffc07a, 3.1);   // warm sodium work lamps
    key.position.set(7, 15, 9);
    key.castShadow = true;
    key.shadow.mapSize.set(1536, 1536);
    key.shadow.camera.near = 2;
    key.shadow.camera.far = 60;
    key.shadow.bias = -0.0012;
    const d = 12;
    key.shadow.camera.left = -d; key.shadow.camera.right = d;
    key.shadow.camera.top = d; key.shadow.camera.bottom = -d;
    scene.add(key);

    const fill = new THREE.DirectionalLight(0x5f8fd0, 1.05);  // cool counter-key
    fill.position.set(-9, 2.5, 7);
    scene.add(fill);

    const rim = new THREE.DirectionalLight(0x9fc4ff, 2.2);    // hard back rim
    rim.position.set(-6, 9, -13);
    scene.add(rim);

    const floorPool = new THREE.PointLight(0xffb066, 42, 20, 2);
    floorPool.position.set(0, 1.2, 5.2);
    scene.add(floorPool);

    let address = randomAddress('preview');
    return {
      update: (dt, t) => ring.update(dt, t),
      cameraTarget: new THREE.Vector3(0, 4.2, 0),
      cameraDistance: 17,
      actions: {
        // full cinematic dial, ~44 s
        dial: () => { ring.setSpeed(1); return ring.dial(address); },
        // same choreography at 4x for quick verification
        fast: () => { ring.setSpeed(1); return ring.dial(address, { fast: true }); },
        reset: () => ring.reset(),
        abort: () => ring.abort(),
        // jump straight to the fully-locked look, no waiting
        locked: () => {
          ring.reset();
          const order = [1, 8, 2, 7, 3, 6, 0];
          for (let i = 0; i < 7; i++) {
            const g = address[i] % 39;
            ring._clampTgt[order[i]] = 1;
            ring._clampT[order[i]] = 1;
            ring._clampSeat[order[i]] = 9;
            ring._clampLit[order[i]] = 1;
            ring._stateData[g * 4] = 255;
            ring._lockCount++;
          }
          // park the last symbol under the crown clamp so it reads
          ring._bandAngle = Math.PI / 2 - (address[6] % 39) * (Math.PI * 2 / 39);
          ring._stateTex.needsUpdate = true;
        },
        newaddress: () => { address = randomAddress('p' + Math.floor(performance.now())); },
      },
    };
  },
});
