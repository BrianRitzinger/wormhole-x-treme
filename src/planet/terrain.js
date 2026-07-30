// Heightfield terrain built as a nested clipmap: one dense tile around the ring
// pad and a stack of coarser annuli out to the horizon. The player only ever
// walks the dense tile; the outer rings exist to close the skyline so there is
// never a visible edge of the world.

import * as THREE from 'three';
import { Noise, clamp, makeRNG } from '../core/rng.js';
import { normalFromHeight, grainCanvas } from '../core/textures.js';
import { shadeOut } from './biomes.js';

// half-extent, cell count. Each level's hole matches the previous extent.
const LEVELS = [
  { half: 96, cells: 128 },   // 1.50 m cells — the walkable playfield
  { half: 192, cells: 64 },   // 6 m
  { half: 384, cells: 64 },   // 12 m
  { half: 768, cells: 64 },   // 24 m
  { half: 1536, cells: 64 },  // 48 m
  { half: 3072, cells: 64 },  // 96 m — silhouette range
];

/** Near-white detail sheet: modulates the vertex colour without darkening it. */
function detailMaps(seed) {
  const h = grainCanvas(256, seed, 5, 9);
  const src = h.getContext('2d').getImageData(0, 0, 256, 256);
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const ctx = c.getContext('2d');
  const img = ctx.createImageData(256, 256);
  for (let i = 0; i < 256 * 256; i++) {
    const v = 186 + (src.data[i * 4] / 255) * 69;
    img.data[i * 4] = img.data[i * 4 + 1] = img.data[i * 4 + 2] = v | 0;
    img.data[i * 4 + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  const map = new THREE.CanvasTexture(c);
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 8;
  const normalMap = normalFromHeight(h, 1.5);
  const rough = new THREE.CanvasTexture(grainCanvas(256, seed + 17, 4, 16));
  rough.wrapS = rough.wrapT = THREE.RepeatWrapping;
  return { map, normalMap, roughnessMap: rough };
}

/**
 * @param {object} o
 * @param {(x:number,z:number)=>number} o.heightAt
 * @param {(x,z,h,up,out)=>void} o.shade
 * @param {number} o.glowColor
 */
export function buildTerrain({ heightAt, shade, glowColor, seed, roughness = 0.94 }) {
  const group = new THREE.Object3D();
  const tex = detailMaps(seed);

  const mat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness,
    metalness: 0.0,
    map: tex.map,
    normalMap: tex.normalMap,
    roughnessMap: tex.roughnessMap,
    normalScale: new THREE.Vector2(0.85, 0.85),
    emissive: new THREE.Color(0x000000),
  });
  const glow = new THREE.Color(glowColor || 0x000000);
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uGlowColor = { value: glow };
    sh.vertexShader = 'attribute float aGlow;\nvarying float vGlowF;\n' + sh.vertexShader
      .replace('#include <begin_vertex>', '#include <begin_vertex>\n  vGlowF = aGlow;');
    sh.fragmentShader = 'uniform vec3 uGlowColor;\nvarying float vGlowF;\n' + sh.fragmentShader
      .replace('#include <emissivemap_fragment>',
        '#include <emissivemap_fragment>\n  totalEmissiveRadiance += uGlowColor * vGlowF;');
  };

  const geometries = [];
  const meshes = [];

  for (let li = 0; li < LEVELS.length; li++) {
    const { half, cells } = LEVELS[li];
    const cell = (half * 2) / cells;
    const holeHalf = li === 0 ? 0 : LEVELS[li - 1].half;
    const g = buildLevel(half, cells, cell, holeHalf, heightAt, shade);
    const m = new THREE.Mesh(g, mat);
    m.receiveShadow = li < 2;
    m.castShadow = false;
    m.frustumCulled = true;
    m.renderOrder = -10 + li;
    geometries.push(g);
    meshes.push(m);
    group.add(m);
  }

  return {
    group,
    material: mat,
    meshes,
    dispose() {
      for (const g of geometries) g.dispose();
      mat.dispose();
      tex.map.dispose(); tex.normalMap.dispose(); tex.roughnessMap.dispose();
    },
  };
}

