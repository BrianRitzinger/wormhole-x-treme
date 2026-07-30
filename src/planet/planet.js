// STUB — replaced by the PLANET agent. See ARCHITECTURE.md.
import * as THREE from 'three';
import { bus } from '../core/bus.js';
import { Noise, hashString } from '../core/rng.js';

export function buildPlanet(addressString) {
  const seed = hashString(addressString);
  const n = new Noise(seed);
  const heightAt = (x, z) => n.fbm2(x * 0.012, z * 0.012, 4) * 14;

  const group = new THREE.Object3D();
  const geo = new THREE.PlaneGeometry(600, 600, 160, 160);
  geo.rotateX(-Math.PI / 2);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    pos.setY(i, heightAt(pos.getX(i), pos.getZ(i)));
  }
  geo.computeVertexNormals();
  const mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color: 0x8a6b4f, roughness: 1 }));
  mesh.receiveShadow = true;
  group.add(mesh);

  const sun = new THREE.DirectionalLight(0xffddaa, 2.0);
  sun.position.set(60, 80, 40);
  const hemi = new THREE.HemisphereLight(0x88aaff, 0x3a2c22, 0.7);
  group.add(sun, hemi);

  const ringPos = new THREE.Vector3(0, 0, 0);
  ringPos.y = heightAt(0, 0);

  return {
    id: addressString,
    displayName: 'UNCHARTED WORLD',
    group,
    colliders: [],
    heightAt,
    spawn: { position: new THREE.Vector3(0, 0, 8), yaw: Math.PI },
    ringAnchor: { position: ringPos, yaw: 0 },
    artifact: null,
    environment: {
      background: new THREE.Color(0x6d86a8),
      fog: new THREE.FogExp2(0x6d86a8, 0.006),
      lights: [sun, hemi],
      exposure: 1.0,
      ambientAudio: 'wind',
    },
    update() {},
    dispose() {},
  };
}
