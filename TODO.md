# Outstanding work

Three items requested and not yet done. Details below are already-established
findings — don't re-derive them.

---

## 1. Raise the ring and ramp up to it  (ring + facility)

**Symptom, in the player's words:** "it's more like an arch"; "you walk
through the base."

**Cause.** These are one problem, not two:

| fact | value | where |
|---|---|---|
| aperture centre, ring-local | `RING_Y = 4.0` | `src/ring/ring.js` |
| aperture radius | `APERTURE = 3.20` | `src/ring/ring.js` |
| → aperture bottom, ring-local | **0.8** | derived |
| cradle wraps the lower arc | y `0 .. ~2.9` local | `src/ring/ring.js` `_buildCradle()` |
| dais deck height | `DAIS_Y = 2.2` | `src/facility/facility.js` |
| ring anchor | `(0, DAIS_Y, RING_Z)`, `RING_Z = -16.4` | `src/facility/facility.js` |

So the bottom ~2.1 m of the opening is filled by the cradle, and the sill sits
0.8 m above the deck you walk on. That is why it reads as an arch and why you
pass through structure rather than through the hole.

**Fix.** Raise the ring so the full circle clears the deck, then bring a ramp
or raised walkway up to the new sill so the player walks level through the
opening.

**Do not forget:** `world.heightAt(x, z)` and the dais colliders must move
with the geometry, or the player walks through air or gets stopped by an
invisible box. `heightAt` is analytic per-region — no raycasting.

Verified already: nothing blocks the bore laterally. The only colliders near
the aperture are at `|x| >= 2.4`, so the centre corridor is clear.

---

## 2. Wormhole travel sequence  (new subsystem)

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

## 3. Ring lighting in the facility

Improved but still not there — the device is legible at room distance but
does not dominate the space the way a hero prop should. The dais spot and a
cool rim exist (`src/facility/facility.js`, search `daisSpot` / `ringRim`).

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

**The headless harness renders through SwiftShader at ~1 fps.**
- Frame timings from it are meaningless. Judge cost by draw calls and
  triangles (currently 71–93 calls, ~166k–248k tris).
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
