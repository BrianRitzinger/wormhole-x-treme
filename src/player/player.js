// First-person controller.
//
// The whole game is experienced through this module, so it is tuned for
// weight rather than responsiveness-at-all-costs: velocity ramps in and out,
// the head carries a distance-driven bob, landings compress the neck, and the
// FOV breathes when you break into a run.  Nothing here allocates per frame —
// every vector is an instance field and the collider broadphase is rebuilt
// only when the player changes world.

import * as THREE from 'three';
import { bus } from '../core/bus.js';
import { clamp, damp, TAU } from '../core/rng.js';

const DEG = Math.PI / 180;

/** All the feel lives here. Metres, seconds, radians. */
export const TUNING = Object.freeze({
  radius: 0.36,
  standHeight: 1.82,
  standEye: 1.70,
  crouchHeight: 1.15,
  crouchEye: 1.02,
  crouchLambda: 11,          // eye-height transition rate

  walkSpeed: 4.3,
  runSpeed: 7.4,
  crouchSpeed: 1.95,
  backMul: 0.74,
  strafeMul: 0.90,

  // Exponential approach rates. Ground: quick in (~0.2s to 95%), slower out.
  accelGround: 15.0,
  decelGround: 9.0,
  accelAir: 2.4,             // air control is deliberately feeble
  decelAir: 0.22,

  gravity: 22.0,
  jumpSpeed: 7.0,            // ~1.1m apex, ~0.64s hang
  maxFall: 55,

  stepHeight: 0.45,
  snapDown: 0.50,            // how far the feet reach for ground when grounded
  snapAir: 0.05,
  maxSlope: 50 * DEG,
  slideAccel: 16,
  slopeSample: 0.40,
  cliffCutoff: 2.0,          // height jump treated as a wall, not a slope

  lookSens: 0.0022,
  dragSens: 0.0034,
  maxPitch: 1.5,

  bobY: 0.046,               // vertical amplitude at walk speed
  bobX: 0.036,               // lateral amplitude — the figure-of-eight
  bobRoll: 0.012,
  bobLambda: 9,

  stepWalk: 2.05,            // metres between footfalls
  stepRun: 2.60,
  stepCrouch: 1.50,

  landScale: 0.024,          // dip metres per m/s of impact speed
  landMax: 0.30,
  landK: 130,                // spring constant / damping of the neck
  landC: 14,

  fovBase: 70,
  fovRun: 76,
  fovLambda: 4.5,

  interactFacing: 0.15,      // cos of the "roughly in front" cone
  interactNear: 1.25,        // ...ignored when this close
});

const EPS = 1e-4;

export class Player {
  constructor({ camera, engine } = {}) {
    this.camera = camera || null;
    this.engine = engine || null;

    /** eye position — what main.js reads */
    this.position = new THREE.Vector3(0, TUNING.standEye, 0);
    /** eye position at the start of the previous update (walk-through test) */
    this.previousPosition = new THREE.Vector3(0, TUNING.standEye, 0);
    /** collision origin: centre of the capsule's bottom cap */
    this.feet = new THREE.Vector3(0, 0, 0);
    this.velocity = new THREE.Vector3();

    this.yaw = 0;
    this.pitch = 0;
    this.grounded = true;
    this.speed = 0;
    this.frozen = false;
    this.world = null;
    this.defaultSurface = 'concrete';
    this.surface = 'concrete';

    // posture
    this.crouching = false;
    this.eyeHeight = TUNING.standEye;
    this._physHeight = TUNING.standHeight;

    // camera feel state
    this.bobPhase = 0;
    this._bobWeight = 0;
    this._bobY = 0;
    this._bobX = 0;
    this._roll = 0;
    this._landOffset = 0;
    this._landVel = 0;
    this._fov = TUNING.fovBase;
    this._stepAccum = 0;
    this._noSnap = 0;
    this._steep = false;
    this._tgtX = 0;
    this._tgtZ = 0;
    this._moving = false;

    // ---- scratch (never allocate in update) ----
    this._fwd = new THREE.Vector3();
    this._right = new THREE.Vector3();
    this._wish = new THREE.Vector3();
    this._target = new THREE.Vector3();
    this._tmp = new THREE.Vector3();

    // ---- collider broadphase ----
    this._boxes = new Float32Array(0);
    this._boxCount = 0;
    this._cells = new Map();
    this._oversized = [];
    this._cellSize = 4;
    this._mark = new Int32Array(0);
    this._queryId = 0;
    this._cand = new Int32Array(512);
    this._candCount = 0;

    // ---- interactables (parallel arrays; Map iteration allocates) ----
    this._iaIndex = new Map();
    this._iaId = [];
    this._iaPos = [];
    this._iaRadius = [];
    this._iaLabel = [];
    this._nearId = undefined;   // undefined => never reported yet

    // ---- input ----
    this.keys = new Set();
    this.locked = false;
    this.pointerLockAvailable = true;
    this._dragging = false;
    this._lastX = 0;
    this._lastY = 0;
    this._wantJump = false;
    this._wantInteract = false;

    this._debug = {
      position: new THREE.Vector3(), velocity: new THREE.Vector3(),
      grounded: true, surface: 'concrete', speed: 0, yaw: 0, pitch: 0,
      eyeHeight: TUNING.standEye, crouching: false, steep: false, locked: false,
      nearId: null,
    };

    this.dom = (engine && engine.renderer && engine.renderer.domElement) ||
      document.querySelector('canvas') || document.body;

    if (this.camera) {
      this.camera.rotation.order = 'YXZ';
      this._fov = this.camera.fov || TUNING.fovBase;
    }

    this._bindInput();
    this._bindBus();
  }

