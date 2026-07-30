// Renderer, camera, post-processing chain and the frame loop.

import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { FXAAShader } from 'three/addons/shaders/FXAAShader.js';

/**
 * Final grade: vignette, chromatic aberration, film grain, scanline-free
 * subtle CRT-ish tint, plus a full-screen flash/fade used for transit.
 */
const GradeShader = {
  uniforms: {
    tDiffuse: { value: null },
    uTime: { value: 0 },
    uVignette: { value: 1.05 },
    uAberration: { value: 0.0016 },
    uGrain: { value: 0.022 },
    uFlash: { value: 0.0 },
    uFlashColor: { value: new THREE.Color(1, 1, 1) },
    uFade: { value: 0.0 },
    uSaturation: { value: 1.06 },
    uLift: { value: new THREE.Color(0.006, 0.010, 0.018) },
    uGain: { value: new THREE.Color(1.0, 0.99, 0.97) },
  },
  vertexShader: /* glsl */`
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */`
    uniform sampler2D tDiffuse;
    uniform float uTime, uVignette, uAberration, uGrain, uFlash, uFade, uSaturation;
    uniform vec3 uFlashColor, uLift, uGain;
    varying vec2 vUv;

    float hash(vec2 p) {
      p = fract(p * vec2(443.897, 441.423));
      p += dot(p, p.yx + 19.19);
      return fract((p.x + p.y) * p.x);
    }

    void main() {
      vec2 uv = vUv;
      vec2 d = uv - 0.5;
      float r2 = dot(d, d);

      // chromatic aberration grows toward the edges
      float ab = uAberration * (0.25 + r2 * 3.0);
      vec3 col;
      col.r = texture2D(tDiffuse, uv + d * ab).r;
      col.g = texture2D(tDiffuse, uv).g;
      col.b = texture2D(tDiffuse, uv - d * ab).b;

      // lift / gain grade
      col = col * uGain + uLift;

      // saturation
      float l = dot(col, vec3(0.2126, 0.7152, 0.0722));
      col = mix(vec3(l), col, uSaturation);

      // vignette
      float vig = smoothstep(0.95, 0.18, r2 * uVignette);
      col *= mix(0.55, 1.0, vig);

      // animated grain
      float g = hash(uv * vec2(1920.0, 1080.0) + fract(uTime) * 91.7) - 0.5;
      col += g * uGrain * (1.25 - l * 0.6);

      // transit flash and fade-to-black
      col = mix(col, uFlashColor, clamp(uFlash, 0.0, 1.0));
      col *= (1.0 - clamp(uFade, 0.0, 1.0));

      gl_FragColor = vec4(col, 1.0);
    }
  `,
};

/**
 * A procedural stand-in for an HDRI. Metal is mostly reflection, so a
 * MeshStandardMaterial at high metalness with no environment renders almost
 * black no matter how many lights you point at it. We build a tiny scene —
 * a vertical gradient shell plus a few emissive panels standing in for
 * practicals — and prefilter it into a PMREM cube.
 */
function environmentScene(opts) {
  const { sky, ground, horizon, lamps, lampColor, lampPower } = opts;
  const scene = new THREE.Scene();

  const shell = new THREE.Mesh(
    new THREE.SphereGeometry(60, 24, 16),
    new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      uniforms: {
        uSky: { value: new THREE.Color(sky) },
        uHorizon: { value: new THREE.Color(horizon) },
        uGround: { value: new THREE.Color(ground) },
      },
      vertexShader: /* glsl */`
        varying vec3 vDir;
        void main() {
          vDir = normalize(position);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */`
        uniform vec3 uSky, uHorizon, uGround;
        varying vec3 vDir;
        void main() {
          float h = normalize(vDir).y;
          vec3 c = h > 0.0
            ? mix(uHorizon, uSky, pow(clamp(h, 0.0, 1.0), 0.55))
            : mix(uHorizon, uGround, pow(clamp(-h, 0.0, 1.0), 0.5));
          gl_FragColor = vec4(c, 1.0);
        }
      `,
    })
  );
  scene.add(shell);

  // Emissive panels give metal something with structure to reflect, which is
  // what actually makes it read as metal rather than as grey plastic.
  const lampMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(lampColor).multiplyScalar(lampPower) });
  const quad = new THREE.PlaneGeometry(1, 1);
  for (const [x, y, z, sx, sy] of lamps) {
    const m = new THREE.Mesh(quad, lampMat);
    m.position.set(x, y, z);
    m.scale.set(sx, sy, 1);
    m.lookAt(0, y * 0.35, 0);
    scene.add(m);
  }
  return { scene, dispose: () => { shell.geometry.dispose(); shell.material.dispose(); quad.dispose(); lampMat.dispose(); } };
}

