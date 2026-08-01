# Wormhole X-Treme — architecture & module contracts

**Hard rules for every module**

1. **Zero external assets.** No image files, audio files, meshes, fonts, or
   HDRIs. Everything is generated in code: geometry from `THREE.BufferGeometry`
   or primitives, textures from `<canvas>` / `DataTexture`, audio from
   `WebAudio` nodes and generated buffers. `src/core/textures.js` and
   `src/core/rng.js` exist so you don't reinvent this.
2. **No trademarked material.** This is an original sci-fi work in the
   "ring transit device" genre. Do not use names, glyph designs, chevron
   arrangements, sound design, or set dressing copied from any existing
   franchise. Invent our own visual language.
3. **Determinism.** Anything random must come from `makeRNG(seed)` in
   `src/core/rng.js`. Never call bare `Math.random()` for world content.
4. **Own your directory.** Only write files inside the directory you are
   assigned. Never edit `src/core/*` or another subsystem's files — if you
   need a change there, report it instead.
5. **ES modules,** imported as `import * as THREE from 'three'` and
   `three/addons/...`. The bundler resolves both.
6. **Budget.** Target 60fps at 1080p on integrated graphics. Keep total draw
   calls in a scene under ~400; merge static geometry; reuse materials;
   prefer instancing for repeated props. No per-frame allocation in `update()`.
7. **Dispose.** Every module exposes `dispose()` that frees geometry,
   materials and textures it created.

---

## Shared core (already written — read, don't modify)

- `src/core/rng.js` — `makeRNG(seed)`, `hashString`, `Noise` (simplex 2D/3D,
  `fbm2/fbm3/ridged2/warped2`), `worley2`, `clamp/lerp/smoothstep/damp/TAU`.
- `src/core/bus.js` — `bus.on/once/emit`, `state`, `Phase`, `setPhase`.
- `src/core/glyphs.js` — the 39 procedural address glyphs, shared by the ring
  and the console. `GLYPHS`, `drawGlyph(ctx,...)`, `glyphCanvas(id,size)`,
  `glyphAtlasCanvas(cell)`, `glyphUVRect(id)`, `ADDRESS_LENGTH`,
  `ORIGIN_GLYPH`, `isValidAddress`, `randomAddress`, `addressToString`.
- `src/core/textures.js` — `metalPanel()`, `concrete()`, `stripes()`,
  `glowSprite()`, `particleSprite()`, `noiseTexture()`, `randomTexture()`,
  `normalFromHeight(canvas)`.
- `src/core/engine.js` — `Engine` (renderer, camera, bloom/FXAA/grade post
  chain, `onUpdate(fn)`, `flash()`, `fade`).

---

## The World contract

Both the facility and every planet are a **World**. `main.js` and the player
controller only ever see this shape:

```js
/** @typedef World */
{
  id: string,                     // 'facility' | address string
  group: THREE.Object3D,          // everything renderable, added to scene
  // --- collision ---
  colliders: Array<Collider>,     // static AABBs, world space
  heightAt(x, z): number,         // ground height under a point
  // --- placement ---
  spawn: { position: THREE.Vector3, yaw: number },   // player start
  ringAnchor: { position: THREE.Vector3, yaw: number }, // where the ring device sits
  // --- environment ---
  environment: {
    background: THREE.Color | THREE.Texture,
    fog: THREE.Fog | THREE.FogExp2 | null,
    lights: THREE.Object3D[],     // already parented into group
    exposure: number,             // renderer.toneMappingExposure for this world
    ambientAudio: string,         // key for audio.setAmbience()
  },
  update(dt, elapsed, playerPos): void,
  dispose(): void,
}

/** @typedef Collider — axis-aligned box in world space */
{ min: THREE.Vector3, max: THREE.Vector3 }
```

`heightAt(x, z)` must be cheap (no allocation) — the player calls it every
frame. For the facility it returns the floor height of whatever the player is
standing over (or a large negative number over a pit).

---

## Module contracts

### `src/ring/ring.js` — the transit ring (agent: RING)

```js
export class RingDevice {
  constructor({ rng, audio })       // audio may be null
  group: THREE.Object3D             // caller parents this into the world
  /** radius of the inner aperture, metres */
  apertureRadius: number
  /** aperture centre height in ring-local space — mount the horizon here */
  apertureHeight: number
  /** the threshold the device presents to its world — see RING_DECK below */
  deck: typeof RING_DECK
  /** world-space plane the event horizon fills */
  getAperture(): { center: THREE.Vector3, normal: THREE.Vector3, radius: number, quaternion: THREE.Quaternion }
  /** Begin dialling. Returns a promise resolving true if the address locked. */
  dial(address: number[]): Promise<boolean>
  abort(): void
  /** Called when the horizon collapses — lights down, chevrons unlock. */
  reset(): void
  update(dt, elapsed): void
  dispose(): void
}
```

