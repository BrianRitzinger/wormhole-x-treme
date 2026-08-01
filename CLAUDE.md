# Wormhole X-Treme — working notes

> **Read `TODO.md` first.** It holds the outstanding work and, more
> importantly, a list of traps already paid for in debugging time. Re-deriving
> them is pure waste.

A browser game: operate a ring-shaped transit device in an underground
facility, dial a 7-symbol address, walk through the event horizon to a
procedurally generated world, find something, come back. The address is the
world seed.

## Two hard rules

1. **Zero external assets.** No image, audio, mesh, font or HDRI files, and no
   network requests at runtime. Every texture is canvas- or `DataTexture`-
   generated, every mesh is `BufferGeometry`, every sound is synthesised in
   WebAudio. `npm run verify` enforces this by loading the page with all
   outbound requests blocked — keep it passing.
2. **Original work only.** Same genre as well-known ring-portal science
   fiction, but the glyphs, the nine-clamp faceted ring silhouette, the
   teal/violet horizon, the installation name and the sound palette are ours.
   No trademarked names or lifted designs, in code, comments or on screen.

## Layout

`ARCHITECTURE.md` has the module contracts. The load-bearing idea: the
facility and every planet both satisfy one **World** interface (`group`,
`colliders`, `heightAt(x,z)`, `spawn`, `ringAnchor`, `environment`), so the
player controller and game loop treat a concrete bunker and an ice shelf
identically.

```
src/core/   rng+noise, the 39 glyphs, texture factory, renderer+post, bus
src/ring/   the transit device        src/horizon/  the event horizon shader
src/facility/ the chamber             src/planet/   seven biome archetypes
src/player/ FPS controller            src/audio/    WebAudio synthesis
src/ui/     CRT dialling console      src/tunnel/   the trip between worlds
```

Randomness goes through `makeRNG(seed)` / `Noise` in `src/core/rng.js`.
Never bare `Math.random()` for anything affecting world content.
No allocation in `update()` — hoist vectors to instance fields.

## Commands

```
npm run build     # -> dist/index.html, one self-contained file
npm test          # interaction suite (8/8) — the fast, reliable check
npm run verify    # self-containment proof
npm run shot      # full playtest, screenshots every beat to shots/
```

Each subsystem has an isolated preview that builds without the others:

```
node tools/build.mjs --dev --entry src/ring/preview.js --out dist/preview-ring.html
node tools/preview-shot.mjs --target dist/preview-ring.html --out shots/ring --actions dial
```

`src/facility/preview.js` builds the whole chamber but frames tightly on the
dialling console — the fast loop for any prop-scale work in the room:

```
node tools/build.mjs --dev --entry src/facility/preview.js --out dist/preview-facility.html
node tools/preview-shot.mjs --target dist/preview-facility.html --out shots/console \
     --views "0,0.06,3.4;1.5708,0.06,3.4;0.7854,0.28,3.6"
```

The tunnel's preview is first-person, so its `setView` takes a normalised
point in the flight (0..1) instead of a yaw — each `--views` entry is one
frame of the trip, seeked deterministically:

```
node tools/build.mjs --dev --entry src/tunnel/preview.js --out dist/preview-tunnel.html
node tools/preview-shot.mjs --target dist/preview-tunnel.html --out shots/tunnel \
     --views "0.10,0,0;0.28,0,0;0.42,0,0;0.56,0,0;0.70,0,0;0.84,0,0"
```

## The one habit that matters

Render it, screenshot it, and **actually look at the image**. Every serious
defect here was caught that way and none were caught by reading code.