  // ---------------------------------------------------------------- input --

  _bindInput() {
    this._onKeyDown = (e) => {
      if (e.repeat) return;
      this.keys.add(e.code);
      if (this.frozen) return;
      if (e.code === 'Space') { this._wantJump = true; e.preventDefault?.(); }
      if (e.code === 'KeyE') this._wantInteract = true;
    };
    this._onKeyUp = (e) => this.keys.delete(e.code);
    this._onBlur = () => { this.keys.clear(); this._dragging = false; };

    this._onMouseMove = (e) => {
      if (this.frozen) return;
      let dx = 0, dy = 0;
      if (this.locked) {
        dx = e.movementX || 0; dy = e.movementY || 0;
        this._look(dx * TUNING.lookSens, dy * TUNING.lookSens);
      } else if (this._dragging) {
        // Fallback path when pointer lock is refused or not yet engaged.
        dx = e.clientX - this._lastX; dy = e.clientY - this._lastY;
        this._lastX = e.clientX; this._lastY = e.clientY;
        this._look(dx * TUNING.dragSens, dy * TUNING.dragSens);
      }
    };
    this._onMouseDown = (e) => {
      if (e.button !== 0) return;
      this._dragging = true;
      this._lastX = e.clientX; this._lastY = e.clientY;
    };
    this._onMouseUp = () => { this._dragging = false; };
    this._onClick = () => { if (!this.locked && this.pointerLockAvailable) this.lock(); };

    this._onLockChange = () => {
      this.locked = document.pointerLockElement === this.dom;
      if (this.locked) { this.pointerLockAvailable = true; this._dragging = false; }
    };
    this._onLockError = () => {
      // The browser refused — stay playable on the drag fallback.
      this.pointerLockAvailable = false;
      this.locked = false;
    };

    addEventListener('keydown', this._onKeyDown);
    addEventListener('keyup', this._onKeyUp);
    addEventListener('blur', this._onBlur);
    addEventListener('mousemove', this._onMouseMove);
    addEventListener('mouseup', this._onMouseUp);
    this.dom.addEventListener('mousedown', this._onMouseDown);
    this.dom.addEventListener('click', this._onClick);
    document.addEventListener('pointerlockchange', this._onLockChange);
    document.addEventListener('pointerlockerror', this._onLockError);
  }

  _look(dyaw, dpitch) {
    this.yaw -= dyaw;
    if (this.yaw > Math.PI) this.yaw -= TAU; else if (this.yaw < -Math.PI) this.yaw += TAU;
    this.pitch = clamp(this.pitch - dpitch, -TUNING.maxPitch, TUNING.maxPitch);
  }

  _bindBus() {
    this._offRegister = bus.on('interact:register', (d) => this.registerInteractable(d));
    this._offClear = bus.on('interact:clear', (d) => this.clearInteractable(d && d.id));
  }

