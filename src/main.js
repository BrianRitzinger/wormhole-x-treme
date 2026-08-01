// Wormhole X-Treme — entry point and game flow orchestration.
//
// Owns the phase machine and the hand-offs between subsystems. Every
// subsystem is addressed through the contracts in ARCHITECTURE.md; nothing
// here reaches inside one.

import * as THREE from 'three';
import { Engine } from './core/engine.js';
import { bus, state, Phase, setPhase } from './core/bus.js';
import { makeRNG } from './core/rng.js';
import { addressToString, isValidAddress, randomAddress } from './core/glyphs.js';

import { buildFacility } from './facility/facility.js';
import { buildPlanet } from './planet/planet.js';
import { RingDevice } from './ring/ring.js';
import { EventHorizon } from './horizon/horizon.js';
import { Player } from './player/player.js';
import { WormholeTunnel } from './tunnel/tunnel.js';
import { AudioEngine } from './audio/audio.js';
import { UI } from './ui/ui.js';

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

/** The facility's own coordinates — what an offworld ring dials to come back. */
const HOME_ADDRESS = randomAddress('home-installation');

/** How long the aperture stays up if nobody uses it. */
const IDLE_COLLAPSE_MS = 150000;
/** Grace period after arriving before the horizon will send you back. */
const REENTRY_LOCKOUT_MS = 1800;

const UP = new THREE.Vector3(0, 1, 0);
const _fwd = new THREE.Vector3();

class Game {
  constructor() {
    this.engine = new Engine(document.getElementById('app') || document.body);
    this.audio = new AudioEngine();
    this.ui = new UI({ engine: this.engine });
    this.player = new Player({ camera: this.engine.camera, engine: this.engine });

    this.worlds = new Map();
    this.activeWorld = null;
    this.ring = null;
    this.horizon = null;
    this.tunnel = new WormholeTunnel();
    /** blocks input-driven transitions while a scripted sequence runs */
    this.busy = false;
    this.dialerOpen = false;
    this.reentryUntil = 0;
    this.pendingAddress = null;

    this.knownAddresses = [
      { address: randomAddress('archive-first-light'), label: 'ARCHIVE 001 — FIRST LIGHT' },
      { address: randomAddress('archive-second-sun'), label: 'ARCHIVE 002 — SECOND SUN' },
      { address: randomAddress('archive-deep-quiet'), label: 'ARCHIVE 003 — DEEP QUIET' },
      { address: randomAddress('archive-long-dark'), label: 'ARCHIVE 004 — LONG DARK' },
    ];

    bus.on('audio:play', ({ name, opts }) => this.audio.play(name, opts));
    this._wireEvents();
    this._wireGestures();

    window.__game = this; // hook for the automated playtest harness
  }

  // -------------------------------------------------------------------------

  async boot() {
    this.ui.showBoot();
    setPhase(Phase.BOOT);

    this.facility = buildFacility({ rng: makeRNG('installation-alpha') });
    this.worlds.set('facility', this.facility);

    this.ring = new RingDevice({ rng: makeRNG('ring-device'), audio: this.audio });
    this.horizon = new EventHorizon({
      radius: this.ring.apertureRadius,
      height: this.ring.apertureHeight,
    });
    this.ring.group.add(this.horizon.group);

    this.engine.onUpdate((dt, t) => this.update(dt, t));

    await this.enterWorld(this.facility, { fromTransit: false });
    this.engine.start();

    // Let a couple of frames render behind the boot screen so the first
    // thing revealed is a warm scene rather than a black one.
    await wait(400);
    this.ui.hideBoot();
    setPhase(Phase.IDLE);
    this.ui.setObjective('Reach the dialling console on the chamber floor.');
    this.audio.setListener?.(this.engine.camera);
  }

  /** AudioContext and pointer lock both require a real user gesture. */
  _wireGestures() {
    const engage = async () => {
      await this.audio.resume?.();
      if (!this.dialerOpen && !this.paused && state.phase !== Phase.BOOT) this.player.lock();
    };
    this.engine.renderer.domElement.addEventListener('mousedown', engage);
    document.addEventListener('mousedown', engage, { once: true });
    addEventListener('keydown', (e) => {
      if (e.code === 'KeyM') this.audio.toggleMute?.();
    });
  }

