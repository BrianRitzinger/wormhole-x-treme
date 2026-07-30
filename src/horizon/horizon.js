// STUB — replaced by the HORIZON agent. See ARCHITECTURE.md.
import * as THREE from 'three';
import { bus } from '../core/bus.js';

export class EventHorizon {
  constructor({ radius = 3.2 } = {}) {
    this.radius = radius;
    this.isOpen = false;
    this.group = new THREE.Object3D();
    this.mesh = new THREE.Mesh(
      new THREE.CircleGeometry(radius, 48),
      new THREE.MeshBasicMaterial({ color: 0x4fb8ff, transparent: true, opacity: 0.85, side: THREE.DoubleSide })
    );
    this.mesh.position.y = 4.0;
    this.mesh.visible = false;
    this.group.add(this.mesh);
  }
  async open() { this.mesh.visible = true; this.isOpen = true; bus.emit('horizon:open'); }
  async close() { this.mesh.visible = false; this.isOpen = false; bus.emit('horizon:close'); }
  crossed(a, b) {
    if (!this.isOpen) return false;
    this.mesh.updateMatrixWorld();
    const c = new THREE.Vector3().setFromMatrixPosition(this.mesh.matrixWorld);
    const n = new THREE.Vector3(0, 0, 1).applyQuaternion(this.mesh.getWorldQuaternion(new THREE.Quaternion()));
    const da = b.clone().sub(c).dot(n);
    const db = a.clone().sub(c).dot(n);
    if (Math.sign(da) === Math.sign(db)) return false;
    const t = db / (db - da);
    const p = a.clone().lerp(b, t);
    return p.distanceTo(c) < this.radius;
  }
  update() {}
  dispose() {}
}