  lock() {
    const el = this.dom;
    if (!el || !el.requestPointerLock) { this.pointerLockAvailable = false; return; }
    try {
      const p = el.requestPointerLock();
      if (p && typeof p.catch === 'function') p.catch(() => { this.pointerLockAvailable = false; });
    } catch (_) {
      this.pointerLockAvailable = false;
    }
  }

  unlock() {
    this._dragging = false;
    if (document.exitPointerLock && document.pointerLockElement) document.exitPointerLock();
    this.locked = false;
  }

  setFrozen(b) {
    this.frozen = !!b;
    if (this.frozen) {
      this.keys.clear();
      this._dragging = false;
      this._wantJump = false;
      this._wantInteract = false;
      this.velocity.x = 0;
      this.velocity.z = 0;
    }
  }

  // --------------------------------------------------------- interactables --

  registerInteractable(d) {
    if (!d || d.id == null || !d.position) return;
    let i = this._iaIndex.get(d.id);
    if (i === undefined) {
      i = this._iaId.length;
      this._iaIndex.set(d.id, i);
      this._iaId.push(d.id);
      this._iaPos.push(new THREE.Vector3());
      this._iaRadius.push(3);
      this._iaLabel.push('');
    }
    this._iaPos[i].copy(d.position);
    this._iaRadius[i] = d.radius != null ? d.radius : 3;
    this._iaLabel[i] = d.label || '';
  }

  clearInteractable(id) {
    if (id == null) {
      this._iaIndex.clear();
      this._iaId.length = 0; this._iaPos.length = 0;
      this._iaRadius.length = 0; this._iaLabel.length = 0;
      this._setNear(null, null);
      return;
    }
    const i = this._iaIndex.get(id);
    if (i === undefined) return;
    const last = this._iaId.length - 1;
    if (i !== last) {
      this._iaId[i] = this._iaId[last];
      this._iaPos[i] = this._iaPos[last];
      this._iaRadius[i] = this._iaRadius[last];
      this._iaLabel[i] = this._iaLabel[last];
      this._iaIndex.set(this._iaId[i], i);
    }
    this._iaId.pop(); this._iaPos.pop(); this._iaRadius.pop(); this._iaLabel.pop();
    this._iaIndex.delete(id);
    if (this._nearId === id) this._setNear(null, null);
  }

  _setNear(id, label) {
    if (this._nearId === id) return;
    this._nearId = id;
    bus.emit('player:interactable', id == null ? { id: null, label: null } : { id, label });
  }

  _scanInteractables() {
    if (this.frozen) { this._setNear(null, null); return; }
    const fx = -Math.sin(this.yaw), fz = -Math.cos(this.yaw);
    let bestI = -1, bestD = Infinity;
    for (let i = 0; i < this._iaId.length; i++) {
      const p = this._iaPos[i];
      const dx = p.x - this.position.x;
      const dz = p.z - this.position.z;
      const dy = p.y - (this.position.y - this.eyeHeight);
      const r = this._iaRadius[i];
      const d2 = dx * dx + dz * dz + (Math.abs(dy) > 2.5 ? dy * dy : 0);
      if (d2 > r * r || d2 >= bestD) continue;
      const d = Math.sqrt(dx * dx + dz * dz);
      if (d > TUNING.interactNear) {
        const facing = (fx * dx + fz * dz) / (d || 1);
        if (facing < TUNING.interactFacing) continue;
      }
      bestD = d2; bestI = i;
    }
    if (bestI < 0) this._setNear(null, null);
    else this._setNear(this._iaId[bestI], this._iaLabel[bestI]);

    if (this._wantInteract) {
      this._wantInteract = false;
      if (this._nearId != null) bus.emit('player:interact', { id: this._nearId });
    }
  }

  // ---------------------------------------------------------------- world --