The device also publishes the deck it stands the player on, so the aperture is
walked through rather than climbed over:

```js
/** ring-local: `sill` is the deck height, i.e. the floor of the aperture */
export const RING_DECK = { sill, hx, z0, z1, pocket }
/** deck height at a ring-local (x, z), skirted for use inside a heightAt() */
export function ringDeckHeight(x, z): number
```

A world must bring its floor up to `anchor.y + RING_DECK.sill` at the ring —
the facility builds a raised transit deck and a ramp; a planet folds
`ringDeckHeight` into its own `heightAt`, which shapes the terrain to match.

Emits on the bus:
- `ring:spinstart` `{ index }`
- `ring:chevronlock` `{ index, glyph, ok }` — fires as each symbol locks
- `ring:dialcomplete` `{ address, ok }`
- `ring:fail` `{ reason }`

Design notes: an outer stationary armature with 9 locking clamps, a rotating
inner band carrying all 39 glyphs, glyphs are inlaid and backlit when locked.
The band must physically rotate so the *correct glyph* arrives under the top
clamp — the player can see it line up. Alternate rotation direction per
symbol. Each lock: clamp slams down, glyph backlight ignites, ring shudders.
Seven locks, seventh triggers the horizon. Do **not** copy any existing
franchise's chevron shape or ring proportions — design our own silhouette
(we use nine clamps, seven of which engage, on a deliberately hexagonally
faceted outer armature).

### `src/horizon/horizon.js` — event horizon (agent: HORIZON)

```js
export class EventHorizon {
  constructor({ radius })
  group: THREE.Object3D
  isOpen: boolean
  open(): Promise<void>     // includes the outward burst + settle
  close(): Promise<void>
  /** true if the segment a->b crosses the horizon disc this frame */
  crossed(a: THREE.Vector3, b: THREE.Vector3): boolean
  update(dt, elapsed): void
  dispose(): void
}
```

Emits `horizon:open`, `horizon:burst`, `horizon:close`.

Design notes: a shader-driven vertical pool — flowing caustic surface,
inward-spiralling ripples, a raised meniscus at the rim, rim light spill onto
the room, and a violent outward burst on formation that recedes back into the
plane. Should be legible as "a surface of standing liquid held vertically".
Must look right from both sides and edge-on (thin disc).

### `src/tunnel/tunnel.js` — the wormhole travel sequence (agent: TUNNEL)

```js
export const TUNNEL_DURATION: number   // seconds of flight, pinned to the sound
export class WormholeTunnel {
  constructor({ seed }?)
  scene: THREE.Scene                   // its own — NOT parented into a world
  camera: THREE.PerspectiveCamera      // its own, flies the centreline
  active: boolean
  /** re-derive the flight from an address; same destination, same trip */
  reseed(key: string): void
  /** fly it; resolves when the flight is over, last frame left standing */
  start(key?: string): Promise<void>
  stop(): void
  get progress(): number               // 0..1
  /** step to a normalised point by re-integrating — for previews/tests */
  seek(p: number): void
  update(dt: number, aspect?: number): void
  dispose(): void
}
```

Unlike every other visual module this one does **not** hand back a `group` to
parent into a world. It owns a scene and a camera, and the caller points
`engine.renderPass.scene/.camera` at them for the duration and restores them
after — see `Game._flyTunnel()`. That keeps the world, the ring and the player
controller entirely out of it; nothing is torn down to make the trip happen.

Design notes: a tube down −Z whose far end drifts on two out-of-phase
sinusoids per axis, so it snakes in three dimensions rather than wobbling in
one plane. The bend is applied in the vertex shader and mirrored in JS from
the same constants (`CURVE`) so the camera can bank into the curve the
vertices took — if those two ever disagree the camera flies through the wall,
and a still frame will not show it. Displacement is subtracted back to zero at
the eye so the mouth stays centred and only the far end drifts. Three
additive shells: a wall plus two counter-rotating noise shells at different
radii. Texture scrolls *toward* the camera — that, not the geometry, is what
reads as forward motion.

### `src/facility/facility.js` — underground base (agent: FACILITY)

```js
export function buildFacility({ rng }): World
```

