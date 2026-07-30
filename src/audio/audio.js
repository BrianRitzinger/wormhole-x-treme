// Wormhole X-Treme — audio engine.
//
// Everything you hear is synthesised at runtime: oscillators, noise buffers we
// fill ourselves, biquads, waveshapers, and convolution against impulse
// responses we generate. Nothing is fetched, decoded or embedded.
//
// Signal flow
//
//   voice ─┬─────────────────────────► sub-bus ─┐
//          └─ send ─► [space HP ► convolver] ───┤
//                                     return ───┴─► master ─► limiter ─► out
//
// Sub-buses (sfx / ui / ambience) exist so relative levels can be balanced in
// one place. The convolver is the room: `setSpace('chamber')` for the facility,
// `setSpace('outdoor')` for an alien surface.
//
// Every public method is safe to call when audio is unavailable or before the
// browser has granted an AudioContext — they all degrade to silent no-ops, and
// `play()` always returns a handle.

import { bus } from '../core/bus.js';
import { makeRNG } from '../core/rng.js';
import { impulseResponse, VoiceBuilder } from './dsp.js';
import { SOUNDS, SOUND_KEYS } from './sounds.js';
import { AMBIENCES, AMBIENCE_KEYS } from './ambience.js';

/** Returned whenever we cannot actually make a sound. */
const NOOP = Object.freeze({ stop() {}, name: null, silent: true });

/** Bus balance. Ambience sits well back; UI is quiet and close. */
const BUS_LEVELS = { sfx: 0.95, ui: 0.55, ambience: 0.34 };
const MASTER_LEVEL = 0.8;

/** How much of the generated room we hear back, per space. */
const SPACE_RETURN = { chamber: 0.85, outdoor: 0.30 };

/** Player surface names → our three footstep recipes. */
const SURFACE_MAP = {
  metal: 'footstep_metal', grate: 'footstep_metal', steel: 'footstep_metal',
  catwalk: 'footstep_metal', ramp: 'footstep_metal',
  concrete: 'footstep_concrete', stone: 'footstep_concrete', rock: 'footstep_concrete',
  floor: 'footstep_concrete', tile: 'footstep_concrete',
  dirt: 'footstep_dirt', sand: 'footstep_dirt', grass: 'footstep_dirt',
  gravel: 'footstep_dirt', regolith: 'footstep_dirt', snow: 'footstep_dirt',
  ash: 'footstep_dirt', moss: 'footstep_dirt',
};

export class AudioEngine {
  /** @param {{context?: BaseAudioContext, autoResume?: boolean}} [opts] */
  constructor(opts = {}) {
    this.available = false;
    this.ctx = null;
    this.master = null;
    this.buses = null;
    this.muted = false;

    this._opts = opts;
    this._ownsContext = false;
    this._offline = false;
    this._failed = false;
    this._seq = 0;
    this._active = new Set();
    this._timers = new Set();
    this._layer = null;        // active ambience layer
    this._layerKey = null;
    this._space = 'chamber';
    this._camera = null;
    this._raf = 0;
    this._gesture = null;
    this._unsub = [];

    // Footsteps come straight off the bus — main.js only forwards `audio:play`.
    this._unsub.push(bus.on('player:footstep', (e) => this._footstep(e || {})));

    if (opts.context) this._ensure();
    else if (opts.autoResume !== false) this._bindGesture();
  }

  // -- lifecycle -----------------------------------------------------------

  /**
   * Create (once) and un-suspend the context. Safe to call repeatedly, from
   * anywhere; browsers that block audio until a gesture simply leave it
   * suspended and we try again on the next call.
   */
  async resume() {
    if (!this._ensure()) return;
    if (this._offline) return;
    if (this.ctx.state !== 'suspended') return;
    try {
      // A gesture-blocked context returns a promise that never settles until
      // the user finally clicks, so we must not simply await it — callers
      // (including boot code) would hang forever.
      const p = Promise.resolve(this.ctx.resume()).catch(() => {});
      await Promise.race([p, new Promise((r) => {
        const id = setTimeout(() => { this._timers.delete(id); r(); }, 250);
        this._timers.add(id);
      })]);
    } catch (e) { /* still gesture-locked; harmless */ }
  }

