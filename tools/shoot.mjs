// Automated playtest harness — drives a full loop through the built game and
// captures every beat, so a reviewer can judge the build without a GPU.
//
//   node tools/shoot.mjs [--out shots/run] [--w 1600] [--h 900] [--fast]
//
// It prefers real player input (click, walk, press E, click the dialler) and
// falls back to calling into window.__game when navigation can't reach a beat.

import { chromium } from 'playwright';
import { mkdirSync, writeFileSync, existsSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const argv = process.argv.slice(2);
const arg = (k, d) => {
  const i = argv.indexOf('--' + k);
  return i >= 0 && argv[i + 1] !== undefined ? argv[i + 1] : d;
};

const outDir = resolve(root, arg('out', 'shots/run'));
const target = resolve(root, arg('target', 'dist/index.html'));
const width = parseInt(arg('w', '1600'), 10);
const height = parseInt(arg('h', '900'), 10);

if (!existsSync(target)) {
  console.error('dist/index.html missing — run `npm run build` first');
  process.exit(1);
}
mkdirSync(outDir, { recursive: true });

const errors = [];
const warnings = [];
const beats = [];
let shotIndex = 0;

const PREINSTALLED = '/opt/pw-browsers/chromium-1194/chrome-linux/chrome';
const browser = await chromium.launch({
  executablePath: existsSync(PREINSTALLED) ? PREINSTALLED : undefined,
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader',
    '--disable-gpu-sandbox', '--no-sandbox', '--ignore-gpu-blocklist', '--mute-audio'],
});
const page = await (await browser.newContext({ viewport: { width, height } })).newPage();

page.on('console', (m) => {
  if (m.type() === 'error') errors.push(`[console] ${m.text()}`);
  else if (m.type() === 'warning') warnings.push(m.text());
});
page.on('pageerror', (e) => errors.push(`[pageerror] ${e.message}\n${(e.stack || '').split('\n').slice(0, 4).join('\n')}`));

const wait = (ms) => page.waitForTimeout(ms);
const probe = (fn, a) => (a === undefined ? page.evaluate(fn) : page.evaluate(fn, a));

async function shot(name, note) {
  shotIndex++;
  const file = `${String(shotIndex).padStart(2, '0')}-${name}.png`;
  await page.screenshot({ path: resolve(outDir, file) });
  const st = await stats();
  beats.push({ file, note: note || name, ...st });
  console.log(`  ${file}  calls=${st.calls} tris=${st.triangles} phase=${st.phase}`);
}

async function stats() {
  return probe(() => {
    const g = window.__game;
    if (!g) return { phase: '?', calls: -1, triangles: -1 };
    const r = g.engine.renderer.info;
    return {
      phase: (window.__phase || '?'),
      world: g.activeWorld ? g.activeWorld.id : '?',
      calls: r.render.calls,
      triangles: r.render.triangles,
      geometries: r.memory.geometries,
      textures: r.memory.textures,
      programs: r.programs ? r.programs.length : -1,
    };
  });
}

/** Simulated pointer-lock mouse look. */
async function look(dx, dy = 0, steps = 6) {
  for (let i = 0; i < steps; i++) {
    await probe(([x, y]) => {
      const ev = { movementX: x, movementY: y, bubbles: true };
      window.dispatchEvent(new MouseEvent('mousemove', ev));
      document.dispatchEvent(new MouseEvent('mousemove', ev));
      const c = document.querySelector('canvas.game-canvas');
      if (c) c.dispatchEvent(new MouseEvent('mousemove', ev));
    }, [dx / steps, dy / steps]);
    await wait(40);
  }
}

async function hold(code, ms) {
  await page.keyboard.down(code);
  await wait(ms);
  await page.keyboard.up(code);
}

console.log('loading', target.replace(root + '/', ''));
// Boot does a lot of procedural generation before the first frame; under the
// software rasteriser that can take a while, so don't wait for 'load'.
page.setDefaultTimeout(180000);
await page.goto(pathToFileURL(target).href, { waitUntil: 'domcontentloaded', timeout: 180000 });

try {
  await page.waitForFunction(() => window.__game && window.__game.engine && window.__game.engine._frame > 5, { timeout: 40000 });
} catch {
  errors.push('[harness] game produced no frames within 40s');
}