  _wireEvents() {
    bus.on('player:interact', ({ id }) => {
      if (this.busy || this.dialerOpen) return;
      if (id === 'console' || id === 'ring-return') this.openDialer(id === 'ring-return');
      else if (id === 'artifact') this.collectArtifact();
    });

    bus.on('ui:dial', ({ address }) => this.beginDial(address));
    bus.on('ui:dialcancel', () => this.closeDialer());

    // The horizon announces itself on the bus but plays nothing — wire its
    // beats to the synthesised voices. The pool's hum is sustained, so keep
    // the handle: anything started through `audio:play` can never be stopped.
    bus.on('horizon:burst', () => {
      this.audio.play('horizon_burst');
      this.engine.flash(0.85, 0x9fd8ff, 2.2);
    });
    bus.on('horizon:open', () => {
      this._stopHorizonLoop(0.05);
      this._horizonLoop = this.audio.play('horizon_loop');
    });
    bus.on('horizon:close', () => {
      this._stopHorizonLoop();
      this.audio.play('horizon_close');
    });

    bus.on('ring:chevronlock', ({ index, ok }) => {
      this.ui.subtitle(ok ? `SYMBOL ${index + 1} ENCODED` : 'SYMBOL REJECTED', 1600);
    });

    bus.on('world:artifactfound', ({ name, description }) => {
      state.recovered.push({ name, description });
      this.ui.toast(`SAMPLE RECOVERED\n${name}`, 4600);
      if (description) this.ui.subtitle(description, 5200);
      this.ui.setObjective('Return to the aperture and dial home.');
    });
  }

  // -------------------------------------------------------------------------

  _stopHorizonLoop(fade = 0.4) {
    const h = this._horizonLoop;
    this._horizonLoop = null;
    if (h && h.stop) { try { h.stop(fade); } catch (e) { /* already gone */ } }
  }

  openDialer(returning = false) {
    if (this.dialerOpen || this.busy) return;
    if (state.phase !== Phase.IDLE && state.phase !== Phase.OFFWORLD) return;
    this.dialerOpen = true;
    this.player.setFrozen(true);
    this.player.unlock();
    this.ui.openDialer({
      returning,
      known: this.knownAddresses,
      homeAddress: HOME_ADDRESS,
      visited: Array.from(state.visited),
    });
  }

  closeDialer() {
    if (!this.dialerOpen) return;
    this.dialerOpen = false;
    this.ui.closeDialer();
    this.player.setFrozen(false);
    this.player.lock();
  }

  async beginDial(address) {
    if (this.busy) return;
    if (!isValidAddress(address)) {
      this.audio.play('ui_error');
      this.ui.toast('INVALID SEQUENCE', 2200);
      return;
    }
    this.busy = true;
    this.closeDialer();
    setPhase(Phase.DIALING);
    state.address = address.slice();
    this.ui.setObjective('Stand clear of the aperture.');

    let ok = false;
    try {
      ok = await this.ring.dial(address);
    } catch (e) {
      console.error('[dial] ring failed', e);
    }

    if (!ok) {
      this.ring.reset();
      setPhase(state.location === 'facility' ? Phase.IDLE : Phase.OFFWORLD);
      this.ui.toast('SEQUENCE FAILED — NO LOCK', 3200);
      this.ui.setObjective(this._idleObjective());
      this.busy = false;
      return;
    }

    setPhase(Phase.OPEN);
    this.pendingAddress = address;
    await this.horizon.open();

    this.ui.setObjective('Step through the aperture.');
    this.busy = false;

    clearTimeout(this._collapseTimer);
    this._collapseTimer = setTimeout(() => this.collapse(), IDLE_COLLAPSE_MS);
  }

  async collapse() {
    clearTimeout(this._collapseTimer);
    if (!this.horizon.isOpen) return;
    setPhase(Phase.SHUTDOWN);
    await this.horizon.close();
    this.ring.reset();
    setPhase(state.location === 'facility' ? Phase.IDLE : Phase.OFFWORLD);
    this.ui.setObjective(this._idleObjective());
  }