  enterWorld(world, spawn) {
    this.world = world || null;
    this.defaultSurface = world && world.id === 'facility' ? 'concrete'
      : world ? 'dirt' : 'concrete';
    this.surface = this.defaultSurface;
    this._buildBroadphase();

    const s = spawn || (world && world.spawn) || null;
    if (s && s.position) this.feet.copy(s.position);
    if (s && typeof s.yaw === 'number') this.yaw = s.yaw;
    this.pitch = 0;

    // Re-derive the ground so we never arrive already falling.
    const gy = this._terrainAt(this.feet.x, this.feet.z);
    if (Number.isFinite(gy) && Math.abs(gy - this.feet.y) < 6) this.feet.y = gy;

    this.velocity.set(0, 0, 0);
    this.grounded = true;
    this.crouching = false;
    this.eyeHeight = TUNING.standEye;
    this._physHeight = TUNING.standHeight;
    this._landOffset = 0; this._landVel = 0;
    this._bobY = 0; this._bobX = 0; this._roll = 0;
    this._bobWeight = 0; this.bobPhase = 0; this._stepAccum = 0;
    this._noSnap = 0; this._steep = false;
    this._fov = TUNING.fovBase;
    this._wantJump = false; this._wantInteract = false;

    this._composeEye();
    this.previousPosition.copy(this.position);
    this._applyCamera();
    this._nearId = undefined;   // force a fresh prompt report next frame
  }

  /** Re-read `world.colliders` (call if a world mutates its collision set). */
  refreshColliders() { this._buildBroadphase(); }

  _buildBroadphase() {
    const cols = (this.world && this.world.colliders) || [];
    const n = this._boxCount = cols.length;
    if (this._boxes.length < n * 6) this._boxes = new Float32Array(n * 6);
    if (this._mark.length < n) this._mark = new Int32Array(n);
    this._mark.fill(0);
    this._queryId = 0;
    this._cells.clear();
    this._oversized.length = 0;

    const B = this._boxes;
    const CS = this._cellSize;
    for (let i = 0; i < n; i++) {
      const c = cols[i];
      if (!c || !c.min || !c.max) { B[i * 6 + 4] = -1e9; B[i * 6 + 1] = -1e9; continue; }
      B[i * 6] = c.min.x; B[i * 6 + 1] = c.min.y; B[i * 6 + 2] = c.min.z;
      B[i * 6 + 3] = c.max.x; B[i * 6 + 4] = c.max.y; B[i * 6 + 5] = c.max.z;

      const x0 = Math.floor(c.min.x / CS), x1 = Math.floor(c.max.x / CS);
      const z0 = Math.floor(c.min.z / CS), z1 = Math.floor(c.max.z / CS);
      if ((x1 - x0 + 1) * (z1 - z0 + 1) > 96) { this._oversized.push(i); continue; }
      for (let cx = x0; cx <= x1; cx++) {
        for (let cz = z0; cz <= z1; cz++) {
          const key = cx * 8192 + cz;
          let arr = this._cells.get(key);
          if (!arr) { arr = []; this._cells.set(key, arr); }
          arr.push(i);
        }
      }
    }
  }

  /** Gather collider indices near (x,z) into _cand. Returns the count. */
  _query(x, z, r) {
    const id = ++this._queryId;
    const CS = this._cellSize;
    const cand = this._cand, mark = this._mark;
    let count = 0;
    const x0 = Math.floor((x - r) / CS), x1 = Math.floor((x + r) / CS);
    const z0 = Math.floor((z - r) / CS), z1 = Math.floor((z + r) / CS);
    for (let cx = x0; cx <= x1; cx++) {
      for (let cz = z0; cz <= z1; cz++) {
        const arr = this._cells.get(cx * 8192 + cz);
        if (!arr) continue;
        for (let j = 0; j < arr.length; j++) {
          const i = arr[j];
          if (mark[i] === id) continue;
          mark[i] = id;
          if (count < cand.length) cand[count++] = i;
        }
      }
    }
    for (let j = 0; j < this._oversized.length; j++) {
      const i = this._oversized[j];
      if (mark[i] === id) continue;
      mark[i] = id;
      if (count < cand.length) cand[count++] = i;
    }
    this._candCount = count;
    return count;
  }

  _terrainAt(x, z) {
    if (!this.world || !this.world.heightAt) return 0;
    const h = this.world.heightAt(x, z);
    return Number.isFinite(h) ? h : -1e5;
  }