await probe(() => {
  const e = window.__game && window.__game.engine;
  if (e && e.lockResolution) e.lockResolution(1);
  // The software rasteriser runs at ~1fps, so real-time waits would never
  // reach the later beats. Advance simulated time faster instead.
  if (e) e.timeScale = 14;
  // mirror the phase onto the window for the stats probe
  if (window.__game) {
    const b = window.__game;
    window.__phase = 'BOOT';
    // the bus isn't exported to window, so poll the state object indirectly
    setInterval(() => {
      try { window.__phase = b.busy ? 'BUSY' : (b.dialerOpen ? 'DIALER' : (window.__phase || '')); } catch {}
    }, 200);
  }
  window.__perf = { frames: [] };
  let last = performance.now();
  const loop = () => {
    const n = performance.now();
    window.__perf.frames.push(n - last);
    last = n;
    if (window.__perf.frames.length > 6000) window.__perf.frames.shift();
    requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);
});

await wait(900);
await shot('boot', 'boot / title screen');

// engage — click for audio + pointer lock
await page.mouse.click(width / 2, height / 2);
await wait(1400);
await shot('spawn', 'first frame of the facility from the spawn point');

await look(-420); await shot('facility-left', 'facility, looking left');
await look(840); await shot('facility-right', 'facility, looking right');
await look(-420);
await look(0, -160); await shot('facility-up', 'facility ceiling');
await look(0, 160);

// walk toward the console using the world's own anchor
await probe(() => {
  const g = window.__game;
  const w = g.activeWorld;
  if (!w || !w.consoleAnchor || !g.player) return;
  const c = w.consoleAnchor.position;
  const p = g.player.position;
  const dx = c.x - p.x, dz = c.z - p.z;
  g.player.yaw = Math.atan2(-dx, -dz);
});
await wait(200);
await shot('facility-toward-console', 'looking at the dialling console');
await hold('KeyW', 2600);
await wait(300);
await shot('facility-at-console', 'standing at the console, interaction prompt should be visible');

// open the dialler for real
await page.keyboard.press('KeyE');
await wait(1200);
await shot('dialler', 'the dialling console interface');

// commit an address — click the UI if it exposes a hook, else drive the game
const dialled = await probe(() => {
  const g = window.__game;
  if (!g) return 'no game';
  if (!g.dialerOpen) return 'dialler did not open';
  return 'open';
});
if (dialled !== 'open') errors.push(`[harness] ${dialled}`);

await probe(() => {
  const g = window.__game;
  if (g && g.knownAddresses) g.beginDial(g.knownAddresses[0].address);
});

console.log('dialling…');
for (const [ms, name] of [[2500, 'dial-1'], [6000, 'dial-2'], [7000, 'dial-3'], [7000, 'dial-4'], [7000, 'dial-5'], [7000, 'dial-6'], [7000, 'dial-7']]) {
  await wait(ms);
  await shot(name, 'mid-dial: ring spinning / clamp engaging');
}

// wait for the horizon
try {
  await page.waitForFunction(() => window.__game && window.__game.horizon && window.__game.horizon.isOpen, { timeout: 60000 });
} catch {
  errors.push('[harness] horizon never opened');
}
await shot('horizon-burst', 'event horizon just after formation');
await wait(1500);
await shot('horizon-settled', 'event horizon settled');
await look(-260); await shot('horizon-angle', 'horizon seen from an angle');
await look(260);

// walk through
await hold('KeyW', 2600);
await wait(1200);
const wentThrough = await probe(() => window.__game && window.__game.activeWorld && window.__game.activeWorld.id !== 'facility');
if (!wentThrough) {
  errors.push('[harness] walking into the horizon did not transit — forcing');
  // Deliberately NOT returning the promise: page.evaluate awaits a returned
  // promise, which would block here until the whole transit had finished and
  // make the flight impossible to photograph.
  await probe(() => { window.__game.transit(); });
}

// The trip itself. The flight is 2.9 s of scaled time but advances one
// clamped 0.05 s step per frame, so under SwiftShader it spans tens of
// seconds of wall clock — plenty of frames to catch, and worth catching:
// it is the one beat the player cannot pause and look at.
// transit() is async and fades out and builds the destination world before
// the flight starts, so poll for the flight rather than sampling right after
// the call — the tunnel is not active yet at that point.
await page.waitForFunction(() => window.__game && window.__game.tunnel.active, { timeout: 120000 })
  .catch(() => errors.push('[harness] the tunnel never started'));
