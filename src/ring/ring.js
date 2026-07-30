// STUB — replaced by the RING agent. See ARCHITECTURE.md.
import * as THREE from 'three';
import { bus } from '../core/bus.js';

export class RingDevice {
  constructor() {
    this.apertureRadius = 3.2;
    this.group = new THREE.Object3D();
    const m = new THREE.Mesh(
      new THREE.TorusGeometry(3.6, 0.42, 12, 48),
      new THREE.MeshStandardMaterial({ color: 0x8a8f96, metalness: 0.9, roughness: 0.4 })
    );
    m.position.y = 4.0;
    this.group.add(m);
    this._t = 0;
  }
  getAperture() {
    const center = new THREE.Vector3(0, 4.0, 0).applyMatrix4(this.group.matrixWorld);
    const normal = new THREE.Vector3(0, 0, 1).applyQuaternion(this.group.quaternion).normalize();
    return { center, normal, radius: this.apertureRadius, quaternion: this.group.quaternion.clone() };
  }
  async dial(address) {
    for (let i = 0; i < address.length; i++) {
      await new Promise((r) => setTimeout(r, 350));
      bus.emit('ring:chevronlock', { index: i, glyph: address[i], ok: true });
    }
    bus.emit('ring:dialcomplete', { address, ok: true });
    return true;
  }
  abort() {}
  reset() {}
  update(dt) { this._t += dt; }
  dispose() {}
}
