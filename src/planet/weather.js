// Atmospheric particles. The field is a fixed cube of points that wraps around
// the camera in the vertex shader, so weather is always around the player at
// zero CPU cost and with no per-frame allocation.

import * as THREE from 'three';
import { particleSprite } from '../core/textures.js';
import { TAU } from '../core/rng.js';

const vert = /* glsl */`
  attribute float aSeed;
  attribute float aScale;
  uniform float uTime, uBox, uSize, uFall, uSwirl, uStretch;
  uniform vec3 uCam, uWind;
  varying float vFade;
  varying float vSeed;
  void main() {
    vec3 p = position;
    p += uWind * uTime;
    p.y -= uFall * uTime * (0.6 + aScale * 0.8);
    float ph = aSeed * 6.2831853;
    p.x += sin(uTime * 0.63 + ph) * uSwirl;
    p.z += cos(uTime * 0.47 + ph * 1.7) * uSwirl;
    p.y += sin(uTime * 0.31 + ph * 2.3) * uSwirl * 0.35;

    vec3 rel = mod(p - uCam + uBox * 0.5, uBox) - uBox * 0.5;
    vec4 mv = modelViewMatrix * vec4(uCam + rel, 1.0);
    float d = length(rel);
    vFade = (1.0 - smoothstep(uBox * 0.20, uBox * 0.48, d)) * smoothstep(0.6, 3.0, d);
    vSeed = aSeed;
    gl_Position = projectionMatrix * mv;
    gl_PointSize = uSize * aScale * (260.0 / max(-mv.z, 1.0));
  }
`;

const frag = /* glsl */`
  precision mediump float;
  uniform sampler2D uMap;
  uniform vec3 uColor;
  uniform float uOpacity;
  varying float vFade;
  varying float vSeed;
  void main() {
    vec4 t = texture2D(uMap, gl_PointCoord);
    float a = t.a * uOpacity * vFade;
    if (a < 0.004) discard;
    gl_FragColor = vec4(uColor * (0.75 + vSeed * 0.5), a);
  }
`;

function field(rng, count, box) {
  const pos = new Float32Array(count * 3);
  const seed = new Float32Array(count);
  const scale = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    pos[i * 3] = (rng() - 0.5) * box;
    pos[i * 3 + 1] = (rng() - 0.5) * box;
    pos[i * 3 + 2] = (rng() - 0.5) * box;
    seed[i] = rng();
    scale[i] = 0.5 + rng() * rng() * 1.6;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('aSeed', new THREE.BufferAttribute(seed, 1));
  g.setAttribute('aScale', new THREE.BufferAttribute(scale, 1));
  g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e6);
  return g;
}

function system(rng, spec, sprite) {
  const geo = field(rng, spec.count, spec.box);
  const mat = new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uCam: { value: new THREE.Vector3() },
      uWind: { value: new THREE.Vector3().fromArray(spec.wind || [0, 0, 0]) },
      uBox: { value: spec.box },
      uSize: { value: spec.size },
      uFall: { value: spec.fall },
      uSwirl: { value: spec.swirl || 0 },
      uStretch: { value: 0 },
      uColor: { value: new THREE.Color(spec.color) },
      uOpacity: { value: spec.opacity },
      uMap: { value: sprite },
    },
    vertexShader: vert, fragmentShader: frag,
    transparent: true, depthWrite: false,
    blending: spec.additive ? THREE.AdditiveBlending : THREE.NormalBlending,
  });
  const pts = new THREE.Points(geo, mat);
  pts.frustumCulled = false;
  pts.renderOrder = 20;
  return { pts, geo, mat };
}

/**
 * @returns {{group, update(t, camPos), dispose()}}
 */
export function buildWeather(def, rng) {
  const group = new THREE.Object3D();
  const sprite = particleSprite(64);
  const parts = [];

  if (def.weather) parts.push(system(rng, def.weather, sprite));
  if (def.embers) {
    parts.push(system(rng, {
      count: def.embers.count, box: def.embers.box, size: def.embers.size,
      fall: -def.embers.rise, swirl: 2.4, wind: [1.0, 0, 0.4],
      color: def.embers.color, opacity: 0.85, additive: true,
    }, sprite));
  }
  for (const p of parts) group.add(p.pts);

  // --- dust devils: slow rotating columns of lifted grit ------------------
  const devils = [];
  if (def.devils) {
    const geo = new THREE.CylinderGeometry(3.4, 0.9, 26, 12, 6, true);
    const mat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(def.weather.color),
      transparent: true, opacity: 0.11, depthWrite: false,
      side: THREE.DoubleSide, blending: THREE.NormalBlending, fog: true,
    });
    for (let i = 0; i < def.devils; i++) {
      const m = new THREE.Mesh(geo, mat);
      m.renderOrder = 12;
      const a = rng() * TAU, r = 70 + rng() * 260;
      devils.push({
        mesh: m, a, r, spin: rng.range(0.6, 1.5) * rng.sign(),
        orbit: rng.range(0.02, 0.06) * rng.sign(), phase: rng() * TAU,
      });
      group.add(m);
    }
    parts.push({ geo, mat });
  }

  return {
    group,
    devils,
    update(t, camPos) {
      for (const p of parts) {
        if (!p.mat.uniforms) continue;
        p.mat.uniforms.uTime.value = t;
        if (camPos) p.mat.uniforms.uCam.value.copy(camPos);
      }
    },
    dispose() {
      for (const p of parts) { if (p.geo) p.geo.dispose(); if (p.mat) p.mat.dispose(); }
    },
  };
}
