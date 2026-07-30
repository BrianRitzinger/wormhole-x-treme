// Hero landmarks, standing water, light shafts and the recoverable artifact.
// These are the things the player actually looks at and walks toward, so each
// one is built to have a strong silhouette against the sky.

import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { bus } from '../core/bus.js';
import { glowSprite } from '../core/textures.js';
import { lerp, clamp, TAU } from '../core/rng.js';
import { SCATTER_FORMS } from './scatter.js';

const flat = (g) => (g.index ? g.toNonIndexed() : g);
function merged(parts) {
  const f = parts.map(flat);
  const g = mergeGeometries(f, false);
  for (let i = 0; i < parts.length; i++) { if (f[i] !== parts[i]) f[i].dispose(); parts[i].dispose(); }
  return g;
}

/** Deformed block — the basic mass unit for every landmark. */
function chunk(noise, w, h, d, amount = 0.16, seedOff = 0) {
  const g = new THREE.BoxGeometry(w, h, d, 2, 3, 2);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const n = noise.fbm3(x * 0.22 + seedOff, y * 0.18, z * 0.22, 3);
    p.setXYZ(i, x * (1 + n * amount), y * (1 + n * amount * 0.6), z * (1 + n * amount));
  }
  return g;
}

// ---------------------------------------------------------------------------
// Landmarks
// ---------------------------------------------------------------------------

/**
 * @returns {{group:THREE.Object3D, colliders:Array, dispose():void, height:number}}
 */
