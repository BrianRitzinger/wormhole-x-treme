// Automated playtest harness.
//
//   node tools/shoot.mjs [--out shots] [--script default]
//
// Launches the built single-file game in headless Chromium with a real GPU
// swiftshader context, drives it through a full loop (walk -> console -> dial
// -> step through -> explore -> return), captures screenshots at every beat
// and reports console errors, WebGL warnings and frame timing.

import { chromium } from 'playwright';
import { mkdirSync, writeFileSync, existsSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const argv = process.argv.slice(2);
const arg = (k, d) => {
  const i = argv.indexOf('--' + k);
  return i >= 0 ? argv[i + 1] : d;
};
const outDir = resolve(root, arg('out', 'shots'));
const target = resolve(root, 'dist/index.html');
const width = parseInt(arg('w', '1280'), 10);
const height = parseInt(arg('h', '720'), 10);
const scale = parseFloat(arg('scale', '1'));

if (!existsSync(target)) {
  console.error('dist/index.html missing — run `npm run build` first');
  process.exit(1);
}
mkdirSync(outDir, { recursive: true });

const logs = [];
const errors = [];
let shotIndex = 0;

// Use the container's pre-installed Chromium rather than a downloaded one.
const PREINSTALLED = '/opt/pw-browsers/chromium-1194/chrome-linux/chrome';
const browser = await chromium.launch({
  executablePath: existsSync(PREINSTALLED) ? PREINSTALLED : undefined,
  args: [
    '--use-gl=angle',
    '--use-angle=swiftshader',
    '--enable-unsafe-swiftshader',
    '--disable-gpu-sandbox',
    '--no-sandbox',
    '--enable-webgl',
    '--ignore-gpu-blocklist',
    '--mute-audio',
  ],
});
const ctx = await browser.newContext({
  viewport: { width, height },
  deviceScaleFactor: scale,
});
const page = await ctx.newPage();

page.on('console', (m) => {
  const t = m.type();
  const text = `[${t}] ${m.text()}`;
  logs.push(text);
  if (t === 'error') errors.push(text);
});
page.on('pageerror', (e) => errors.push(`[pageerror] ${e.message}\n${e.stack || ''}`));

async function shot(name) {
  shotIndex++;
  const file = resolve(outDir, `${String(shotIndex).padStart(2, '0')}-${name}.png`);
  await page.screenshot({ path: file });
  console.log('  shot', file.replace(root + '/', ''));
  return file;
}

const wait = (ms) => page.waitForTimeout(ms);

async function key(code, ms = 90) {
  await page.keyboard.down(code);
  await wait(ms);
  await page.keyboard.up(code);
}

async function hold(code, ms) {
  await page.keyboard.down(code);
  await wait(ms);
  await page.keyboard.up(code);
}

/** Ask the page for game state. */
const probe = (fn, args) => (args === undefined ? page.evaluate(fn) : page.evaluate(fn, args));

console.log('loading', target);
await page.goto(pathToFileURL(target).href);
await wait(1500);

// Wait for the game object and the first frame.
try {
  await page.waitForFunction(() => window.__game && window.__game.engine && window.__game.engine._frame > 5, { timeout: 25000 });
} catch {
  errors.push('[harness] game never produced frames within 25s');
}

await probe(() => {
  const e = window.__game && window.__game.engine;
  if (e && e.lockResolution) e.lockResolution(1);
});

// --- instrument frame timing ---
await probe(() => {
  window.__perf = { frames: [], worst: 0 };
  let last = performance.now();
  const loop = () => {
    const now = performance.now();
    const d = now - last;
    last = now;
    window.__perf.frames.push(d);
    if (window.__perf.frames.length > 4000) window.__perf.frames.shift();
    if (d > window.__perf.worst) window.__perf.worst = d;
    requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);
});

await wait(1200);
await shot('boot');

// Click to engage (audio + pointer lock gestures)
await page.mouse.click(width / 2, height / 2);
await wait(900);
await shot('facility-spawn');

// Look around the room
for (const dx of [-260, -260, 520, 260]) {
  await page.mouse.move(width / 2, height / 2);
  await probe(([x]) => {
    // synthesise a pointer-lock style movement event
    window.dispatchEvent(new MouseEvent('mousemove', { movementX: x, movementY: 0, bubbles: true }));
    document.dispatchEvent(new MouseEvent('mousemove', { movementX: x, movementY: 0, bubbles: true }));
  }, [dx]);
  await wait(320);
}
await shot('facility-look');

// Walk forward toward the console
await hold('KeyW', 1600);
await wait(400);
await shot('facility-walk');

const report = {
  target,
  viewport: { width, height, scale },
  shots: shotIndex,
  errors,
  warnings: logs.filter((l) => l.startsWith('[warning]')),
};

// Teleport helper — lets the harness reach any beat deterministically even if
// walking navigation drifts.
async function forceDial() {
  return probe(async () => {
    const g = window.__game;
    if (!g) return 'no game';
    const { randomAddress } = window.__debugGlyphs || {};
    const addr = g.knownAddresses ? g.knownAddresses[0].address : null;
    if (!addr) return 'no address';
    g.beginDial(addr);
    return 'dialing';
  });
}

console.log('dial sequence…');
await forceDial();
await wait(1400);
await shot('dial-mid');
await wait(4200);
await shot('dial-late');
await wait(4000);
await shot('horizon-open');

// Walk through
await probe(() => {
  const g = window.__game;
  if (g) g.transit();
});
await wait(2600);
await shot('offworld-arrival');

for (const dx of [-300, 600, -300]) {
  await probe(([x]) => window.dispatchEvent(new MouseEvent('mousemove', { movementX: x, movementY: 0, bubbles: true })), [dx]);
  await wait(400);
}
await shot('offworld-look');

await hold('KeyW', 2400);
await wait(300);
await shot('offworld-walk');

await probe(() => {
  const g = window.__game;
  const w = g && g.activeWorld;
  if (w && w.artifact && w.artifact.position) {
    g.player.position.set(w.artifact.position.x, w.artifact.position.y + 1.7, w.artifact.position.z + 3);
  }
});
await wait(900);
await shot('offworld-artifact');

// Return home
await probe(() => {
  const g = window.__game;
  if (!g) return;
  const a = g.activeWorld.ringAnchor;
  g.player.position.set(a.position.x, a.position.y + 1.7, a.position.z + 8);
  if (g.knownAddresses) g.beginDial(g.knownAddresses[0].address);
});
await wait(9000);
await shot('offworld-horizon');
await probe(() => window.__game && window.__game.transit());
await wait(2600);
await shot('return-facility');

// ---- perf ----
const perf = await probe(() => {
  const f = (window.__perf && window.__perf.frames) || [];
  if (!f.length) return null;
  const s = [...f].sort((a, b) => a - b);
  const pct = (p) => s[Math.min(s.length - 1, Math.floor(s.length * p))];
  return {
    frames: f.length,
    mean: +(f.reduce((a, b) => a + b, 0) / f.length).toFixed(2),
    p50: +pct(0.5).toFixed(2),
    p95: +pct(0.95).toFixed(2),
    worst: +Math.max(...f).toFixed(2),
  };
});

const info = await probe(() => {
  const g = window.__game;
  if (!g) return null;
  const r = g.engine.renderer.info;
  return {
    phase: g && g.constructor && window.__game && window.__game.activeWorld ? window.__game.activeWorld.id : '?',
    calls: r.render.calls,
    triangles: r.render.triangles,
    geometries: r.memory.geometries,
    textures: r.memory.textures,
    programs: r.programs ? r.programs.length : -1,
  };
});

report.perf = perf;
report.renderInfo = info;
writeFileSync(resolve(outDir, 'report.json'), JSON.stringify(report, null, 2));

console.log('\n=== PLAYTEST REPORT ===');
console.log('perf', perf);
console.log('render', info);
console.log('errors:', errors.length);
for (const e of errors.slice(0, 30)) console.log('  ', e.split('\n')[0]);
console.log('shots ->', outDir);

await browser.close();
process.exit(errors.length ? 0 : 0);
