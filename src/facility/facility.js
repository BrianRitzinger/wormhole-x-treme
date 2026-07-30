// STUB — replaced by the FACILITY agent. See ARCHITECTURE.md.
import * as THREE from 'three';
import { bus } from '../core/bus.js';

export function buildFacility() {
  const group = new THREE.Object3D();
  const floor = new THREE.Mesh(
    new THREE.BoxGeometry(40, 0.5, 40),
    new THREE.MeshStandardMaterial({ color: 0x53565c, roughness: 0.9 })
  );
  floor.position.y = -0.25;
  floor.receiveShadow = true;
  group.add(floor);

  const hemi = new THREE.HemisphereLight(0x9fc7ff, 0x201c18, 0.6);
  const key = new THREE.DirectionalLight(0xffe0b8, 1.4);
  key.position.set(8, 14, 6);
  group.add(hemi, key);

  const consolePos = new THREE.Vector3(0, 0, 9);
  bus.emit('interact:register', { id: 'console', position: consolePos, radius: 2.6, label: 'Use dialling console' });

  return {
    id: 'facility',
    group,
    colliders: [],
    heightAt: () => 0,
    spawn: { position: new THREE.Vector3(0, 0, 14), yaw: Math.PI },
    ringAnchor: { position: new THREE.Vector3(0, 0, -4), yaw: 0 },
    consoleAnchor: { position: consolePos, yaw: Math.PI },
    environment: {
      background: new THREE.Color(0x090b0f),
      fog: new THREE.Fog(0x090b0f, 20, 80),
      lights: [hemi, key],
      exposure: 1.0,
      ambientAudio: 'facility',
    },
    update() {},
    dispose() {},
  };
}
