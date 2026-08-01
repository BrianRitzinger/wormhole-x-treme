# Outstanding work

One item requested and not yet done. Details below are already-established
findings — don't re-derive them. (This was 3 of an original three; the other
two are finished and written up under **Done**.)

---

## 1. Ring lighting in the facility

Improved but still not there — the device is legible at room distance but
does not dominate the space the way a hero prop should. The dais spot and a
cool rim exist (`src/facility/facility.js`, search `daisSpot` / `ringRim`).

Note before you turn anything up: `daisSpot` now rakes across a large flat
transit deck that did not exist when it was aimed. Raising it lights the deck
as much as the ring — see the grazing-angle trap below.

---

# Done

## Wormhole travel sequence  ✔  (was item 1)

`src/tunnel/` — `WormholeTunnel` owns its own `THREE.Scene` and camera, and
`Game._flyTunnel()` in `src/main.js` points the composer's `RenderPass` at
them for the duration. Nothing about the world, the player controller or the
ring is touched or torn down. `Phase.TUNNEL` is the phase; the flight is
`TUNNEL_DURATION` (2.6 s) driven by scaled `dt`, so `engine.timeScale` works
on it like everything else. `tools/shoot.mjs` photographs it, and
`src/tunnel/preview.js` seeks to any point in the flight — its `setView`
takes a normalised 0..1 position instead of a yaw, so `--views` frames are
reproducible.

Four things that were paid for in re-shoots. They are all about the *look*
and none of them are visible in the code:

- **Sample the noise anisotropically.** Many tiles around the circumference,
  very few along the axis (`uScaleA/B` ≫ `uRepeatV`). Isotropic sampling gives
  blobs of cloud, and the first pass rendered a featureless milk bath.
- **Angular scales must be integers.** `u` wraps at the cylinder seam; a
  fractional scale tears a visible diagonal down the frame.
- **Filaments alone are not enough, and neither is a wash.** Carving the noise
  hard gives sparks on black; adding an ungated soft body gives flat magenta.
  It needs both, with the wash gated by the same streak term as the filaments
  so the dark lanes survive.
- **The curve amplitude has to beat the tube radius.** At an amplitude of 6
  against a radius of 12–17 the vanishing point moved about 50 px across the
  whole flight and the tunnel read as dead straight. It is the *ratio* that
  matters. Note also that roll is invisible on a radially symmetric frame —
  banking only reads against the asymmetry the bend puts in the picture.

The `transit` cue is started inside `_flyTunnel`, not at the top of
`transit()`: the fade-out and a first-visit `buildPlanet` sit in between, and
starting it early drifts the thud at 2.02 s off the arrival.

## Raise the ring and ramp up to it  ✔  (was item 2 of the original three)

The device now presents a **deck** whose top face is the aperture's floor:
`RING_DECK.sill` (0.80, ring-local) exported from `src/ring/ring.js`, with
`ringDeckHeight(x, z)` for worlds to fold into their own `heightAt`. The
cradle was rebuilt around it — nothing it carries above the sill comes inside
`r = 3.2`, so the bore is a clear 5.8 m walk-through. The facility raises the
rear of the dais to `DAIS_Y + RING_DECK.sill` and ramps up to it; a planet
gets the same threshold for free, because its terrain is generated from
`heightAt`.

Two things that are geometry, not choices, and will bite anyone who moves this:

- The ring's lower arc hangs **1.42 m below the aperture's floor** (rim at
  r 4.62 vs. bore at 3.2). A deck level with the sill therefore always buries
  the bottom of the ring — that is the intended read, not a bug.
- Clamps **3 and 6** hang 0.56 m below the same line, at any `RING_Y`. The
  deck carries a machined pocket for each rather than clipping through them.

---

# Traps already paid for — do not rediscover these

**Sustained audio must keep its handle.** `bus.emit('audio:play', …)` is
routed in `main.js` to `audio.play()` **with the returned handle discarded**.
That is fine for one-shots and structurally impossible to stop for anything
sustained. It caused two separate bugs already (the ring motor stacking seven
immortal loops per dial; the horizon hum). If you start a loop, hold the
handle — see `_motorStart/_motorStop` in `ring.js` and `_stopHorizonLoop` in
`main.js`.

**`player.position` is derived, not authoritative.** It is the eye, recomputed
from `player.feet` every update. External writes to `position` are silently
reverted on the next frame. To move the player, set `feet`.

**Flat surfaces near the ring flare at grazing angles.** Anything bright laid
into the transit deck — a stencil decal, a hazard band, a light strip — is
invisible from above and a solid blown-out bar when you look along the deck
from the approach, which is the one angle the player actually walks. Two
separate passes of deck dressing had to come back out for this: a band across
the sill and chevrons at the ramp head both re-drew the arch silhouette in
light. Mark the *flanks*, keep the walk-through clear, and judge it from the
top of the main ramp, not from overhead.

**The headless harness renders through SwiftShader at ~1 fps.**
- Frame timings from it are meaningless. Judge cost by draw calls and
  triangles (currently 71–94 calls, ~166k–249k tris).
- It cannot walk the player anywhere, so any navigation-dependent failure in
  `tools/shoot.mjs` is ambiguous. Use `tools/test-interaction.mjs`, which
  positions the player deterministically.
- `engine.timeScale` exists so the ~44 s dial can be observed without waiting.

**Wait for events, not delays.** `horizon.isOpen` flips well before
`horizon:open` fires (the formation sequence runs to `T_SETTLE ≈ 3.4 s`).
The same bit me in `tools/test-interaction.mjs`: the motor-loop assertion used
to sample `ring._phase` at a fixed 1500 ms after committing an address. With
`dt` clamped to 0.05 and `timeScale` at 10 the dial advances 0.5 s per *frame*,
so a fixed delay lands wherever the host's frame rate puts it — that test
failed 3/3 on a slower machine and passed on a faster one, on unmodified code.
It now waits for `_phase === 'spin'`.

**`page.evaluate` awaits a returned promise.** `probe(() => game.transit())`
in `tools/shoot.mjs` blocks until the entire transit has finished, which makes
anything mid-transit impossible to photograph. Return nothing —
`probe(() => { game.transit(); })` — when you need the harness to keep running
alongside a scripted sequence.

---

# Before handing anything back

```
npm run build     # -> dist/index.html, single self-contained file
npm test          # interaction suite, currently 8/8
npm run verify    # proves zero network requests with the network blocked
```

And **look at the screenshots**. Every significant defect in this project was
found by reading a PNG back, not by reading code: the white-hole horizon, the
orange-washed chamber, the firefly dust, the spawn facing a wall.
