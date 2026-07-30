# Shared brief for every subsystem agent

Read `ARCHITECTURE.md` first — it holds the module contracts you must
implement exactly. This file is the working procedure.

## The product

"Wormhole X-Treme": a browser game where the player operates a ring-shaped
transit device in a deep underground military facility, dials a seven-symbol
address, watches the ring lock each symbol, walks through the event horizon
onto a procedurally generated alien world, finds something, and comes back.

**Art direction target: mid-2000s AAA sci-fi.** Chunky, stylised, confident
low-poly forms with strong silhouettes, dramatic practical lighting, heavy
materials. We are *not* chasing photorealism — we are chasing deliberate,
readable, expensive-looking art direction. Think heavy machined metal,
warning stripes, volumetric shafts of light, glowing inlays, big satisfying
mechanical motion.

**Everything procedural.** No image files, no audio files, no meshes, no
fonts, no HDRIs, no network requests. Textures come from `<canvas>` or
`DataTexture`; geometry from Three.js primitives and `BufferGeometry`; audio
from WebAudio nodes and generated buffers. The finished build is one HTML
file that runs from `file://` offline.

**Original work only.** This sits in the same genre as well-known
ring-portal science fiction, but every design decision must be ours: our own
glyph language (already generated in `src/core/glyphs.js`), our own ring
silhouette, our own chevron/clamp design, our own sound palette, our own
naming. Do not reproduce any existing franchise's proportions, symbol art,
colour signature, sound effects, or nomenclature. Never use a trademarked
name anywhere in code, comments, or on screen.

## Rules of engagement

1. **Write only inside your assigned directory.** Never edit `src/core/*`,
   `src/main.js`, `tools/*`, or another subsystem's directory. If you need a
   change outside your directory, describe it in your final report instead.
2. Keep the exported API exactly as `ARCHITECTURE.md` specifies. Other
   modules are being written in parallel against that contract.
3. All randomness goes through `makeRNG(seed)` / `Noise` from
   `src/core/rng.js`. No bare `Math.random()` for anything that affects world
   content.
4. No per-frame allocation in `update()`. Hoist vectors/quaternions to module
   or instance scope. Reuse materials. Merge or instance repeated geometry.
5. Everything you create must be freed in `dispose()`.
6. Comment intent, not mechanics. Match the existing code's density.

## Verifying your work (do this — do not hand back unverified code)

Each subsystem has an isolated preview page, so you can build and look at
your own work without depending on anyone else's progress.

1. Write/extend `src/<yourdir>/preview.js` using `startPreview()` from
   `src/core/preview.js`. Expose `actions` for anything worth triggering
   (dialling, opening the horizon, cycling biomes, …).
2. Build it:
   ```
   node tools/build.mjs --dev --entry src/<yourdir>/preview.js --out dist/preview-<name>.html
   ```
3. Screenshot it:
   ```
   node tools/preview-shot.mjs --target dist/preview-<name>.html --out shots/<name> \
     --views "0.6,0.25,16;2.3,0.15,11;1.4,0.75,22" --actions dial --settle 1500
   ```
   `--views` is `yaw,pitch,distance` triples. `--actions` is a comma list of
   action names; each captures 4 frames over `--actionDelay` ms.
4. **Read the PNGs back with the Read tool and actually look at them.**
   Iterate until the frames look like the quality bar. This is the single
   most important step — code that has never been looked at is not done.
5. `report.json` in your shots directory lists console errors and render
   stats. Zero errors is required.

### Rendering notes for this container

Rendering goes through SwiftShader (software), so **frame rate in the
harness is meaningless** — do not tune for it. Judge performance by draw
calls, triangle count, texture count and program count in `report.json`.
Budget for your subsystem: keep it well under ~150 draw calls and a few
hundred thousand triangles. Very large shader loops will be slow to
screenshot; keep raymarch step counts sane.

## Deliverable

Working code in your directory, a preview that demonstrates it, and a short
final report covering: what you built, the visual decisions you made, your
draw-call/triangle budget, anything you need from another subsystem, and
anything you left undone.