/** Named environments. Worlds pick one; planets tint the exterior. */
const ENV_PRESETS = {
  chamber: {
    sky: 0x0a0f16, horizon: 0x14171c, ground: 0x0c0a08,
    lampColor: 0xffc07a, lampPower: 3.0,
    lamps: [
      [0, 26, 0, 26, 26], [22, 14, 10, 10, 6], [-20, 13, -12, 10, 6],
      [12, 8, -24, 8, 5], [-16, 9, 20, 8, 5],
    ],
  },
  exterior: {
    sky: 0x6d86a8, horizon: 0x9aa9bd, ground: 0x3a3229,
    lampColor: 0xfff2d8, lampPower: 6,
    lamps: [[30, 22, 14, 16, 16]],
  },
};

export class Engine {
  constructor(container) {
    this.container = container || document.body;

    this.renderer = new THREE.WebGLRenderer({
      antialias: false, // FXAA in the composer instead
      powerPreference: 'high-performance',
      stencil: false,
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.0;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.domElement.classList.add('game-canvas');
    this.container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(70, window.innerWidth / window.innerHeight, 0.05, 4000);
    this.camera.position.set(0, 1.7, 6);

    // ---- post chain ----
    const size = this.renderer.getDrawingBufferSize(new THREE.Vector2());
    this.composer = new EffectComposer(
      this.renderer,
      new THREE.WebGLRenderTarget(size.x, size.y, {
        type: THREE.HalfFloatType,
        samples: 0,
      })
    );
    this.renderPass = new RenderPass(this.scene, this.camera);
    this.composer.addPass(this.renderPass);

    // Threshold sits above the practical lighting so only genuine emissives
    // bloom — lower and the whole chamber hazes over.
    this.bloom = new UnrealBloomPass(new THREE.Vector2(size.x, size.y), 0.48, 0.68, 0.85);
    this.composer.addPass(this.bloom);

    this.fxaa = new ShaderPass(FXAAShader);
    this.composer.addPass(this.fxaa);

    this.grade = new ShaderPass(GradeShader);
    this.composer.addPass(this.grade);

    this.output = new OutputPass();
    this.composer.addPass(this.output);

    /** adaptive resolution scale — must exist before the first resize() */
    this._scale = 1;

    this._onResize = () => this.resize();
    window.addEventListener('resize', this._onResize);
    this.resize();

    // Draw-call accounting has to survive a multi-pass composer, so we reset
    // the counters once per frame instead of once per render() call.
    this.renderer.info.autoReset = false;

    /** Simulation speed multiplier. The automated playtest raises it so the
     *  dial sequence can be observed without waiting out real time. */
    this.timeScale = 1;
    /** scaled elapsed seconds — what every update(dt, elapsed) receives */
    this.elapsed = 0;

    this.clock = new THREE.Clock();
    this._updaters = [];
    this._running = false;
    this._frame = 0;
    this._fpsAcc = 0;
    this._fpsCount = 0;
    this.fps = 60;
    this._perfTimer = 0;
  }

  resize() {
    const w = window.innerWidth;
    const h = window.innerHeight;
    const pr = Math.min(window.devicePixelRatio, 2) * this._scale;
    this.renderer.setPixelRatio(pr);
    this.renderer.setSize(w, h);
    this.composer.setPixelRatio(pr);
    this.composer.setSize(w, h);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    const bw = w * pr, bh = h * pr;
    this.fxaa.material.uniforms.resolution.value.set(1 / bw, 1 / bh);
    this.bloom.resolution.set(bw, bh);
  }

  /** Register a per-frame callback: fn(dt, elapsed). */
  onUpdate(fn) {
    this._updaters.push(fn);
    return () => {
      const i = this._updaters.indexOf(fn);
      if (i >= 0) this._updaters.splice(i, 1);
    };
  }

  start() {
    if (this._running) return;
    this._running = true;
    this.clock.start();
    const loop = () => {
      if (!this._running) return;
      this._raf = requestAnimationFrame(loop);
      this.tick();
    };
    this._raf = requestAnimationFrame(loop);
  }

  stop() {
    this._running = false;
    if (this._raf) cancelAnimationFrame(this._raf);
  }

  tick() {
    const raw = Math.min(this.clock.getDelta(), 0.05);
    const dt = raw * this.timeScale;
    // Scaled clock, so animation driven by elapsed time stays in step with
    // animation driven by dt whatever the time scale is.
    this.elapsed += dt;
    const t = this.elapsed;
    this._frame++;
    this.renderer.info.reset();

    this.grade.uniforms.uTime.value = t;

    for (let i = 0; i < this._updaters.length; i++) this._updaters[i](dt, t);

    this.composer.render(dt);

    // --- adaptive resolution ---
    this._fpsAcc += dt;
    this._fpsCount++;
    if (this._fpsAcc > 0.5) {
      this.fps = this._fpsCount / this._fpsAcc;
      this._fpsAcc = 0;
      this._fpsCount = 0;
      this._perfTimer += 0.5;
      if (this._perfTimer > 2.0 && !this._resLocked) {
        this._perfTimer = 0;
        if (this.fps < 40 && this._scale > 0.62) {
          this._scale = Math.max(0.62, this._scale - 0.12);
          this.resize();
        } else if (this.fps > 58 && this._scale < 1) {
          this._scale = Math.min(1, this._scale + 0.06);
          this.resize();
        }
      }
    }
  }

  /**
   * Install a prefiltered procedural environment so metals reflect something.
   * `tint` (optional) recolours the exterior preset to match a planet's sky.
   * Results are cached — PMREM generation is not cheap.
   */
  applyEnvironment(preset = 'chamber', tint = null, intensity = 1) {
    if (!this._envCache) {
      this._envCache = new Map();
      this._pmrem = new THREE.PMREMGenerator(this.renderer);
    }
    const key = preset + (tint ? ':' + new THREE.Color(tint).getHexString() : '');
    let env = this._envCache.get(key);
    if (!env) {
      const base = ENV_PRESETS[preset] || ENV_PRESETS.chamber;
      const opts = { ...base };
      if (tint) {
        const c = new THREE.Color(tint);
        opts.sky = c.clone().multiplyScalar(1.1).getHex();
        opts.horizon = c.clone().lerp(new THREE.Color(0xffffff), 0.25).getHex();
        opts.ground = c.clone().multiplyScalar(0.35).getHex();
      }
      const built = environmentScene(opts);
      env = this._pmrem.fromScene(built.scene, 0.04).texture;
      built.dispose();
      this._envCache.set(key, env);
    }
    this.scene.environment = env;
    this.scene.environmentIntensity = intensity;
    return env;
  }

  /**
   * Pin the internal resolution scale (screenshot tooling uses this so
   * captures aren't taken at a degraded adaptive resolution).
   */
  lockResolution(scale = 1) {
    this._resLocked = true;
    this._scale = scale;
    this.resize();
  }

  /** Screen flash — used for the horizon opening and transit. */
  flash(intensity = 1, color = 0xffffff, decay = 1.6) {
    this.grade.uniforms.uFlashColor.value.set(color);
    this.grade.uniforms.uFlash.value = intensity;
    if (this._flashOff) this._flashOff();
    this._flashOff = this.onUpdate((dt) => {
      const u = this.grade.uniforms.uFlash;
      u.value = Math.max(0, u.value - dt * decay);
      if (u.value <= 0 && this._flashOff) { this._flashOff(); this._flashOff = null; }
    });
  }

  /** Set fade-to-black amount 0..1. */
  set fade(v) { this.grade.uniforms.uFade.value = v; }
  get fade() { return this.grade.uniforms.uFade.value; }

  dispose() {
    this.stop();
    window.removeEventListener('resize', this._onResize);
    this.renderer.dispose();
  }
}
