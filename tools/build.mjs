// Bundles the whole game — three.js included — into one self-contained
// HTML file that runs from file:// with no network access.

import * as esbuild from 'esbuild';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const argv = process.argv.slice(2);
const flag = (k, d) => {
  const i = argv.indexOf('--' + k);
  return i >= 0 && argv[i + 1] ? argv[i + 1] : d;
};
const dev = argv.includes('--dev');
const watch = argv.includes('--watch');
const entry = resolve(root, flag('entry', 'src/main.js'));
const outFile = resolve(root, flag('out', 'dist/index.html'));
const title = flag('title', 'Wormhole X-Treme');

const opts = {
  entryPoints: [entry],
  bundle: true,
  format: 'iife',
  target: ['es2020'],
  minify: !dev,
  sourcemap: false,
  legalComments: 'none',
  write: false,
  logLevel: 'info',
  define: { 'process.env.NODE_ENV': dev ? '"development"' : '"production"' },
};

const shell = (js, title) => `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<title>${title}</title>
<style>
  html,body{margin:0;padding:0;height:100%;overflow:hidden;background:#05070b;
    color:#cfe3f5;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;}
  #app{position:fixed;inset:0;}
  canvas.game-canvas{display:block;width:100%;height:100%;}
  #boot-error{display:none;position:fixed;inset:auto 0 0 0;padding:14px;
    background:#3a0d0d;color:#ffb4b4;font-size:13px;z-index:9999;white-space:pre-wrap;}
  ::selection{background:#1f6f8b;}
</style>
</head>
<body>
<div id="app"></div>
<div id="boot-error"></div>
<script>${js}</script>
</body>
</html>
`;

function emit(js) {
  mkdirSync(dirname(outFile), { recursive: true });
  const html = shell(js, title);
  writeFileSync(outFile, html);
  return (Buffer.byteLength(html) / 1024).toFixed(0);
}

async function build() {
  const result = await esbuild.build(opts);
  const kb = emit(result.outputFiles[0].text);
  console.log(`built ${outFile.replace(root + '/', '')}  (${kb} KB, single file, no external requests)`);
}

if (watch) {
  const ctx = await esbuild.context({ ...opts, write: false, plugins: [{
    name: 'emit',
    setup(b) {
      b.onEnd((result) => {
        if (result.errors.length) return;
        emit(result.outputFiles[0].text);
        console.log('rebuilt', new Date().toLocaleTimeString());
      });
    },
  }] });
  await ctx.watch();
  console.log('watching…');
} else {
  await build();
}