  /** Highest walkable surface under the capsule: terrain or a collider top. */
  _groundAt(x, z, fromY) {
    let g = this._terrainAt(x, z);
    const r = TUNING.radius;
    const n = this._query(x, z, r);
    const B = this._boxes;
    const ceiling = fromY + TUNING.stepHeight + 0.02;
    for (let k = 0; k < n; k++) {
      const b = this._cand[k] * 6;
      if (x < B[b] - r || x > B[b + 3] + r || z < B[b + 2] - r || z > B[b + 5] + r) continue;
      const top = B[b + 4];
      if (top > ceiling) continue;
      if (top > g) g = top;
    }
    return g;
  }

  // ---------------------------------------------------------------- update --

  update(dt) {
    if (!Number.isFinite(dt)) dt = 0;
    dt = clamp(dt, 0, 0.1);

    // Exactly once per update, before anything moves.
    this.previousPosition.copy(this.position);

    const T = TUNING;
    const k = this.keys;
    const frozen = this.frozen;

    // ---- posture ------------------------------------------------------
    const wantCrouch = !frozen && (k.has('ControlLeft') || k.has('ControlRight') || k.has('KeyC'));
    if (!wantCrouch && this.crouching && this._blockedAbove()) {
      // no headroom — stay down
    } else this.crouching = wantCrouch;

    const eyeTarget = this.crouching ? T.crouchEye : T.standEye;
    const hTarget = this.crouching ? T.crouchHeight : T.standHeight;
    this.eyeHeight = damp(this.eyeHeight, eyeTarget, T.crouchLambda, dt);
    this._physHeight = damp(this._physHeight, hTarget, T.crouchLambda, dt);

    // ---- wish direction ----------------------------------------------
    const sy = Math.sin(this.yaw), cy = Math.cos(this.yaw);
    this._fwd.set(-sy, 0, -cy);
    this._right.set(cy, 0, -sy);

    let fwdIn = 0, sideIn = 0;
    if (!frozen) {
      if (k.has('KeyW') || k.has('ArrowUp')) fwdIn += 1;
      if (k.has('KeyS') || k.has('ArrowDown')) fwdIn -= 1;
      if (k.has('KeyD') || k.has('ArrowRight')) sideIn += 1;
      if (k.has('KeyA') || k.has('ArrowLeft')) sideIn -= 1;
    }
    const running = !frozen && !this.crouching &&
      (k.has('ShiftLeft') || k.has('ShiftRight')) && fwdIn > 0;

    let base = this.crouching ? T.crouchSpeed : running ? T.runSpeed : T.walkSpeed;
    if (fwdIn < 0) base *= T.backMul;
    if (fwdIn === 0 && sideIn !== 0) base *= T.strafeMul;

    this._wish.set(0, 0, 0);
    if (fwdIn || sideIn) {
      this._wish.addScaledVector(this._fwd, fwdIn);
      this._wish.addScaledVector(this._right, sideIn);
      const len = Math.hypot(this._wish.x, this._wish.z) || 1;
      this._wish.x /= len; this._wish.z /= len;
    }

    // ---- physics, substepped so a slow frame can't tunnel a wall --------
    const control = (this._steep && this.grounded) ? 0.28 : 1;
    this._tgtX = this._wish.x * base * control;
    this._tgtZ = this._wish.z * base * control;
    this._moving = this._wish.x !== 0 || this._wish.z !== 0;

    const steps = dt > 0.021 ? Math.min(4, Math.ceil(dt / 0.021)) : 1;
    const sub = dt / steps;
    for (let s = 0; s < steps; s++) this._step(sub);

    this.speed = Math.hypot(this.velocity.x, this.velocity.z);
    this.surface = this._surfaceAt(this.feet.x, this.feet.z);

    // ---- camera feel ----------------------------------------------------
    this._updateBob(dt);
    this._updateLanding(dt);
    this._updateFov(dt, running);
    this._composeEye();
    this._applyCamera();
    this._scanInteractables();
  }

