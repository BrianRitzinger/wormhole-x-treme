// STUB — replaced by the PLAYER agent. See ARCHITECTURE.md.
import * as THREE from 'three';
import { bus } from '../core/bus.js';

export class Player {
  constructor({ camera }) {
    this.camera = camera;
    this.position = new THREE.Vector3(0, 1.7, 0);
    this.previousPosition = this.position.clone();
    this.frozen = false;
    this.world = null;
    this.keys = new Set();
    this.yaw = 0; this.pitch = 0;
    addEventListener('keydown', (e) => this.keys.add(e.code));
    addEventListener('keyup', (e) => this.keys.delete(e.code));
    addEventListener('mousemove', (e) => {
      if (document.pointerLockElement) {
        this.yaw -= e.movementX * 0.0022;
        this.pitch = Math.max(-1.5, Math.min(1.5, this.pitch - e.movementY * 0.0022));
      }
    });
  }
  enterWorld(world, spawn) {
    this.world = world;
    const s = spawn || world.spawn;
    this.position.copy(s.position);
    this.position.y += 1.7;
    this.previousPosition.copy(this.position);
    this.yaw = s.yaw || 0;
  }
  lock() { document.body.requestPointerLock?.(); }
  unlock() { document.exitPointerLock?.(); }
  setFrozen(b) { this.frozen = b; }
  update(dt) {
    this.previousPosition.copy(this.position);
    if (!this.frozen) {
      const sp = (this.keys.has('ShiftLeft') ? 7 : 3.6) * dt;
      const f = new THREE.Vector3(-Math.sin(this.yaw), 0, -Math.cos(this.yaw));
      const r = new THREE.Vector3(Math.cos(this.yaw), 0, -Math.sin(this.yaw));
      if (this.keys.has('KeyW')) this.position.addScaledVector(f, sp);
      if (this.keys.has('KeyS')) this.position.addScaledVector(f, -sp);
      if (this.keys.has('KeyD')) this.position.addScaledVector(r, sp);
      if (this.keys.has('KeyA')) this.position.addScaledVector(r, -sp);
      if (this.world) this.position.y = this.world.heightAt(this.position.x, this.position.z) + 1.7;
    }
    this.camera.position.copy(this.position);
    this.camera.rotation.set(this.pitch, this.yaw, 0, 'YXZ');
  }
  dispose() {}
}