  /** Lazily build the context and bus. Returns false if audio is impossible. */
  _ensure() {
    if (this.available) return true;
    if (this._failed) return false;
    try {
      let ctx = this._opts.context;
      if (!ctx) {
        const g = typeof globalThis !== 'undefined' ? globalThis : {};
        const AC = g.AudioContext || g.webkitAudioContext;
        if (!AC) { this._failed = true; return false; }
        ctx = new AC({ latencyHint: 'interactive' });
        this._ownsContext = true;
      }
      this.ctx = ctx;
      this._offline = typeof ctx.startRendering === 'function';
      this._buildBus();
      this.available = true;
      return true;
    } catch (err) {
      this._failed = true;
      this.available = false;
      if (typeof console !== 'undefined') console.warn('[audio] disabled:', err && err.message);
      return false;
    }
  }

  _buildBus() {
    const ctx = this.ctx;

    // Gentle catch-all limiter so a chevron lock landing on top of a horizon
    // burst cannot clip the output.
    const limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -7;
    limiter.knee.value = 6;
    limiter.ratio.value = 12;
    limiter.attack.value = 0.004;
    limiter.release.value = 0.22;
    limiter.connect(ctx.destination);
    this.limiter = limiter;

    const master = ctx.createGain();
    master.gain.value = MASTER_LEVEL;
    master.connect(limiter);
    this.master = master;

    this.buses = {};
    for (const [name, level] of Object.entries(BUS_LEVELS)) {
      const g = ctx.createGain();
      g.gain.value = level;
      g.connect(master);
      this.buses[name] = g;
    }

    // The room. Sends arrive at spaceIn; sub-bass is kept out of the tail so
    // big low sounds stay tight.
    const spaceIn = ctx.createBiquadFilter();
    spaceIn.type = 'highpass';
    spaceIn.frequency.value = 190;
    const conv = ctx.createConvolver();
    conv.normalize = true;
    conv.buffer = impulseResponse(ctx, this._space);
    const ret = ctx.createGain();
    ret.gain.value = SPACE_RETURN[this._space];
    spaceIn.connect(conv);
    conv.connect(ret);
    ret.connect(master);
    this.spaceIn = spaceIn;
    this.convolver = conv;
    this.spaceReturn = ret;
  }

  _bindGesture() {
    if (this._gesture || typeof window === 'undefined' || !window.addEventListener) return;
    const fire = () => { this.resume(); };
    const events = ['pointerdown', 'mousedown', 'touchstart', 'keydown'];
    for (const e of events) window.addEventListener(e, fire, { passive: true });
    this._gesture = () => { for (const e of events) window.removeEventListener(e, fire); };
  }

  // -- playback ------------------------------------------------------------

  /**
   * Play a sound by key. Always returns a handle with `stop()`.
   * opts: { gain, wet, delay, bus, loop, index, rate, fade, duration, dest }
   */
  play(name, opts = {}) {
    if (!this._ensure()) return NOOP;
    const def = SOUNDS[name];
    if (!def) {
      if (typeof console !== 'undefined') console.warn('[audio] unknown sound:', name);
      return NOOP;
    }
    return this._spawn(name, def, opts, null);
  }

  /**
   * Positional variant — attenuates with distance from the listener camera.
   * Falls back to a plain non-positional voice if no listener is set.
   */
  playAt(name, position, opts = {}) {
    if (!this._ensure()) return NOOP;
    const def = SOUNDS[name];
    if (!def) return NOOP;
    const p = position && this._camera ? position : null;
    return this._spawn(name, def, opts, p);
  }