  /** One physics substep: accelerate, fall, integrate, resolve, find ground. */
  _step(dt) {
    const T = TUNING;
    const vel = this.velocity;
    const f = this.feet;

    let lambda;
    if (this.grounded) lambda = this._moving ? T.accelGround : T.decelGround;
    else lambda = this._moving ? T.accelAir : T.decelAir;
    vel.x = damp(vel.x, this._tgtX, lambda, dt);
    vel.z = damp(vel.z, this._tgtZ, lambda, dt);
    if (!this._moving && this.grounded && Math.hypot(vel.x, vel.z) < 0.05) { vel.x = 0; vel.z = 0; }

    if (this._wantJump) {
      this._wantJump = false;
      if (this.grounded && !this.crouching && !this._steep) {
        vel.y = T.jumpSpeed;
        this.grounded = false;
        this._noSnap = 0.12;
      }
    }
    if (!this.grounded) {
      vel.y -= T.gravity * dt;
      if (vel.y < -T.maxFall) vel.y = -T.maxFall;
    }
    if (this._noSnap > 0) this._noSnap -= dt;

    this._applySlope(dt);

    const oldX = f.x, oldZ = f.z;
    f.x += vel.x * dt;
    f.z += vel.z * dt;
    f.y += vel.y * dt;

    // Captured before resolution, which may zero either.
    const wasGrounded = this.grounded;
    const impact = vel.y;

    this._resolveBoxes();

    // A terrain rise taller than a step is a wall: give back the move on the
    // offending axis so the player slides along it instead of teleporting up.
    const movedH = f.x !== oldX || f.z !== oldZ;
    let gy = this._groundAt(f.x, f.z, f.y);
    if (movedH && gy - f.y > T.stepHeight + EPS) {
      const newX = f.x;
      f.x = oldX;
      let g2 = this._groundAt(f.x, f.z, f.y);
      if (g2 - f.y > T.stepHeight + EPS) {
        f.x = newX; f.z = oldZ;
        g2 = this._groundAt(f.x, f.z, f.y);
        if (g2 - f.y > T.stepHeight + EPS) {
          f.x = oldX; vel.x = 0; vel.z = 0;
          g2 = this._groundAt(f.x, f.z, f.y);
        } else vel.z = 0;
      } else vel.x = 0;
      gy = g2;
    }

    const landedOnBox = !wasGrounded && this.grounded;
    if (landedOnBox) this._land(impact);
    const reach = (wasGrounded && this._noSnap <= 0) ? T.snapDown : T.snapAir;
    if (f.y <= gy + reach && vel.y <= 0.001) {
      f.y = gy;
      if (!wasGrounded && !landedOnBox) this._land(impact);
      this.grounded = true;
      vel.y = 0;
    } else if (f.y < gy) {
      // hard floor — never below the world
      f.y = gy;
      if (!wasGrounded && !landedOnBox) this._land(impact);
      this.grounded = true;
      vel.y = 0;
    } else if (!landedOnBox) {
      this.grounded = false;
    }
  }

  _surfaceAt(x, z) {
    const w = this.world;
    if (w && typeof w.surfaceAt === 'function') {
      const s = w.surfaceAt(x, z);
      if (s) return s;
    }
    return this.defaultSurface;
  }

  /** Slope from two heightAt gradients; too steep and we slide back down. */
  _applySlope(dt) {
    const T = TUNING, f = this.feet;
    if (!this.grounded || !this.world || !this.world.heightAt) { this._steep = false; return; }
    const s = T.slopeSample;
    const hxp = this._terrainAt(f.x + s, f.z), hxm = this._terrainAt(f.x - s, f.z);
    const hzp = this._terrainAt(f.x, f.z + s), hzm = this._terrainAt(f.x, f.z - s);
    let gx = (hxp - hxm) / (2 * s);
    let gz = (hzp - hzm) / (2 * s);
    // Discontinuities (pit lips, wall tops) are cliffs, not slopes.
    if (Math.abs(hxp - hxm) > T.cliffCutoff) gx = 0;
    if (Math.abs(hzp - hzm) > T.cliffCutoff) gz = 0;
    const g = Math.hypot(gx, gz);
    const angle = Math.atan(g);
    this._steep = angle > T.maxSlope;
    if (!this._steep || g < 1e-4) return;
    const over = clamp((angle - T.maxSlope) / (Math.PI / 2 - T.maxSlope), 0, 1);
    const a = T.slideAccel * (0.35 + 0.65 * over) * dt;
    this.velocity.x -= (gx / g) * a;
    this.velocity.z -= (gz / g) * a;
  }