export function buildLandmark(kind, { rng, noise, heightAt, position, sunDir }) {
  const group = new THREE.Object3D();
  const colliders = [];
  const disposables = [];
  const parts = [];
  const accents = [];
  let top = 20;

  const place = (g, x, y, z, rx = 0, ry = 0, rz = 0) => {
    g.rotateX(rx); g.rotateZ(rz); g.rotateY(ry);
    g.translate(x, y, z);
    parts.push(g);
  };

  let mainColor = 0x6a625a, mainRough = 0.94, mainMetal = 0.0;
  let accentMat = null;
  const lights = [];

  if (kind === 'arch') {
    mainColor = 0x8a4f31;
    const S = rng.range(30, 44), H = rng.range(20, 28);
    const N = 15;
    for (let i = 0; i <= N; i++) {
      const t = i / N;
      const x = (t - 0.5) * S;
      const y = H * Math.pow(Math.sin(Math.PI * t), 0.55);
      const dt = 1 / N;
      const y2 = H * Math.pow(Math.sin(Math.PI * Math.min(1, t + dt)), 0.55);
      const ang = Math.atan2(y2 - y, S * dt);
      const th = lerp(9.5, 4.2, Math.sin(Math.PI * t)) * rng.range(0.85, 1.15);
      place(chunk(noise, S / N * 1.9, th, th * rng.range(0.8, 1.3), 0.22, i),
        x, y + th * 0.1, 0, 0, rng.range(-0.1, 0.1), -ang + Math.PI / 2 - Math.PI / 2);
    }
    // buttressing mass at the feet
    for (const s of [-1, 1]) {
      place(chunk(noise, 16, 13, 16, 0.30, s * 3), s * S * 0.52, 4.0, rng.range(-3, 3));
      colliders.push(box(position.x + s * S * 0.52, position.y, position.z, 9, 14, 9));
    }
    top = H + 6;

  } else if (kind === 'seracs') {
    mainColor = 0x9dc6dd; mainRough = 0.32;
    const n = rng.int(9, 13);
    for (let i = 0; i < n; i++) {
      const t = i / n;
      const h = rng.range(9, 26);
      const x = lerp(-30, 30, t) + rng.range(-6, 6);
      const z = Math.sin(t * 3.1) * 9 + rng.range(-5, 5);
      place(chunk(noise, rng.range(5, 11), h, rng.range(4, 9), 0.14, i),
        x, h * 0.42, z, rng.range(-0.28, 0.28), rng.range(0, TAU), rng.range(-0.3, 0.3));
      if (h > 15) colliders.push(box(position.x + x, position.y, position.z + z, 5, h, 5));
      top = Math.max(top, h);
    }

  } else if (kind === 'vent') {
    mainColor = 0x1c1a1e; mainRough = 0.4;
    const R = rng.range(24, 34);
    const cone = new THREE.CylinderGeometry(R * 0.42, R, 17, 20, 4, true);
    const cp = cone.attributes.position;
    for (let i = 0; i < cp.count; i++) {
      const x = cp.getX(i), y = cp.getY(i), z = cp.getZ(i);
      const d = 1 + noise.fbm3(x * 0.06, y * 0.09, z * 0.06, 3) * 0.22;
      cp.setXYZ(i, x * d, y, z * d);
    }
    cone.translate(0, 6.0, 0);
    parts.push(cone);
    for (let i = 0; i < 9; i++) {
      const a = rng() * TAU, r = R * rng.range(1.05, 1.7);
      place(chunk(noise, rng.range(4, 10), rng.range(3, 8), rng.range(4, 9), 0.3, i),
        Math.cos(a) * r, 1.4, Math.sin(a) * r, 0, rng() * TAU, rng.range(-0.2, 0.2));
    }
    // the glowing throat
    const throat = new THREE.CircleGeometry(R * 0.44, 24);
    throat.rotateX(-Math.PI / 2);
    throat.translate(0, 13.0, 0);
    accents.push(throat);
    accentMat = new THREE.MeshBasicMaterial({ color: 0xff5a12, fog: true });
    const pl = new THREE.PointLight(0xff5a18, 260, 130, 2);
    pl.position.set(0, 15, 0);
    lights.push(pl);
    top = 22;

  } else if (kind === 'cathedral') {
    mainColor = 0x7cc9e8; mainRough = 0.10; mainMetal = 0.12;
    const n = rng.int(8, 12);
    for (let i = 0; i < n; i++) {
      const g = SCATTER_FORMS.crystalGeo(noise, 6, rng.range(0.3, 0.45), 0.5);
      const s = rng.range(9, 30);
      g.scale(s * rng.range(0.35, 0.6), s, s * rng.range(0.35, 0.6));
      const a = rng() * TAU, r = rng.range(0, 17);
      place(g, Math.cos(a) * r, -1.5, Math.sin(a) * r,
        rng.range(-0.22, 0.22), rng() * TAU, rng.range(-0.22, 0.22));
      if (s > 16) colliders.push(box(position.x + Math.cos(a) * r, position.y, position.z + Math.sin(a) * r, 5, s * 2, 5));
      top = Math.max(top, s * 2.2);
    }
    const pl = new THREE.PointLight(0x59b8ff, 220, 120, 2);
    pl.position.set(0, 10, 0);
    lights.push(pl);

  } else if (kind === 'monolith') {
    mainColor = 0x5d6152;
    const n = rng.int(6, 8);
    const R = rng.range(13, 19);
    for (let i = 0; i < n; i++) {
      const a = (i / n) * TAU + rng.range(-0.12, 0.12);
      const h = rng.range(13, 24);
      const fallen = rng.bool(0.22);
      const g = chunk(noise, rng.range(3.4, 5.2), h, rng.range(1.4, 2.4), 0.09, i);
      if (fallen) place(g, Math.cos(a) * R, 1.6, Math.sin(a) * R, Math.PI / 2 * rng.sign(), -a, 0);
      else place(g, Math.cos(a) * R, h * 0.46, Math.sin(a) * R, rng.range(-0.09, 0.09), -a, rng.range(-0.09, 0.09));
      colliders.push(box(position.x + Math.cos(a) * R, position.y, position.z + Math.sin(a) * R, 2.8, h, 2.8));
      top = Math.max(top, h);
    }
    // a surviving lintel across two uprights
    place(chunk(noise, R * 1.05, 2.2, 3.0, 0.08, 40), 0, 18.5, -R * 0.2, 0, rng.range(0, 0.4), 0);
    // bioluminescent growth crusted along the bases
    for (let i = 0; i < 14; i++) {
      const a = rng() * TAU, r = R * rng.range(0.75, 1.25);
      const p = SCATTER_FORMS.podGeo(noise, rng);
      p.scale(2.2, 2.6, 2.2);
      p.translate(Math.cos(a) * r, 0, Math.sin(a) * r);
      accents.push(p);
    }
    accentMat = new THREE.MeshStandardMaterial({
      color: 0x8ffbc8, emissive: new THREE.Color(0x39d68a), emissiveIntensity: 2.4,
      roughness: 0.5, flatShading: true,
    });

  } else if (kind === 'spires') {
    mainColor = 0x4c5155; mainRough = 0.62;
    const n = rng.int(5, 8);
    for (let i = 0; i < n; i++) {
      const g = SCATTER_FORMS.spireGeo(noise, 6, 0.12, 0.34);
      const h = rng.range(16, 40);
      g.scale(h * rng.range(0.10, 0.20), h / 3, h * rng.range(0.10, 0.20));
      const a = rng() * TAU, r = rng.range(4, 26);
      place(g, Math.cos(a) * r, -2.0, Math.sin(a) * r, rng.range(-0.1, 0.1), rng() * TAU, rng.range(-0.1, 0.1));
      colliders.push(box(position.x + Math.cos(a) * r, position.y, position.z + Math.sin(a) * r, 4, h, 4));
      top = Math.max(top, h);
    }

  } else { // 'towers'
    mainColor = 0x2b2f36;
    const n = rng.int(4, 6);
    for (let i = 0; i < n; i++) {
      const g = SCATTER_FORMS.spireGeo(noise, 7, 0.30, 0.5);
      const h = rng.range(26, 52);
      g.scale(h * rng.range(0.14, 0.24), h / 3, h * rng.range(0.14, 0.24));
      const a = rng() * TAU, r = rng.range(6, 30);
      place(g, Math.cos(a) * r, -3.0, Math.sin(a) * r, rng.range(-0.07, 0.07), rng() * TAU, rng.range(-0.07, 0.07));
      colliders.push(box(position.x + Math.cos(a) * r, position.y, position.z + Math.sin(a) * r, 6, h, 6));
      top = Math.max(top, h);
    }
    for (let i = 0; i < 16; i++) {
      const a = rng() * TAU, r = rng.range(6, 32);
      const p = SCATTER_FORMS.podGeo(noise, rng);
      p.scale(1.8, 2.2, 1.8);
      p.translate(Math.cos(a) * r, 0, Math.sin(a) * r);
      accents.push(p);
    }
    accentMat = new THREE.MeshStandardMaterial({
      color: 0x86f2d4, emissive: new THREE.Color(0x2fd6a8), emissiveIntensity: 2.8,
      roughness: 0.5, flatShading: true,
    });
  }

  const geo = merged(parts);
  const mat = new THREE.MeshStandardMaterial({
    color: mainColor, roughness: mainRough, metalness: mainMetal, flatShading: true,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  group.add(mesh);
  disposables.push(geo, mat);

  if (accents.length && accentMat) {
    const ag = merged(accents);
    const am = new THREE.Mesh(ag, accentMat);
    am.castShadow = false;
    group.add(am);
    disposables.push(ag, accentMat);
  }
  for (const l of lights) group.add(l);

  group.position.copy(position);
  return {
    group, colliders, height: top,
    dispose() { for (const d of disposables) d.dispose(); },
  };
}

function box(x, y, z, halfXZ, height, halfZ) {
  return {
    min: new THREE.Vector3(x - halfXZ, y - 2, z - (halfZ ?? halfXZ)),
    max: new THREE.Vector3(x + halfXZ, y + height, z + (halfZ ?? halfXZ)),
  };
}

// ---------------------------------------------------------------------------
// Standing water
// ---------------------------------------------------------------------------

const waterVert = /* glsl */`
  varying vec3 vWorld;
  varying vec2 vUvW;
  #include <fog_pars_vertex>
  void main() {
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorld = wp.xyz;
    vUvW = wp.xz;
    vec4 mvPosition = viewMatrix * wp;
    gl_Position = projectionMatrix * mvPosition;
    #include <fog_vertex>
  }
`;
const waterFrag = /* glsl */`
  precision highp float;
  varying vec3 vWorld;
  varying vec2 vUvW;
  uniform vec3 uShallow, uDeep, uSkyHi, uSkyLo, uSunColor, uSunDir;
  uniform float uTime;
  #include <fog_pars_fragment>
  float h21(vec2 p){ p = fract(p * vec2(233.34, 851.73)); p += dot(p, p + 23.45); return fract(p.x * p.y); }
  float vn(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f);
    return mix(mix(h21(i), h21(i+vec2(1,0)), f.x), mix(h21(i+vec2(0,1)), h21(i+vec2(1,1)), f.x), f.y); }
  void main() {
    vec2 p = vUvW * 0.35;
    float w = 0.0, a = 0.5;
    for (int i = 0; i < 4; i++) {
      w += a * vn(p + vec2(uTime * 0.25 * float(i+1), -uTime * 0.17));
      p *= 2.1; a *= 0.5;
    }
    vec2 grad = vec2(dFdx(w), dFdy(w)) * 26.0;
    vec3 nrm = normalize(vec3(-grad.x, 1.0, -grad.y));
    vec3 view = normalize(cameraPosition - vWorld);
    float fres = pow(1.0 - clamp(dot(view, nrm), 0.0, 1.0), 3.2);
    vec3 refl = mix(uSkyLo, uSkyHi, clamp(reflect(-view, nrm).y * 1.6, 0.0, 1.0));
    vec3 body = mix(uShallow, uDeep, clamp(1.0 - view.y * 1.4, 0.0, 1.0));
    vec3 col = mix(body, refl, clamp(fres * 1.25 + 0.10, 0.0, 1.0));
    vec3 hv = normalize(uSunDir + view);
    col += uSunColor * pow(max(dot(nrm, hv), 0.0), 220.0) * 3.0;
    col += uSunColor * pow(max(dot(nrm, hv), 0.0), 14.0) * 0.14;
    gl_FragColor = vec4(col, 1.0);
    #include <fog_fragment>
  }
`;

export function buildWater({ level, color, deep, sky, sunColor, sunDir }) {
  const geo = new THREE.PlaneGeometry(6000, 6000, 1, 1);
  geo.rotateX(-Math.PI / 2);
  const mat = new THREE.ShaderMaterial({
    uniforms: THREE.UniformsUtils.merge([
      THREE.UniformsLib.fog,
      {
        uShallow: { value: new THREE.Color(color) },
        uDeep: { value: new THREE.Color(deep) },
        uSkyHi: { value: new THREE.Color(sky.zenith) },
        uSkyLo: { value: new THREE.Color(sky.horizon) },
        uSunColor: { value: new THREE.Color(sunColor) },
        uSunDir: { value: sunDir.clone() },
        uTime: { value: 0 },
      },
    ]),
    vertexShader: waterVert, fragmentShader: waterFrag, fog: true,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.y = level;
  mesh.renderOrder = 5;
  mesh.frustumCulled = false;
  return {
    mesh,
    update(t) { mat.uniforms.uTime.value = t; },
    dispose() { geo.dispose(); mat.dispose(); },
  };
}

// ---------------------------------------------------------------------------
// Light shafts
// ---------------------------------------------------------------------------

const shaftFrag = /* glsl */`
  precision mediump float;
  varying vec2 vU;
  varying vec3 vN;
  varying vec3 vV;
  uniform vec3 uColor;
  uniform float uOpacity;
  void main() {
    float edge = 1.0 - abs(dot(normalize(vN), normalize(vV)));
    float fade = smoothstep(0.0, 0.25, vU.y) * smoothstep(1.0, 0.45, vU.y);
    gl_FragColor = vec4(uColor, uOpacity * fade * pow(edge, 1.6));
  }
`;
const shaftVert = /* glsl */`
  varying vec2 vU; varying vec3 vN; varying vec3 vV;
  void main() {
    vU = uv;
    vN = normalMatrix * normal;
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    vV = -mv.xyz;
    gl_Position = projectionMatrix * mv;
  }
`;

export function buildShafts({ count, rng, heightAt, sunDir, color, radius = 130 }) {
  const geo = new THREE.CylinderGeometry(1.6, 5.0, 30, 9, 1, true);
  geo.translate(0, 15, 0);
  const mat = new THREE.ShaderMaterial({
    uniforms: { uColor: { value: new THREE.Color(color) }, uOpacity: { value: 0.16 } },
    vertexShader: shaftVert, fragmentShader: shaftFrag,
    transparent: true, depthWrite: false, side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
  });
  const group = new THREE.Object3D();
  const tilt = new THREE.Quaternion().setFromUnitVectors(
    new THREE.Vector3(0, 1, 0), sunDir.clone().normalize());
  for (let i = 0; i < count; i++) {
    const a = rng() * TAU, r = 18 + rng() * radius;
    const x = Math.cos(a) * r, z = Math.sin(a) * r;
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, heightAt(x, z) - 4, z);
    m.quaternion.copy(tilt);
    m.scale.setScalar(rng.range(0.7, 1.6));
    m.renderOrder = 15;
    group.add(m);
  }
  return { group, dispose() { geo.dispose(); mat.dispose(); } };
}

// ---------------------------------------------------------------------------
// The artifact
// ---------------------------------------------------------------------------

const beaconFrag = /* glsl */`
  precision mediump float;
  varying vec2 vU;
  uniform vec3 uColor; uniform float uTime; uniform float uAlpha;
  void main() {
    float f = pow(1.0 - vU.y, 2.4);
    float pulse = 0.62 + 0.38 * sin(uTime * 2.1 - vU.y * 7.0);
    gl_FragColor = vec4(uColor, f * pulse * 0.30 * uAlpha);
  }
`;
const beaconVert = /* glsl */`
  varying vec2 vU;
  void main() { vU = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }
`;

export function buildArtifact({ rng, noise, heightAt, position, name, description, accent }) {
  const group = new THREE.Object3D();
  const disposables = [];
  const col = new THREE.Color(accent);

  // plinth — a shattered stone stub that reads as deliberately placed
  const pParts = [];
  const base = chunk(noise, 3.0, 1.9, 3.0, 0.24, 11);
  base.translate(0, 0.85, 0);
  pParts.push(base);
  for (let i = 0; i < 5; i++) {
    const a = rng() * TAU, r = rng.range(1.7, 3.2);
    const s = chunk(noise, rng.range(0.7, 1.5), rng.range(0.4, 1.0), rng.range(0.7, 1.4), 0.3, 20 + i);
    s.rotateY(rng() * TAU);
    s.translate(Math.cos(a) * r, 0.25, Math.sin(a) * r);
    pParts.push(s);
  }
  const plinthGeo = merged(pParts);
  const plinthMat = new THREE.MeshStandardMaterial({ color: 0x59555a, roughness: 0.9, flatShading: true });
  const plinth = new THREE.Mesh(plinthGeo, plinthMat);
  plinth.castShadow = true; plinth.receiveShadow = true;
  group.add(plinth);
  disposables.push(plinthGeo, plinthMat);

  // the relic: a faceted core inside two canted rings
  const rParts = [];
  const core = new THREE.IcosahedronGeometry(0.34, 1);
  const cp = core.attributes.position;
  for (let i = 0; i < cp.count; i++) {
    const x = cp.getX(i), y = cp.getY(i), z = cp.getZ(i);
    const d = 1 + noise.fbm3(x * 3.0, y * 3.0, z * 3.0, 2) * 0.24;
    cp.setXYZ(i, x * d, y * d, z * d);
  }
  rParts.push(core);
  for (let i = 0; i < 2; i++) {
    const t = new THREE.TorusGeometry(0.48 + i * 0.13, 0.035, 4, 18);
    t.rotateX(Math.PI * 0.5 + i * 0.7);
    t.rotateZ(i * 1.1);
    rParts.push(t);
  }
  const relicGeo = merged(rParts);
  const relicMat = new THREE.MeshStandardMaterial({
    color: 0xf2f8ff, emissive: col.clone(), emissiveIntensity: 3.0,
    roughness: 0.25, metalness: 0.55, flatShading: true,
  });
  const relic = new THREE.Mesh(relicGeo, relicMat);
  relic.position.y = 2.9;
  relic.castShadow = true;
  group.add(relic);
  disposables.push(relicGeo, relicMat);

  // beacon column so it is findable from across the playfield
  const beaconGeo = new THREE.CylinderGeometry(0.30, 0.85, 22, 10, 1, true);
  beaconGeo.translate(0, 11, 0);
  const beaconMat = new THREE.ShaderMaterial({
    uniforms: { uColor: { value: col.clone() }, uTime: { value: 0 }, uAlpha: { value: 1 } },
    vertexShader: beaconVert, fragmentShader: beaconFrag,
    transparent: true, depthWrite: false, side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
  });
  const beacon = new THREE.Mesh(beaconGeo, beaconMat);
  beacon.renderOrder = 16;
  group.add(beacon);
  disposables.push(beaconGeo, beaconMat);

  const spriteTex = glowSprite({ size: 128, power: 2.6 });
  const glintMat = new THREE.SpriteMaterial({
    map: spriteTex, color: col.clone(), transparent: true,
    blending: THREE.AdditiveBlending, depthWrite: false, fog: false, opacity: 0.9,
  });
  const glint = new THREE.Sprite(glintMat);
  glint.position.y = 2.9;
  glint.scale.setScalar(5.0);
  glint.renderOrder = 17;
  group.add(glint);
  disposables.push(glintMat);

  const light = new THREE.PointLight(col.getHex(), 34, 40, 2);
  light.position.y = 3.1;
  group.add(light);

  group.position.copy(position);

  let collected = false;
  let anim = 0;

  const artifact = {
    object3D: group,
    position: position.clone(),
    name,
    description,
    collected: false,
    collect() {
      if (collected) return;
      collected = true;
      artifact.collected = true;
      bus.emit('audio:play', { name: 'artifact_pickup' });
      bus.emit('world:artifactfound', { name, description });
      bus.emit('interact:clear', { id: 'artifact' });
    },
    update(dt, t) {
      beaconMat.uniforms.uTime.value = t;
      relic.rotation.y = t * 0.5;
      relic.rotation.x = Math.sin(t * 0.37) * 0.22;
      relic.position.y = 2.9 + Math.sin(t * 1.1) * 0.16;
      glint.position.y = relic.position.y;
      const s = 4.4 + Math.sin(t * 2.3) * 1.1;
      glint.scale.setScalar(collected ? 0 : s);
      if (collected && anim < 1) {
        anim = Math.min(1, anim + dt * 0.9);
        relic.position.y = 2.9 + anim * 5.5;
        relic.scale.setScalar(Math.max(0.001, 1 - anim));
        relicMat.emissiveIntensity = 3.0 * (1 - anim) + 6 * (1 - anim) * anim * 4;
        beaconMat.uniforms.uAlpha.value = 1 - anim;
        light.intensity = 34 * (1 - anim);
        if (anim >= 1) { relic.visible = false; beacon.visible = false; light.visible = false; }
      }
    },
    // spriteTex comes from the shared texture cache — not ours to free
    dispose() { for (const d of disposables) d.dispose(); },
  };
  return artifact;
}