  _spawn(name, def, opts, position) {
    const ctx = this.ctx;
    const t0 = ctx.currentTime + (opts.delay || 0);
    const dest = opts.dest || this.buses[opts.bus || def.bus || 'sfx'] || this.buses.sfx;

    const voice = ctx.createGain();
    voice.gain.value = Math.max(0, (def.gain != null ? def.gain : 0.8) * (opts.gain != null ? opts.gain : 1));

    let panner = null;
    if (position) {
      panner = this._makePanner(position, opts);
      voice.connect(panner);
      panner.connect(dest);
    } else {
      voice.connect(dest);
    }

    let send = null;
    const wet = opts.wet != null ? opts.wet : (def.wet != null ? def.wet : 0.15);
    if (wet > 0 && this.spaceIn) {
      send = ctx.createGain();
      send.gain.value = wet;
      voice.connect(send);
      send.connect(this.spaceIn);
    }

    // Seeded per call: repeated chevrons and footsteps vary but stay
    // reproducible for a given session order.
    const rng = makeRNG(`${name}:${this._seq++}`);
    const v = new VoiceBuilder(ctx, voice, t0, rng);
    try {
      def.build(v, opts);
      v.start();
    } catch (err) {
      if (typeof console !== 'undefined') console.warn(`[audio] "${name}" failed to build:`, err);
      v.teardown();
      try { voice.disconnect(); send && send.disconnect(); panner && panner.disconnect(); } catch (e) { /* */ }
      return NOOP;
    }

    if (opts.fadeIn > 0) {
      const target = voice.gain.value;
      voice.gain.setValueAtTime(0.0001, t0);
      voice.gain.exponentialRampToValueAtTime(Math.max(0.0001, target), t0 + opts.fadeIn);
    }

    const handle = { name, sustained: v.end === null, stopped: false, stop: null };
    let torn = false;
    const teardown = () => {
      if (torn) return;
      torn = true;
      v.teardown();
      try { voice.disconnect(); } catch (e) { /* */ }
      try { send && send.disconnect(); } catch (e) { /* */ }
      try { panner && panner.disconnect(); } catch (e) { /* */ }
      this._active.delete(handle);
    };

    const endAt = v.end === null ? null : t0 + v.end + 0.12;
    const sentinel = this._sentinel(voice, t0, endAt, teardown);

    handle.stop = (fade) => {
      if (handle.stopped) return;
      handle.stopped = true;
      const f = fade != null ? fade : (def.fade != null ? def.fade : 0.06);
      const when = Math.max(ctx.currentTime, t0);
      const done = v.stopAt(when, f);
      try { sentinel.stop(done + 0.02); } catch (e) { teardown(); }
    };

    this._active.add(handle);
    return handle;
  }

  /**
   * A silent source that spans the voice's life purely so we get an `onended`
   * to free the graph with. Without this, long sessions leak nodes.
   */
  _sentinel(dest, t0, stopAt, onended) {
    const ctx = this.ctx;
    let node;
    if (ctx.createConstantSource) {
      node = ctx.createConstantSource();
      node.offset.value = 0;
    } else {
      node = ctx.createBufferSource();
      node.buffer = ctx.createBuffer(1, 128, ctx.sampleRate);
      node.loop = true;
    }
    node.connect(dest);
    node.onended = () => {
      try { node.disconnect(); } catch (e) { /* */ }
      onended();
    };
    try {
      node.start(t0);
      if (stopAt != null) node.stop(stopAt);
    } catch (e) { /* */ }
    return node;
  }

  /** Stop every active voice (ambience included). */
  stopAll(fade = 0.2) {
    for (const h of Array.from(this._active)) { try { h.stop(fade); } catch (e) { /* */ } }
    this._clearLayer(fade);
  }

  // -- ambience ------------------------------------------------------------

  /**
   * Crossfade to an ambient bed. Passing null/unknown fades to silence.
   * Never hard-cuts: the outgoing bed rides down over `fade` seconds while the
   * incoming one rides up.
   */
  setAmbience(key, opts = {}) {
    if (!this._ensure()) return;
    if (key === this._layerKey) return;
    const fade = opts.fade != null ? opts.fade : 1.5;

    if (this._layer) this._fadeOutLayer(this._layer, fade);
    this._layerKey = key || null;
    this._layer = null;

    const def = key && AMBIENCES[key];
    if (!def) return;

    const ctx = this.ctx;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(
      Math.max(0.0001, (def.gain != null ? def.gain : 0.9) * (opts.gain != null ? opts.gain : 1)),
      ctx.currentTime + fade
    );
    gain.connect(this.buses.ambience);

    const layer = { key, gain, def, rng: makeRNG('amb:' + key), timers: new Set(), dead: false, handles: new Set() };
    const h = this._spawn('amb:' + key, { bus: 'ambience', gain: 1, wet: def.wet, fade: 0.6, build: def.build },
      { dest: gain });
    layer.handles.add(h);
    for (const ev of def.events || []) this._scheduleEvent(layer, ev);
    this._layer = layer;
  }