  /** Capsule vs AABB, least-penetration axis, a few passes so corners clear. */
  _resolveBoxes() {
    if (!this._boxCount) return;
    const T = TUNING, f = this.feet, B = this._boxes;
    const r = T.radius;
    for (let iter = 0; iter < 4; iter++) {
      const h = this._physHeight;
      const n = this._query(f.x, f.z, r + 0.02);
      let hits = 0;
      for (let ci = 0; ci < n; ci++) {
        const b = this._cand[ci] * 6;
        const minX = B[b], minY = B[b + 1], minZ = B[b + 2];
        const maxX = B[b + 3], maxY = B[b + 4], maxZ = B[b + 5];
        const y0 = f.y, y1 = f.y + h;
        if (y1 <= minY + EPS || y0 >= maxY - EPS) continue;
        const pxPos = maxX + r - f.x;      // push toward +x
        const pxNeg = f.x - (minX - r);    // push toward -x
        if (pxPos <= 0 || pxNeg <= 0) continue;
        const pzPos = maxZ + r - f.z;
        const pzNeg = f.z - (minZ - r);
        if (pzPos <= 0 || pzNeg <= 0) continue;

        const px = Math.min(pxPos, pxNeg);
        const pz = Math.min(pzPos, pzNeg);
        const pUp = maxY - y0;             // stand on top
        const pDown = y1 - minY;           // duck back under
        const py = Math.min(pUp, pDown);
        hits++;

        if (py <= px && py <= pz) {
          if (pUp <= pDown) {
            f.y = maxY;
            if (this.velocity.y < 0) this.velocity.y = 0;
            this.grounded = true;
          } else {
            f.y = minY - h;
            if (this.velocity.y > 0) this.velocity.y = 0;
          }
          continue;
        }

        // Horizontal block — but a low lip is a step, not a wall.
        const rise = maxY - f.y;
        if (rise > EPS && rise <= T.stepHeight && this._headroomAt(f.x, f.z, maxY + 0.002)) {
          f.y = maxY + 0.002;
          if (this.velocity.y < 0) this.velocity.y = 0;
          this.grounded = true;
          continue;
        }

        if (px <= pz) {
          if (pxPos < pxNeg) { f.x += pxPos; if (this.velocity.x < 0) this.velocity.x = 0; }
          else { f.x -= pxNeg; if (this.velocity.x > 0) this.velocity.x = 0; }
        } else {
          if (pzPos < pzNeg) { f.z += pzPos; if (this.velocity.z < 0) this.velocity.z = 0; }
          else { f.z -= pzNeg; if (this.velocity.z > 0) this.velocity.z = 0; }
        }
      }
      if (!hits) break;
    }
  }

  /** Is the capsule clear if the feet were placed at y? */
  _headroomAt(x, z, y) {
    const T = TUNING, B = this._boxes, r = T.radius;
    const n = this._query(x, z, r);
    const top = y + this._physHeight;
    for (let ci = 0; ci < n; ci++) {
      const b = this._cand[ci] * 6;
      if (x < B[b] - r || x > B[b + 3] + r || z < B[b + 2] - r || z > B[b + 5] + r) continue;
      if (B[b + 1] < top - 0.02 && B[b + 4] > y + 0.05) return false;
    }
    return true;
  }

  /** True if standing up would clip a ceiling. */
  _blockedAbove() {
    if (!this._boxCount) return false;
    const T = TUNING, B = this._boxes, r = T.radius, f = this.feet;
    const n = this._query(f.x, f.z, r);
    const head = f.y + T.standHeight;
    for (let ci = 0; ci < n; ci++) {
      const b = this._cand[ci] * 6;
      if (f.x < B[b] - r || f.x > B[b + 3] + r || f.z < B[b + 2] - r || f.z > B[b + 5] + r) continue;
      if (B[b + 1] < head - 0.02 && B[b + 4] > f.y + T.crouchHeight) return true;
    }
    return false;
  }

  // ------------------------------------------------------------ camera feel --

  _land(impactVy) {
    const T = TUNING;
    const fall = Math.max(0, -impactVy);
    if (fall < 0.6) return;
    const dip = Math.min(fall * T.landScale, T.landMax);
    this._landVel -= dip * 13;
    this._stepAccum = 0;
    if (fall > 2.2) bus.emit('player:footstep', { surface: this.surface, landing: true });
  }

