// Isolated preview for the ring device.  Build + shoot:
//   node tools/build.mjs --dev --entry src/ring/preview.js --out dist/preview-ring.html
//   node tools/preview-shot.mjs --target dist/preview-ring.html --out shots/ring --actions dial
import { startPreview } from '../core/preview.js';
import { makeRNG } from '../core/rng.js';
import { randomAddress } from '../core/glyphs.js';
import { RingDevice } from './ring.js';

startPreview({
  distance: 18,
  targetY: 4,
  setup({ scene }) {
    const ring = new RingDevice({ rng: makeRNG('ring'), audio: null });
    scene.add(ring.group);
    return {
      update: (dt, t) => ring.update(dt, t),
      cameraDistance: 18,
      actions: {
        dial: () => ring.dial(randomAddress('preview')),
        reset: () => ring.reset(),
      },
    };
  },
});