  _idleObjective() {
    if (state.location === 'facility') return 'Use the dialling console.';
    return state.recovered.length
      ? 'Use the ring pedestal to dial home.'
      : 'Survey the surface, then dial home from the pedestal.';
  }

  /** Player walked through an open aperture. */
  async transit() {
    if (this.busy) return;
    this.busy = true;
    clearTimeout(this._collapseTimer);
    setPhase(Phase.TRANSIT);
    this.player.setFrozen(true);
    // The `transit` cue is NOT started here: its beats are timed against the
    // flight, and the fade-out plus a first-visit planet build sit in between.
    // _flyTunnel starts it at the moment the flight does.
    this.engine.flash(1.0, 0xdff2ff, 1.1);

    await this._fadeTo(1, 200);

    const goingOut = state.location === 'facility';
    const key = goingOut
      ? addressToString(this.pendingAddress || HOME_ADDRESS)
      : addressToString(HOME_ADDRESS);
    let target;
    if (goingOut) {
      if (!this.worlds.has(key)) {
        try {
          this.worlds.set(key, buildPlanet(key));
        } catch (e) {
          console.error('[transit] planet generation failed', e);
          this.worlds.set(key, this.facility);
        }
      }
      target = this.worlds.get(key);
      state.location = 'offworld';
      state.visited.add(key);
    } else {
      target = this.facility;
      state.location = 'facility';
    }

    // The trip. Destination built first, on purpose — planet generation is
    // synchronous and would stall the flight mid-tunnel.
    await this._flyTunnel(key);

    await this.enterWorld(target, { fromTransit: true });
    await wait(200);
    await this._fadeTo(0, 380);

    this.player.setFrozen(false);
    this.player.lock();
    setPhase(goingOut ? Phase.OFFWORLD : Phase.IDLE);
    this.reentryUntil = performance.now() + REENTRY_LOCKOUT_MS;
    this.busy = false;

    // The aperture holds behind you for a moment, then shuts down.
    clearTimeout(this._collapseTimer);
    this._collapseTimer = setTimeout(() => this.collapse(), 7000);

    if (goingOut) {
      this.ui.toast(target.displayName || 'UNCHARTED WORLD', 4200);
      this.ui.setObjective('Survey the surface. Recover whatever is out there.');
    } else {
      this.ui.setObjective(
        state.recovered.length
          ? 'Sample secured. Dial another address when ready.'
          : 'Use the dialling console.'
      );
    }
  }

  /**
   * Fly the wormhole. The tunnel keeps its own scene and camera, so this
   * points the composer at them for the duration and leaves the world, the
   * player controller and the ring completely alone. Screen must already be
   * black on the way in — the tunnel fades up from the whiteout itself.
   */
  async _flyTunnel(key) {
    const pass = this.engine.renderPass;
    const prevScene = pass.scene;
    const prevCamera = pass.camera;
    const grade = this.engine.grade.uniforms;
    const prevAberration = grade.uAberration.value;
    const prevVignette = grade.uVignette.value;

    setPhase(Phase.TUNNEL);
    this.ui.setHudVisible?.(false);
    pass.scene = this.tunnel.scene;
    pass.camera = this.tunnel.camera;
    // Lean on the grade the tunnel is being viewed through: more fringing and
    // a harder vignette for the trip only.
    grade.uAberration.value = prevAberration * 4.5;
    grade.uVignette.value = prevVignette * 1.15;

    try {
      this.audio.play('transit');
      const flight = this.tunnel.start(key);
      await this._fadeTo(0, 220);
      await flight;
      this.engine.flash(0.95, 0xe8f6ff, 1.8);
      await this._fadeTo(1, 150);
    } catch (e) {
      console.error('[transit] tunnel failed', e);
      this.engine.fade = 1;
    } finally {
      this.tunnel.stop();
      pass.scene = prevScene;
      pass.camera = prevCamera;
      grade.uAberration.value = prevAberration;
      grade.uVignette.value = prevVignette;
      this.ui.setHudVisible?.(true);
      setPhase(Phase.TRANSIT);
    }
  }

  async _fadeTo(v, ms) {
    const from = this.engine.fade;
    const steps = Math.max(1, Math.round(ms / 16));
    for (let i = 1; i <= steps; i++) {
      this.engine.fade = from + (v - from) * (i / steps);
      await wait(16);
    }
    this.engine.fade = v;
  }