  _updateLanding(dt) {
    const T = TUNING;
    // Damped spring back to neutral — fast dip, soft recovery.
    this._landVel += (-T.landK * this._landOffset - T.landC * this._landVel) * dt;
    this._landOffset += this._landVel * dt;
    if (Math.abs(this._landOffset) < 1e-4 && Math.abs(this._landVel) < 1e-3) {
      this._landOffset = 0; this._landVel = 0;
    }
  }

  _updateBob(dt) {
    const T = TUNING;
    const sp = this.speed;
    const active = this.grounded && sp > 0.55 && !this._steep;
    this._bobWeight = damp(this._bobWeight, active ? 1 : 0, T.bobLambda, dt);

    const stride = this.crouching ? T.stepCrouch : sp > T.walkSpeed * 1.15 ? T.stepRun : T.stepWalk;
    if (active) {
      const dist = sp * dt;
      // Phase runs over a full two-step gait cycle.
      this.bobPhase += (dist / (stride * 2)) * TAU;
      if (this.bobPhase > TAU) this.bobPhase -= TAU;

      this._stepAccum += dist;
      if (this._stepAccum >= stride) {
        this._stepAccum -= stride;
        bus.emit('player:footstep', { surface: this.surface, running: sp > T.walkSpeed * 1.15 });
      }
    }

    const scale = clamp(sp / T.walkSpeed, 0, 1.6) * this._bobWeight;
    const p = this.bobPhase;
    this._bobY = Math.cos(p * 2) * T.bobY * scale;
    this._bobX = Math.sin(p) * T.bobX * scale;
    this._roll = Math.sin(p) * T.bobRoll * scale;
  }

  _updateFov(dt, running) {
    const T = TUNING;
    if (!this.camera) return;
    const over = clamp((this.speed - T.walkSpeed) / (T.runSpeed - T.walkSpeed), 0, 1);
    const want = T.fovBase + (T.fovRun - T.fovBase) * (running ? over : over * 0.5);
    this._fov = damp(this._fov, want, T.fovLambda, dt);
    if (Math.abs(this._fov - this.camera.fov) > 0.01) {
      this.camera.fov = this._fov;
      this.camera.updateProjectionMatrix();
    }
  }

  _composeEye() {
    const f = this.feet;
    this.position.set(f.x, f.y + this.eyeHeight + this._bobY + this._landOffset, f.z);
    this.position.x += this._right.x * this._bobX;
    this.position.z += this._right.z * this._bobX;
  }

  _applyCamera() {
    if (!this.camera) return;
    this.camera.position.copy(this.position);
    this.camera.rotation.set(this.pitch, this.yaw, this._roll, 'YXZ');
  }

  // ----------------------------------------------------------------- misc --

  getDebugInfo() {
    const d = this._debug;
    d.position.copy(this.position);
    d.velocity.copy(this.velocity);
    d.grounded = this.grounded;
    d.surface = this.surface;
    d.speed = this.speed;
    d.yaw = this.yaw;
    d.pitch = this.pitch;
    d.eyeHeight = this.eyeHeight;
    d.crouching = this.crouching;
    d.steep = this._steep;
    d.locked = this.locked;
    d.nearId = this._nearId == null ? null : this._nearId;
    return d;
  }

  dispose() {
    removeEventListener('keydown', this._onKeyDown);
    removeEventListener('keyup', this._onKeyUp);
    removeEventListener('blur', this._onBlur);
    removeEventListener('mousemove', this._onMouseMove);
    removeEventListener('mouseup', this._onMouseUp);
    if (this.dom) {
      this.dom.removeEventListener('mousedown', this._onMouseDown);
      this.dom.removeEventListener('click', this._onClick);
    }
    document.removeEventListener('pointerlockchange', this._onLockChange);
    document.removeEventListener('pointerlockerror', this._onLockError);
    if (this._offRegister) this._offRegister();
    if (this._offClear) this._offClear();
    this.unlock();
    this.keys.clear();
    this._cells.clear();
    this._oversized.length = 0;
    this._iaIndex.clear();
    this._iaId.length = 0; this._iaPos.length = 0;
    this._iaRadius.length = 0; this._iaLabel.length = 0;
    this.world = null;
  }
}
