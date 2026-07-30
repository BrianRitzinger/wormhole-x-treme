# Wormhole X-Treme

A browser game about operating a ring-shaped transit device buried under a
mountain. Compose a seven-symbol address on the dialling console, watch the
ring lock each symbol in turn, walk through the aperture, and see where you
end up. The address *is* the world seed, so every address reaches a different
planet — and the same address always reaches the same one.

**Play it:** open `dist/index.html` in any modern browser. One file, no build
step, no server, no network. It runs from `file://` on a plane.

```
WASD    move          Shift  run           E    interact
Mouse   look          Ctrl   crouch        Esc  menu / release cursor
Space   jump          M      mute
```

Click once to engage — browsers require a gesture before audio and pointer
lock will start.

## Everything is generated in code

There are no image files, audio files, meshes, fonts or HDRIs anywhere in this
repository, and the shipped page makes zero network requests. Every texture is
drawn into a `<canvas>` or packed into a `DataTexture`; every mesh is built
from `BufferGeometry`; every sound is synthesised from oscillators, generated
noise buffers and procedurally-built convolution impulse responses.

That claim is enforced, not asserted:

```
npm run verify     # static scan + loads the page with all network blocked
```

It fails the build if anything looks like a remote load, if the page can't
reach a rendered frame with the network cut, or if a single outbound request
is attempted.

## Running from source

```
npm install
npm run build      # -> dist/index.html (single self-contained file)
npm run dev        # rebuild on change
npm run verify     # prove the bundle is self-contained
npm run shot       # automated playtest: drives the whole loop, screenshots it
```

Three.js is bundled into the output rather than loaded from a CDN — it's a
library, not an asset, and inlining it is what makes the build work offline.

## How it fits together

`ARCHITECTURE.md` holds the module contracts. The short version: the facility
and every planet both satisfy one **World** interface (`group`, `colliders`,
`heightAt(x,z)`, `spawn`, `ringAnchor`, `environment`), so the player
controller and the game loop treat a concrete bunker and an alien ice shelf
identically.

```
src/core/      rng + noise, the 39 address glyphs, canvas texture factory,
               renderer and post chain, event bus, preview harness
src/ring/      the transit device: nine clamps, a rotating glyph band
src/horizon/   the event horizon shader and its formation burst
src/facility/  the underground embarkation chamber
src/planet/    seven biome archetypes generated from the address hash
src/player/    first-person controller, capsule-vs-AABB collision
src/audio/     WebAudio synthesis — every sound in the game
src/ui/        the CRT dialling console and HUD
```

The 39 glyphs live in `src/core/glyphs.js` and are consumed by both the ring
and the console, so the symbol you pick on screen is visibly the symbol that
rotates into the clamp.

### Subsystem previews

Each subsystem has a standalone preview page that builds and runs without any
other subsystem being finished — useful for working on one piece in isolation:

```
node tools/build.mjs --dev --entry src/ring/preview.js --out dist/preview-ring.html
node tools/preview-shot.mjs --target dist/preview-ring.html --out shots/ring \
  --views "0.35,0.14,17" --actions dial
```

`tools/preview-shot.mjs` and `tools/shoot.mjs` run headless Chromium, capture
screenshots at scripted beats, and record draw calls, triangle counts and
console errors to `report.json`.

> **Note on performance numbers.** In a headless container these tools render
> through SwiftShader, a software rasteriser, at roughly one frame per second.
> Frame timings from the harness are meaningless; judge cost by draw calls and
> triangles instead. The playtest raises `engine.timeScale` so the dial
> sequence can be observed without waiting out real time.

Current budget: **71–93 draw calls** and **~166k triangles** for the chamber
with the ring and an open horizon; a generated planet builds in under a second.

## Originality

This is an original work in the ring-portal science fiction genre. The glyph
alphabet, the nine-clamp hexagonally-faceted ring silhouette, the teal-and-
violet horizon, the installation name, the sound palette and the interface
language are all our own. No trademarked names, logos or designs from any
existing franchise appear anywhere in the code, the assets or on screen.