  /** Random sporadic ambience events (clanks, drips, calls). Realtime only. */
  _scheduleEvent(layer, ev) {
    if (this._offline || typeof setTimeout !== 'function') return;
    const wait = (ev.min + (ev.max - ev.min) * layer.rng()) * 1000;
    const id = setTimeout(() => {
      this._timers.delete(id);
      layer.timers.delete(id);
      if (layer.dead || !this.available) return;
      const h = this._spawn(`amb:${layer.key}:ev`,
        { bus: 'ambience', gain: 1, wet: ev.wet != null ? ev.wet : 0.7, build: ev.fire },
        { dest: layer.gain });
      layer.handles.add(h);
      this._scheduleEvent(layer, ev);
    }, wait);
    this._timers.add(id);
    layer.timers.add(id);
  }

  _fadeOutLayer(layer, fade) {
    layer.dead = true;
    for (const id of layer.timers) { clearTimeout(id); this._timers.delete(id); }
    layer.timers.clear();
    const ctx = this.ctx;
    const now = ctx.currentTime;
    try {
      layer.gain.gain.cancelScheduledValues(now);
      layer.gain.gain.setValueAtTime(Math.max(0.0001, layer.gain.gain.value), now);
      layer.gain.gain.exponentialRampToValueAtTime(0.0001, now + fade);
    } catch (e) { /* */ }
    const finish = () => {
      for (const h of layer.handles) { try { h.stop(0.05); } catch (e) { /* */ } }
      layer.handles.clear();
      try { layer.gain.disconnect(); } catch (e) { /* */ }
    };
    if (this._offline || typeof setTimeout !== 'function') finish();
    else {
      const id = setTimeout(() => { this._timers.delete(id); finish(); }, (fade + 0.15) * 1000);
      this._timers.add(id);
    }
  }

  _clearLayer(fade = 0.3) {
    if (this._layer) this._fadeOutLayer(this._layer, fade);
    this._layer = null;
    this._layerKey = null;
  }

  // -- space / listener ----------------------------------------------------

  /** Swap the convolution room. 'chamber' underground, 'outdoor' offworld. */
  setSpace(kind) {
    if (!this._ensure()) return;
    if (kind !== 'chamber' && kind !== 'outdoor') return;
    if (kind === this._space) return;
    this._space = kind;
    const ctx = this.ctx;
    const now = ctx.currentTime;
    const target = SPACE_RETURN[kind];
    const swap = () => {
      try { this.convolver.buffer = impulseResponse(ctx, kind); } catch (e) { /* */ }
      try {
        this.spaceReturn.gain.cancelScheduledValues(ctx.currentTime);
        this.spaceReturn.gain.setValueAtTime(0.0001, ctx.currentTime);
        this.spaceReturn.gain.exponentialRampToValueAtTime(target, ctx.currentTime + 0.25);
      } catch (e) { /* */ }
    };
    if (this._offline || typeof setTimeout !== 'function') {
      this.convolver.buffer = impulseResponse(ctx, kind);
      this.spaceReturn.gain.value = target;
      return;
    }
    // duck the tail before swapping so the change doesn't click
    try {
      this.spaceReturn.gain.cancelScheduledValues(now);
      this.spaceReturn.gain.setValueAtTime(Math.max(0.0001, this.spaceReturn.gain.value), now);
      this.spaceReturn.gain.exponentialRampToValueAtTime(0.0001, now + 0.2);
    } catch (e) { /* */ }
    const id = setTimeout(() => { this._timers.delete(id); swap(); }, 240);
    this._timers.add(id);
  }

  get space() { return this._space; }