for (let i = 0; i < 4; i++) {
  if (!(await probe(() => window.__game.tunnel.active))) break;
  await shot(`tunnel-${i + 1}`, 'inside the wormhole');
  await wait(900);
}
await page.waitForFunction(() => window.__game && !window.__game.busy, { timeout: 90000 }).catch(
  () => errors.push('[harness] transit never finished')
);
await wait(1500);
await shot('arrival', 'first frame on the alien world');

await look(-500); await shot('offworld-left', 'alien world, looking left');
await look(1000); await shot('offworld-right', 'alien world, looking right');
await look(-500);
await look(0, -220); await shot('offworld-sky', 'the sky');
await look(0, 220);

await hold('KeyW', 2600);
await shot('offworld-walk', 'after walking away from the ring');

// find the artifact
await probe(() => {
  const g = window.__game;
  const w = g && g.activeWorld;
  if (w && w.artifact && w.artifact.position && g.player) {
    const a = w.artifact.position;
    g.player.position.set(a.x, (w.heightAt(a.x, a.z + 5) || 0) + 1.7, a.z + 5);
    g.player.yaw = Math.PI;
  }
});
await wait(1000);
await shot('artifact', 'the recoverable artifact');
await page.keyboard.press('KeyE');
await wait(1200);
await shot('artifact-taken', 'after recovering the artifact');

// dial home
await probe(() => {
  const g = window.__game;
  if (!g) return;
  const a = g.activeWorld.ringAnchor;
  g.player.position.set(a.position.x, (g.activeWorld.heightAt(a.position.x, a.position.z + 9) || 0) + 1.7, a.position.z + 9);
  g.player.yaw = Math.PI;
  g.beginDial(g.knownAddresses[0].address);
});
await wait(3000);
await shot('offworld-dial', 'dialling from the alien world');
try {
  await page.waitForFunction(() => window.__game && window.__game.horizon && window.__game.horizon.isOpen, { timeout: 70000 });
} catch {
  errors.push('[harness] offworld horizon never opened');
}
await wait(800);
await shot('offworld-horizon', 'aperture open on the alien world');
await probe(() => window.__game && window.__game.transit());
await wait(3200);
await shot('home', 'back in the facility');

// a second, different world to prove seed variety
await probe(() => {
  const g = window.__game;
  if (!g) return;
  g.pendingAddress = g.knownAddresses[2].address;
  g.state = 'facility';
});
for (let i = 1; i <= 3; i++) {
  await probe((n) => {
    const g = window.__game;
    if (!g) return;
    const key = g.knownAddresses[n].address.map((x) => x.toString(36).padStart(2, '0')).join('-');
    g.pendingAddress = g.knownAddresses[n].address;
    if (g.horizon.isOpen) return;
    g.horizon.isOpen = false;
  }, i);
  await probe((n) => {
    const g = window.__game;
    g.pendingAddress = g.knownAddresses[n].address;
    if (window.__game.activeWorld === window.__game.facility) window.__game.transit();
  }, i);
  await wait(3400);
  await shot(`world-variant-${i}`, `a different address — seed variety check`);
  await probe(() => {
    const g = window.__game;
    g.busy = false;
    if (g.activeWorld !== g.facility) g.transit();
  });
  await wait(3200);
}

const perf = await probe(() => {
  const f = (window.__perf && window.__perf.frames) || [];
  if (!f.length) return null;
  const s = [...f].sort((a, b) => a - b);
  const pct = (p) => s[Math.min(s.length - 1, Math.floor(s.length * p))];
  return {
    frames: f.length,
    meanMs: +(f.reduce((a, b) => a + b, 0) / f.length).toFixed(2),
    p50: +pct(0.5).toFixed(2), p95: +pct(0.95).toFixed(2),
    worst: +Math.max(...f).toFixed(2),
    note: 'software rasteriser — treat as relative only',
  };
});

const report = {
  target, viewport: { width, height }, perf,
  peakDrawCalls: Math.max(...beats.map((b) => b.calls || 0)),
  peakTriangles: Math.max(...beats.map((b) => b.triangles || 0)),
  beats, errors,
  warningSample: warnings.slice(0, 15),
};
writeFileSync(resolve(outDir, 'report.json'), JSON.stringify(report, null, 2));

console.log('\n=== PLAYTEST REPORT ===');
console.log('perf', perf);
console.log('peak draw calls', report.peakDrawCalls, ' peak triangles', report.peakTriangles);
console.log('errors:', errors.length);
for (const e of errors.slice(0, 25)) console.log('  ', e.split('\n')[0]);
console.log('shots ->', outDir.replace(root + '/', ''));

await browser.close();
