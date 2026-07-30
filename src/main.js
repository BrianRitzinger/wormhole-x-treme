// Wormhole X-Treme — entry point and game flow orchestration.

import * as THREE from 'three';
import { Engine } from './core/engine.js';
import { bus, state, Phase, setPhase } from './core/bus.js';
import { hashString, makeRNG } from './core/rng.js';
import { addressToString, isValidAddress, ORIGIN_GLYPH, randomAddress } from './core/glyphs.js';

import { buildFacility } from './facility/facility.js';
import { buildPlanet } from './planet/planet.js';
import { RingDevice } from './ring/ring.js';
import { EventHorizon } from './horizon/horizon.js';
import { Player } from './player/player.js';
import { AudioEngine } from './audio/audio.js';
import { UI } from './ui/ui.js';

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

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
    this.busy = false;

    // route bus audio requests
    bus.on('audio:play', ({ name, opts }) => this.audio.play(name, opts));

    this._wireEvents();
    window.__game = this; // debug / automated-critic hook
  }

  async boot() {
    this.ui.showBoot();
    setPhase(Phase.BOOT);

    // Build the home facility.
    const rng = makeRNG('facility-alpha');
    this.facility = buildFacility({ rng });
    this.worlds.set('facility', this.facility);

    // The ring device and its horizon live in whichever world the player is in.
    this.ring = new RingDevice({ rng: makeRNG('ring'), audio: this.audio });
    this.horizon = new EventHorizon({ radius: this.ring.apertureRadius });
    this.ring.group.add(this.horizon.group);

    this.engine.onUpdate((dt, t) => this.update(dt, t));

    await this.enterWorld(this.facility, { fromTransit: false });
    this.engine.start();

    await wait(120);
    this.ui.hideBoot();
    setPhase(Phase.IDLE);
    this.ui.setObjective('Reach the dialling console on the chamber floor.');
    this.knownAddresses = [
      { address: randomAddress('first-light'), label: 'ARCHIVE ENTRY 001' },
      { address: randomAddress('second-sun'), label: 'ARCHIVE ENTRY 002' },
      { address: randomAddress('deep-quiet'), label: 'ARCHIVE ENTRY 003' },
    ];
  }

  _wireEvents() {
    bus.on('player:interact', ({ id }) => {
      if (this.busy) return;
      if (id === 'console') this.openDialer();
      if (id === 'artifact') this.collectArtifact();
      if (id === 'ring-return') this.openDialer(true);
    });

    bus.on('ui:dial', ({ address }) => this.beginDial(address));

    bus.on('ring:chevronlock', ({ index, ok }) => {
      this.ui.subtitle(ok ? `SYMBOL ${index + 1} LOCKED` : 'SYMBOL REJECTED', 1200);
    });

    bus.on('world:artifactfound', ({ name, description }) => {
      state.recovered.push({ name, description });
      this.ui.toast(`RECOVERED — ${name}`, 4200);
      this.ui.setObjective('Return through the aperture.');
      this.audio.play('artifact_pickup');
    });
  }

  openDialer(returning = false) {
    if (state.phase !== Phase.IDLE && state.phase !== Phase.OFFWORLD) return;
    this.player.setFrozen(true);
    this.player.unlock();
    this.ui.openDialer({
      returning,
      known: this.knownAddresses,
      homeAddress: this.homeAddress,
    });
  }

  async beginDial(address) {
    if (this.busy) return;
    if (!isValidAddress(address)) {
      this.audio.play('ui_error');
      this.ui.toast('INVALID SEQUENCE', 2000);
      return;
    }
    this.busy = true;
    this.ui.closeDialer();
    this.player.setFrozen(false);
    this.player.lock();
    setPhase(Phase.DIALING);
    state.address = address.slice();
    this.ui.setObjective('Stand clear of the aperture.');

    const ok = await this.ring.dial(address);
    if (!ok) {
      setPhase(state.location === 'facility' ? Phase.IDLE : Phase.OFFWORLD);
      this.ui.toast('SEQUENCE FAILED — NO LOCK', 3000);
      this.busy = false;
      return;
    }

    setPhase(Phase.OPEN);
    await this.horizon.open();
    this.audio.play('horizon_burst');
    this.engine.flash(0.85, 0x9fd8ff, 2.2);

    this.pendingAddress = address;
    this.ui.setObjective('Step through the aperture.');
    this.busy = false;

    // horizon auto-collapses if unused
    clearTimeout(this._collapseTimer);
    this._collapseTimer = setTimeout(() => this.collapse(), 180000);
  }

  async collapse() {
    if (!this.horizon.isOpen) return;
    setPhase(Phase.SHUTDOWN);
    await this.horizon.close();
    this.ring.reset();
    setPhase(state.location === 'facility' ? Phase.IDLE : Phase.OFFWORLD);
    this.ui.setObjective(
      state.location === 'facility'
        ? 'Use the dialling console.'
        : 'Use the ring pedestal to dial home.'
    );
  }

  /** Called by update() when the player walks through an open horizon. */
  async transit() {
    if (this.busy) return;
    this.busy = true;
    clearTimeout(this._collapseTimer);
    setPhase(Phase.TRANSIT);
    this.player.setFrozen(true);
    this.audio.play('transit');
    this.engine.flash(1.0, 0xdff2ff, 0.9);

    // fade out
    for (let i = 0; i <= 12; i++) {
      this.engine.fade = i / 12;
      await wait(16);
    }

    const goingOut = state.location === 'facility';
    let target;
    if (goingOut) {
      const key = addressToString(this.pendingAddress);
      if (!this.worlds.has(key)) this.worlds.set(key, buildPlanet(key));
      target = this.worlds.get(key);
      state.location = 'offworld';
      state.visited.add(key);
    } else {
      target = this.facility;
      state.location = 'facility';
    }

    await this.enterWorld(target, { fromTransit: true });
    await wait(220);

    for (let i = 12; i >= 0; i--) {
      this.engine.fade = i / 12;
      await wait(16);
    }

    this.player.setFrozen(false);
    setPhase(goingOut ? Phase.OFFWORLD : Phase.IDLE);
    this.busy = false;

    // the aperture stays open behind you for a few seconds, then collapses
    setTimeout(() => this.collapse(), 6000);

    if (goingOut) {
      this.ui.setObjective('Survey the surface. Recover whatever is out there.');
      this.ui.toast(target.displayName || 'UNCHARTED WORLD', 4000);
    } else {
      this.ui.setObjective(
        state.recovered.length
          ? 'Sample secured. Dial another address when ready.'
          : 'Use the dialling console.'
      );
    }
  }

  async enterWorld(world, { fromTransit }) {
    if (this.activeWorld === world) return;
    if (this.activeWorld) this.engine.scene.remove(this.activeWorld.group);

    this.activeWorld = world;
    this.engine.scene.add(world.group);

    const env = world.environment;
    this.engine.scene.background = env.background;
    this.engine.scene.fog = env.fog;
    this.engine.renderer.toneMappingExposure = env.exposure ?? 1.0;
    this.audio.setAmbience(env.ambientAudio);

    // reposition the ring device into this world's anchor
    const anchor = world.ringAnchor;
    world.group.add(this.ring.group);
    this.ring.group.position.copy(anchor.position);
    this.ring.group.rotation.set(0, anchor.yaw, 0);
    this.ring.group.updateMatrixWorld(true);

    // spawn: coming out of the wormhole you arrive just in front of the ring
    let spawn = world.spawn;
    if (fromTransit) {
      const fwd = new THREE.Vector3(0, 0, 1).applyAxisAngle(new THREE.Vector3(0, 1, 0), anchor.yaw);
      const p = anchor.position.clone().addScaledVector(fwd, 3.2);
      p.y = world.heightAt(p.x, p.z) + 0.02;
      spawn = { position: p, yaw: anchor.yaw };
    }
    this.player.enterWorld(world, spawn);

    // register the return pedestal offworld
    bus.emit('interact:clear', { id: 'ring-return' });
    if (world !== this.facility) {
      const fwd = new THREE.Vector3(0, 0, 1).applyAxisAngle(new THREE.Vector3(0, 1, 0), anchor.yaw);
      const pedestal = anchor.position.clone().addScaledVector(fwd, 6.5);
      bus.emit('interact:register', {
        id: 'ring-return',
        position: pedestal,
        radius: 3.0,
        label: 'Dial home',
      });
      this.homeAddress = null; // offworld dialler auto-fills the return address
    }
  }

  collectArtifact() {
    const w = this.activeWorld;
    if (w && w.artifact && w.artifact.collect) w.artifact.collect();
  }

  update(dt, t) {
    state.time = t;
    this.player.update(dt);
    if (this.activeWorld && this.activeWorld.update) {
      this.activeWorld.update(dt, t, this.player.position);
    }
    this.ring.update(dt, t);
    this.horizon.update(dt, t);
    this.ui.update?.(dt, t);

    // walk-through detection
    if (this.horizon.isOpen && !this.busy) {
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
    el.textContent = 'Failed to start: ' + (err && err.message ? err.message : err);
  }
});