  async enterWorld(world, { fromTransit }) {
    if (this.activeWorld === world) return;
    if (this.activeWorld) this.engine.scene.remove(this.activeWorld.group);

    this.activeWorld = world;
    this.engine.scene.add(world.group);

    const env = world.environment || {};
    this.engine.scene.background = env.background ?? null;
    this.engine.scene.fog = env.fog ?? null;
    this.engine.renderer.toneMappingExposure = env.exposure ?? 1.0;
    // Metals need something to reflect. Planets tint the exterior probe with
    // their own sky so alien worlds don't reflect an Earth-blue horizon.
    this.engine.applyEnvironment(
      env.envPreset || (world === this.facility ? 'chamber' : 'exterior'),
      env.envTint || (world === this.facility ? null : env.background),
      // Deliberately low: this probe exists so metal has something to
      // reflect, not to light the scene. The practical lights do that, and a
      // strong probe just flattens the room into flat ambient.
      // Planets already carry a hemisphere light tuned per biome, so the probe
      // is kept very low outdoors — enough for the ring to reflect the sky
      // without adding a second ambient term that blows out pale worlds.
      env.envIntensity ?? (world === this.facility ? 0.28 : 0.16)
    );
    this.audio.setAmbience?.(env.ambientAudio || 'facility');
    this.audio.setSpace?.(world === this.facility ? 'chamber' : 'outdoor');

    // Move the ring device into this world's anchor.
    const anchor = world.ringAnchor;
    world.group.add(this.ring.group);
    this.ring.group.position.copy(anchor.position);
    this.ring.group.rotation.set(0, anchor.yaw || 0, 0);
    this.ring.group.updateMatrixWorld(true);

    let spawn = world.spawn;
    if (fromTransit) {
      // Arriving, you step out of the aperture facing away from the ring.
      _fwd.set(0, 0, 1).applyAxisAngle(UP, anchor.yaw || 0);
      const p = anchor.position.clone().addScaledVector(_fwd, 4.0);
      p.y = world.heightAt(p.x, p.z);
      // Step out facing away from the ring, so the first frame of a new world
      // is the world rather than the back of the device you just came through.
      spawn = { position: p, yaw: (anchor.yaw || 0) + Math.PI };
    }
    this.player.enterWorld(world, spawn);

    // Offworld there's no console — the return vector is dialled at a pedestal
    // beside the ring.
    bus.emit('interact:clear', { id: 'ring-return' });
    if (world !== this.facility) {
      _fwd.set(0, 0, 1).applyAxisAngle(UP, anchor.yaw || 0);
      const pedestal = anchor.position.clone().addScaledVector(_fwd, 6.0);
      pedestal.y = world.heightAt(pedestal.x, pedestal.z);
      bus.emit('interact:register', {
        id: 'ring-return',
        position: pedestal,
        radius: 3.2,
        label: 'Dial return vector',
      });
    }
  }

  collectArtifact() {
    const a = this.activeWorld && this.activeWorld.artifact;
    if (a && a.collect) a.collect();
  }

  // -------------------------------------------------------------------------

  update(dt, t) {
    state.time = t;
    this.player.update(dt);
    if (this.activeWorld && this.activeWorld.update) {
      this.activeWorld.update(dt, t, this.player.position);
    }
    this.ring.update(dt, t);
    this.horizon.update(dt, t);
    if (this.tunnel.active) this.tunnel.update(dt, this.engine.camera.aspect);
    if (this.ui.update) this.ui.update(dt, t);

    if (this.horizon.isOpen && !this.busy && performance.now() > this.reentryUntil) {
      const prev = this.player.previousPosition;
      const cur = this.player.position;
      if (prev && this.horizon.crossed(prev, cur)) this.transit();
    }
  }
}

// ---------------------------------------------------------------------------

const game = new Game();
game.boot().catch((err) => {
  console.error(err);
  const el = document.getElementById('boot-error');
  if (el) {
    el.style.display = 'block';
    el.textContent = 'Failed to start: ' + (err && err.stack ? err.stack : err);
  }
});
