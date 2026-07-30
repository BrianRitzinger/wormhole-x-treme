// Screenshot a subsystem preview page.
//
//   node tools/preview-shot.mjs --target dist/preview-ring.html --out shots/ring \
//        [--views "0.6,0.28,16;2.4,0.1,9"] [--actions "dial"] [--settle 1500] [--w 1280] [--h 720]
//
// Prints any console errors and basic render stats so a subsystem can be
// verified headlessly without the rest of the game existing.

import { chromium } from 'playwright';
import { mkdirSync, existsSync, writeFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const argv = process.argv.slice(2);
const arg = (k, d) => {
  const i = argv.indexOf('--' + k);
  return i >= 0 && argv[i + 1] !== undefined ? argv[i + 1] : d;
};

const target = resolve(root, arg('target', 'dist/index.html'));
const outDir = resolve(root, arg('out', 'shots/preview'));
const width = parseInt(arg('w', '1280'), 10);
const height = parseInt(arg('h', '720'), 10);
const settle = parseInt(arg('settle', '1800'), 10);
const views = arg('views', '0.6,0.25,16;2.3,0.15,11;1.4,0.75,22')
  .split(';').filter(Boolean).map((v) => v.split(',').map(Number));
const actions = arg('actions', '').split(',').filter(Boolean);
const actionDelay = parseInt(arg('actionDelay', '2500'), 10);

if (!existsSync(target)) {
  console.error('missing build:', target);
  process.exit(1);
}
mkdirSync(outDir, { recursive: true });

const PREINSTALLED = '/opt/pw-browsers/chromium-1194/chrome-linux/chrome';
const browser = await chromium.launch({
  executablePath: existsSync(PREINSTALLED) ? PREINSTALLED : undefined,
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader',
    '--no-sandbox', '--disable-gpu-sandbox', '--ignore-gpu-blocklist', '--mute-audio'],
});
const page = await (await browser.newContext({ viewport: { width, height } })).newPage();

const errors = [];
const logs = [];
page.on('pageerror', (e) => errors.push(`[pageerror] ${e.message}`));
page.on('console', (m) => {
  logs.push(`[${m.type()}] ${m.text()}`);
  if (m.type() === 'error') errors.push(`[console] ${m.text()}`);
});

page.setDefaultTimeout(180000);
await page.goto(pathToFileURL(target).href, { waitUntil: 'domcontentloaded', timeout: 180000 });
try {
  await page.waitForFunction(() => (window.__preview && window.__preview.ready) || (window.__game && window.__game.engine), { timeout: 30000 });
} catch {
  errors.push('[harness] preview never became ready');
}
// Screenshots must be full-resolution — this container renders through
// SwiftShader, which would otherwise trip the adaptive-resolution fallback.
await page.evaluate(() => {
  const e = (window.__preview && window.__preview.engine) || (window.__game && window.__game.engine);
  if (e && e.lockResolution) e.lockResolution(1);
});
await page.waitForTimeout(settle);

let n = 0;
async function shot(label) {
  n++;
  const p = resolve(outDir, `${String(n).padStart(2, '0')}-${label}.png`);
  await page.screenshot({ path: p });
  console.log('  ', p.replace(root + '/', ''));
}

for (let i = 0; i < views.length; i++) {
  const [y, p, d] = views[i];
  await page.evaluate(([yy, pp, dd]) => window.__preview && window.__preview.setView(yy, pp, dd), [y, p, d]);
  await page.waitForTimeout(500);
  await shot(`view${i + 1}`);
}

for (const a of actions) {
  await page.evaluate((name) => window.__preview && window.__preview.action(name), a);
  const steps = 4;
  for (let s = 0; s < steps; s++) {
    await page.waitForTimeout(actionDelay / steps);
    await shot(`${a}-t${s + 1}`);
  }
}

const stats = await page.evaluate(() => {
  const e = (window.__preview && window.__preview.engine) || (window.__game && window.__game.engine);
  if (!e) return null;
  const r = e.renderer.info;
  return {
    calls: r.render.calls, triangles: r.render.triangles,
    geometries: r.memory.geometries, textures: r.memory.textures,
    programs: r.programs ? r.programs.length : -1,
    fps: Math.round(e.fps), resScale: e._scale,
    canvas: [e.renderer.domElement.width, e.renderer.domElement.height],
  };
});

writeFileSync(resolve(outDir, 'report.json'), JSON.stringify({ target, stats, errors }, null, 2));
// Subsystems that verify by assertion rather than by image (audio, physics)
// report through the console, so keep the whole transcript.
writeFileSync(resolve(outDir, 'console.log'), logs.join('\n'));
console.log('\nstats', stats);
console.log('errors:', errors.length);
for (const e of errors.slice(0, 20)) console.log('  ', e);
await browser.close();
