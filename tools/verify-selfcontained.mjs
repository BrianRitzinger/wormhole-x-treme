// Proves the shipped build is genuinely self-contained: one HTML file, no
// asset files, and no network access at runtime.
//
//   node tools/verify-selfcontained.mjs
//
// Static check: scan the bundle for anything that looks like a remote URL or
// an asset load. Runtime check: open the page with every outbound request
// blocked and confirm it still reaches a rendered frame.

import { chromium } from 'playwright';
import { readFileSync, existsSync, statSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const target = resolve(root, 'dist/index.html');
if (!existsSync(target)) {
  console.error('dist/index.html missing — run `npm run build` first');
  process.exit(1);
}

const html = readFileSync(target, 'utf8');
const failures = [];

// --- static scan ----------------------------------------------------------
// Only flag things that could actually cause a load. A URL inside a GLSL
// comment (three.js cites papers) or a CSS class that happens to be named
// `.hdr` are inert, so both patterns require a quoted string literal.
const patterns = [
  [/["'`]https?:\/\/(?!www\.w3\.org)[^"'`\s]+["'`]/g, 'URL in a string literal'],
  [/\bfetch\s*\(/g, 'fetch() call'],
  [/XMLHttpRequest/g, 'XMLHttpRequest'],
  [/new\s+Image\s*\(/g, 'Image() loader'],
  [/["'`][^"'`\s]*\.(png|jpe?g|gif|webp|hdr|exr|mp3|ogg|wav|glb|gltf|fbx|obj|ttf|woff2?)["'`]/gi, 'asset filename'],
  [/@font-face/g, '@font-face'],
  [/importScripts|new\s+WebSocket\s*\(/g, 'remote loader'],
];
for (const [re, label] of patterns) {
  const hits = [...html.matchAll(re)].map((m) => m[0]);
  const unique = [...new Set(hits)];
  if (unique.length) failures.push(`${label}: ${unique.slice(0, 5).join(', ')}${unique.length > 5 ? ` (+${unique.length - 5})` : ''}`);
}

const kb = (statSync(target).size / 1024).toFixed(0);
console.log(`bundle: dist/index.html, ${kb} KB, single file`);
console.log(`static scan: ${failures.length ? 'FAIL' : 'clean'}`);
for (const f of failures) console.log('  -', f);

// --- runtime check with the network cut ----------------------------------
const PREINSTALLED = '/opt/pw-browsers/chromium-1194/chrome-linux/chrome';
const browser = await chromium.launch({
  executablePath: existsSync(PREINSTALLED) ? PREINSTALLED : undefined,
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader',
    '--no-sandbox', '--disable-gpu-sandbox', '--mute-audio'],
});
const ctx = await browser.newContext();
const blocked = [];
// Block everything that is not the page itself.
await ctx.route('**/*', (route) => {
  const url = route.request().url();
  if (url.startsWith('file://') && url.endsWith('dist/index.html')) return route.continue();
  blocked.push(url);
  return route.abort();
});

const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });

page.setDefaultTimeout(180000);
await page.goto(pathToFileURL(target).href, { waitUntil: 'domcontentloaded', timeout: 180000 });

let framed = false;
try {
  await page.waitForFunction(() => window.__game && window.__game.engine && window.__game.engine._frame > 3, { timeout: 120000 });
  framed = true;
} catch { /* reported below */ }

console.log(`runtime with network blocked: ${framed ? 'renders' : 'FAILED TO RENDER'}`);
console.log(`outbound requests attempted: ${blocked.length}`);
for (const b of [...new Set(blocked)].slice(0, 10)) console.log('  -', b);
console.log(`console errors: ${errors.length}`);
for (const e of errors.slice(0, 8)) console.log('  -', e.split('\n')[0]);

await browser.close();

const ok = !failures.length && framed && blocked.length === 0 && errors.length === 0;
console.log(ok ? '\nSELF-CONTAINED: PASS' : '\nSELF-CONTAINED: FAIL');
process.exit(ok ? 0 : 1);