  /**
   * Drive the WebAudio listener from a THREE camera so `playAt()` sources
   * attenuate and pan correctly. Pass null to detach.
   */
  setListener(camera) {
    if (!this._ensure()) return;
    this._camera = camera || null;
    if (!camera) {
      if (this._raf && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(this._raf);
      this._raf = 0;
      return;
    }
    this._updateListener();
    if (this._offline || typeof requestAnimationFrame !== 'function' || this._raf) return;
    const tick = () => {
      if (!this._camera || !this.available) { this._raf = 0; return; }
      this._updateListener();
      this._raf = requestAnimationFrame(tick);
    };
    this._raf = requestAnimationFrame(tick);
  }

  _updateListener() {
    const cam = this._camera;
    if (!cam || !this.ctx) return;
    const m = cam.matrixWorld && cam.matrixWorld.elements;
    if (!m) return;
    const l = this.ctx.listener;
    const px = m[12], py = m[13], pz = m[14];
    // three's camera looks down -Z of its own basis
    const fx = -m[8], fy = -m[9], fz = -m[10];
    const ux = m[4], uy = m[5], uz = m[6];
    if (l.positionX) {
      l.positionX.value = px; l.positionY.value = py; l.positionZ.value = pz;
      l.forwardX.value = fx; l.forwardY.value = fy; l.forwardZ.value = fz;
      l.upX.value = ux; l.upY.value = uy; l.upZ.value = uz;
    } else if (l.setPosition) {
      l.setPosition(px, py, pz);
      l.setOrientation(fx, fy, fz, ux, uy, uz);
    }
  }

  _makePanner(position, opts) {
    const p = this.ctx.createPanner();
    p.panningModel = 'equalpower';   // cheap and never phasey on speakers
    p.distanceModel = 'inverse';
    p.refDistance = opts.refDistance != null ? opts.refDistance : 4;
    p.maxDistance = opts.maxDistance != null ? opts.maxDistance : 140;
    p.rolloffFactor = opts.rolloff != null ? opts.rolloff : 1.1;
    const x = position.x || 0, y = position.y || 0, z = position.z || 0;
    if (p.positionX) { p.positionX.value = x; p.positionY.value = y; p.positionZ.value = z; }
    else if (p.setPosition) p.setPosition(x, y, z);
    return p;
  }

  // -- mute / level --------------------------------------------------------

  setMuted(b) {
    this.muted = !!b;
    if (!this.available) return;
    const g = this.master.gain;
    const now = this.ctx.currentTime;
    try {
      g.cancelScheduledValues(now);
      g.setValueAtTime(Math.max(0.0001, g.value), now);
      g.exponentialRampToValueAtTime(this.muted ? 0.0001 : MASTER_LEVEL, now + 0.12);
      if (!this.muted) g.setValueAtTime(MASTER_LEVEL, now + 0.13);
    } catch (e) { /* */ }
  }

  toggleMute() { this.setMuted(!this.muted); return this.muted; }

  /** Master trim, 0..1, independent of mute. */
  setVolume(v) {
    if (!this.available || this.muted) return;
    try { this.master.gain.value = Math.max(0, Math.min(1.5, v)); } catch (e) { /* */ }
  }

  // -- bus wiring ----------------------------------------------------------

  _footstep(e) {
    const key = SURFACE_MAP[String(e.surface || '').toLowerCase()] || 'footstep_concrete';
    this.play(key, { gain: e.gain != null ? e.gain : 1 });
  }

  // -- teardown ------------------------------------------------------------

  dispose() {
    for (const off of this._unsub) { try { off(); } catch (e) { /* */ } }
    this._unsub.length = 0;
    if (this._gesture) { this._gesture(); this._gesture = null; }
    if (this._raf && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(this._raf);
    this._raf = 0;
    this._camera = null;
    for (const id of this._timers) clearTimeout(id);
    this._timers.clear();
    if (this.available) {
      for (const h of Array.from(this._active)) { try { h.stop(0.02); } catch (e) { /* */ } }
      this._clearLayer(0.02);
    }
    this._active.clear();
    if (this._ownsContext && this.ctx) { try { this.ctx.close(); } catch (e) { /* */ } }
    this.ctx = null;
    this.master = null;
    this.buses = null;
    this.available = false;
  }

  // -- introspection (used by the preview and the self-test) ---------------

  static get soundKeys() { return SOUND_KEYS.slice(); }
  static get ambienceKeys() { return AMBIENCE_KEYS.slice(); }
}

export { SOUND_KEYS, AMBIENCE_KEYS };