Design notes: a deep-underground embarkation chamber. Reinforced concrete and
steel, blast doors, a raised ramp up to the ring, an armoured control gallery
overlooking the floor behind angled glass, catwalks, cable runs, klaxon
lights, floor hazard markings, warm practical lighting with cool fill. Include
a dialling console pedestal on the floor near the ramp base (the player walks
to it and presses E). Expose the console's world position as
`world.consoleAnchor = { position, yaw }`. Also expose
`world.ringAnchor`. Chunky, stylised, deliberate — mid-2000s AAA silhouette
language, not photoreal.

### `src/planet/planet.js` — procedural worlds (agent: PLANET)

```js
export function buildPlanet(addressString: string): World
```

Every planet is derived entirely from `hashString(addressString)`. Vary:
biome archetype (at least 6 clearly distinct ones), terrain form, palette, sky
and atmosphere, vegetation/rock/crystal instancing, weather particles, one or
two moons/rings in the sky, ambient light colour and fog. Place a hero
landmark near the ring and scatter a findable **artifact** 40–90m away that
the player can pick up — expose it as `world.artifact = { object3D, position,
name, description, collect() }` and emit `world:artifactfound` when collected.
Terrain must be walkable via a fast `heightAt(x,z)`. Also expose
`world.ringAnchor` on a flat pad.

### `src/player/player.js` — controller (agent: PLAYER)

```js
export class Player {
  constructor({ camera, engine })
  position: THREE.Vector3
  enterWorld(world: World, spawn?): void
  update(dt): void
  lock(): void / unlock(): void     // pointer lock
  setFrozen(b: boolean): void       // during dialling cutaways / UI
  dispose(): void
}
```

WASD + mouse look, run (shift), crouch (ctrl), head bob, footstep events
(`player:footstep` with `{ surface }`), capsule-vs-AABB collision, gravity,
step-up over small ledges, ground snapping via `world.heightAt`. `E` raises
`player:interact` with the nearest interactable within 3m. Interactables are
registered via `bus.emit('interact:register', { position, radius, label, id })`.

### `src/audio/audio.js` — synthesis (agent: AUDIO)

```js
export class AudioEngine {
  constructor()
  async resume(): Promise<void>     // call from a user gesture
  play(name: string, opts?): { stop(): void }
  setAmbience(key: string, opts?): void
  setListener(camera): void
  master: GainNode
  dispose(): void
}
```

All sound synthesised with oscillators, noise buffers, filters, convolution
from generated impulse responses. Required sound keys: `ui_click`, `ui_error`,
`ui_confirm`, `ring_spin_start`, `ring_spin_loop`, `ring_spin_stop`,
`chevron_lock`, `dial_fail`, `horizon_burst`, `horizon_loop`,
`horizon_close`, `transit`, `footstep_metal`, `footstep_concrete`,
`footstep_dirt`, `klaxon`, `artifact_pickup`, `console_hum`. Ambience keys:
`facility`, `wind`, `alien_calm`, `alien_eerie`, `cave`.

### `src/ui/ui.js` — interface (agent: UI)

```js
export class UI {
  constructor({ engine })
  showBoot() / hideBoot()
  openDialer(opts): void            // the 7-symbol address console
  closeDialer(): void
  setPrompt(text | null): void      // "[E] Use console"
  toast(text, ms): void
  subtitle(text, ms): void
  setObjective(text): void
  showAddressBook(list): void
  dispose(): void
}
```

Emits `ui:dial` `{ address }` when the player commits an address.
CRT-styled DOM overlay: amber/green phosphor, scanlines, chunky bevelled
panels, the 39 glyphs rendered from `glyphs.js` as a selectable ring or grid,
the 7 entry slots filling as symbols are chosen. All CSS inline in the module
(injected `<style>`), no external fonts — use system monospace stacks.

---

## Bus events index

| event | payload | emitted by |
|---|---|---|
| `phase` | `{phase, prev}` | core — `BOOT IDLE DIALING OPEN TRANSIT TUNNEL OFFWORLD SHUTDOWN` |
| `ui:dial` | `{address}` | ui |
| `ring:spinstart` | `{index}` | ring |
| `ring:chevronlock` | `{index, glyph, ok}` | ring |
| `ring:dialcomplete` | `{address, ok}` | ring |
| `horizon:open` / `horizon:burst` / `horizon:close` | — | horizon |
| `player:footstep` | `{surface}` | player |
| `player:interact` | `{id}` | player |
| `interact:register` / `interact:clear` | `{id, position, radius, label}` | any |
| `world:artifactfound` | `{name, description}` | planet |
| `audio:play` | `{name, opts}` | any (audio subscribes) |

Any module may `bus.emit('audio:play', {name})` instead of holding an audio
reference.
