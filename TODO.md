# Outstanding work

Two items requested and not yet done. Details below are already-established
findings — don't re-derive them. (These were 2 and 3 of an original three; the
first is finished and written up under **Done**.)

---

## 1. Wormhole travel sequence  (new subsystem)

**The missing beat.** Right now transit is a white flash and a fade — you
never see the trip. The player's design, which is the right one:

- A tube running down −Z whose far end drifts on **two out-of-phase
  sinusoids** so the tunnel snakes rather than wobbling on one axis.
- Texture scrolling **toward** the camera to read as forward motion.
- Camera banking into the curve.
- For the volumetric wispiness in the reference image: layer **two
  counter-rotating noise shells at different radii**. One scrolling texture
  reads as flat and cheap.

**Where it goes.** `Game.transit()` in `src/main.js` — between the fade-out
and `enterWorld()`. That is already a clean seam; add a phase to `Phase` in
`src/core/bus.js` rather than special-casing inside `transit()`.

**Audio.** A `transit` sound already exists and is played. It is ~2.9 s, so
either match the tunnel to it or lengthen the sound.

**Build it as `src/tunnel/`** with a `preview.js`, per the existing pattern.

---

## 2. Ring lighting in the facility

Improved but still not there — the device is legible at room distance but
does not dominate the space the way a hero prop should. The dais spot and a
cool rim exist (`src/facility/facility.js`, search `daisSpot` / `ringRim`).

Note before you turn anything up: `daisSpot` now rakes across a large flat
transit deck that did not exist when it was aimed. Raising it lights the deck
as much as the ring — see the grazing-angle trap below.

---

# Done

## Raise the ring and ramp up to it  ✔  (was item 1)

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