// ---------------------------------------------------------------------------

function buildLevel(half, cells, cell, holeHalf, heightAt, shade) {
  const n = cells + 1;
  const vcount = n * n;

  // count quads outside the hole first so the index buffer is exact
  const holeCells = holeHalf > 0 ? Math.round(holeHalf / cell) : 0;
  const lo = cells / 2 - holeCells, hi = cells / 2 + holeCells;

  const pos = new Float32Array(vcount * 3);
  const uv = new Float32Array(vcount * 2);

  for (let j = 0; j < n; j++) {
    const z = -half + j * cell;
    for (let i = 0; i < n; i++) {
      const x = -half + i * cell;
      const k = j * n + i;
      pos[k * 3] = x;
      pos[k * 3 + 1] = heightAt(x, z);
      pos[k * 3 + 2] = z;
      uv[k * 2] = x * 0.055;
      uv[k * 2 + 1] = z * 0.055;
    }
  }

  const idx = [];
  for (let j = 0; j < cells; j++) {
    for (let i = 0; i < cells; i++) {
      if (holeCells > 0 && i >= lo && i < hi && j >= lo && j < hi) continue;
      const a = j * n + i, b = a + 1, c = a + n, d = c + 1;
      idx.push(a, c, b, b, c, d);
    }
  }

  // Downward skirt around the outer boundary hides the seam against the next
  // coarser level without needing exact vertex stitching.
  const skirtDrop = Math.min(cell * 1.2, 46);
  const skirtBase = pos.length / 3;
  const skirtPos = [];
  const skirtUv = [];
  const edge = [];
  for (let i = 0; i < n; i++) edge.push(0 * n + i);
  for (let j = 1; j < n; j++) edge.push(j * n + (n - 1));
  for (let i = n - 2; i >= 0; i--) edge.push((n - 1) * n + i);
  for (let j = n - 2; j >= 1; j--) edge.push(j * n + 0);
  edge.push(0);
  for (const e of edge) {
    skirtPos.push(pos[e * 3], pos[e * 3 + 1] - skirtDrop, pos[e * 3 + 2]);
    skirtUv.push(uv[e * 2], uv[e * 2 + 1]);
  }
  for (let s = 0; s < edge.length - 1; s++) {
    const a = edge[s], b = edge[s + 1];
    const a2 = skirtBase + s, b2 = skirtBase + s + 1;
    idx.push(a, a2, b, b, a2, b2);
  }

  const totalV = vcount + edge.length;
  const P = new Float32Array(totalV * 3);
  const U = new Float32Array(totalV * 2);
  const CO = new Float32Array(totalV * 3);
  const GL = new Float32Array(totalV);
  P.set(pos); U.set(uv);
  P.set(skirtPos, vcount * 3); U.set(skirtUv, vcount * 2);

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(P, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(U, 2));
  geo.setIndex(idx);
  geo.computeVertexNormals();

  // colour after normals so slope comes straight off the real mesh normal
  const nrm = geo.attributes.normal.array;
  for (let k = 0; k < vcount; k++) {
    shade(P[k * 3], P[k * 3 + 2], P[k * 3 + 1], Math.abs(nrm[k * 3 + 1]), shadeOut);
    CO[k * 3] = shadeOut.r; CO[k * 3 + 1] = shadeOut.g; CO[k * 3 + 2] = shadeOut.b;
    GL[k] = shadeOut.glow;
  }
  for (let s = 0; s < edge.length; s++) {
    const e = edge[s], k = vcount + s;
    CO[k * 3] = CO[e * 3] * 0.55; CO[k * 3 + 1] = CO[e * 3 + 1] * 0.55; CO[k * 3 + 2] = CO[e * 3 + 2] * 0.55;
    GL[k] = 0;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(CO, 3));
  geo.setAttribute('aGlow', new THREE.BufferAttribute(GL, 1));
  geo.computeBoundingSphere();
  return geo;
}
