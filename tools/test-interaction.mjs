// Focused interaction test. The full playtest can't reliably walk the player
// anywhere under a 1fps software rasteriser, so navigation failures there are
// ambiguous. This puts the player exactly where it needs to be and exercises
// the real chain: proximity -> interact:register -> player:interact ->
// openDialer, and the horizon walk-through test.

import { chromium } from 'playwright';
import { existsSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const target = resolve(root, 'dist/index.html');
const PRE = '/opt/pw-browsers/chromium-1194/chrome-linux/chrome';

const browser = await chromium.launch({
  executablePath: existsSync(PRE) ? PRE : undefined,
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader',
    '--no-sandbox', '--disable-gpu-sandbox', '--mute-audio'],
});
const page = await (await browser.newContext({ viewport: { width: 900, height: 520 } })).newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });

page.setDefaultTimeout(180000);
await page.goto(pathToFileURL(target).href, { waitUntil: 'domcontentloaded', timeout: 180000 });
await page.waitForFunction(() => window.__game?.engine?._frame > 5, { timeout: 120000 });
await page.evaluate(() => { window.__game.engine.lockResolution(0.5); window.__game.engine.timeScale = 10; });
await page.mouse.click(450, 260);
await page.waitForTimeout(1500);

const results = [];
const t = (name, pass, detail) => { results.push({ name, pass, detail }); };

// --- 1. standing at the console raises the prompt -------------------------
const prompt = await page.evaluate(async () => {
  const g = window.__game;
  const c = g.activeWorld.consoleAnchor.position;
  let seen = null;
  const { bus } = g.__bus || {};
  // `position` is the eye, derived from `feet` every update — writing to it is
  // silently reverted. Move the capsule instead.
  g.player.feet.set(c.x, g.activeWorld.heightAt(c.x, c.z + 1.6), c.z + 1.6);
  g.player.yaw = 0; // faces -Z, and the console sits at -Z from here
  await new Promise((r) => setTimeout(r, 900));
  const d = g.player.getDebugInfo ? g.player.getDebugInfo() : null;
  return { nearId: d ? d.nearId : 'no-debug', label: document.querySelector('.wx-prompt.on') ? 'visible' : 'hidden' };
});
t('console prompt appears when standing at the console',
  prompt.nearId === 'console' || prompt.label === 'visible', JSON.stringify(prompt));

// --- 2. pressing E opens the dialler --------------------------------------
await page.keyboard.press('KeyE');
await page.waitForTimeout(1200);
const opened = await page.evaluate(() => ({
  dialerOpen: window.__game.dialerOpen,
  domPresent: !!document.querySelector('.wx-dialer, .wx-console, [class*="dial"]'),
}));
t('E at the console opens the dialler', opened.dialerOpen === true, JSON.stringify(opened));

// --- 3. committing an address starts the ring -----------------------------
const dialed = await page.evaluate(async () => {
  const g = window.__game;
  g.beginDial(g.knownAddresses[0].address);
  await new Promise((r) => setTimeout(r, 1500));
  return { dialerClosed: g.dialerOpen === false, busy: g.busy };
});
t('committing an address closes the dialler and starts dialling',
  dialed.dialerClosed === true, JSON.stringify(dialed));

// The motor must still be audible while the band is turning — the fix has to
// stop the loop, not delete it.
//
// Wait for the band to actually be turning rather than sampling at a fixed
// wall-clock offset. Under SwiftShader the whole dial advances in ~0.5 s
// scaled steps, one per frame, so a fixed delay lands wherever the frame rate
// happens to put it — this assertion used to fail or pass on the host's speed
// rather than on the behaviour it is about.
let spinning = { spinLoops: 0, ringPhase: 'never-span' };
try {
  spinning = await page.waitForFunction(() => {
    const g = window.__game;
    if (g.ring._phase !== 'spin') return null;
    const live = [...(g.audio._active || [])].filter((h) => !h.stopped);
    return {
      spinLoops: live.filter((h) => h.name === 'ring_spin_loop').length,
      ringPhase: g.ring._phase,
    };
  }, { timeout: 60000 }).then((h) => h.jsonValue());
} catch { /* recorded by the assertion below */ }
t('the motor loop is audible while the band is turning',
  spinning.spinLoops >= 1, JSON.stringify(spinning));

// --- 4. the horizon eventually opens --------------------------------------
let horizonOpen = false;
try {
  await page.waitForFunction(() => window.__game.horizon.isOpen, { timeout: 150000 });
  horizonOpen = true;
} catch { /* recorded below */ }
t('the dial completes and the horizon opens', horizonOpen, '');

// The horizon announces itself on the bus; nothing used to be listening, so
// the wormhole formed in total silence.
// `horizon:open` lands at the end of the formation sequence, well after
// isOpen flips, so wait for the event rather than guessing a delay.
let humStarted = false;
try {
  await page.waitForFunction(() => !!window.__game._horizonLoop, { timeout: 90000 });
  humStarted = true;
} catch { /* reported in the row below */ }
const hzAudio = await page.evaluate(() => {
  const a = window.__game.audio;
  const live = [...(a._active || [])].filter((h) => !h.stopped);
  return {
    loopLive: live.filter((h) => h.name === 'horizon_loop').length,
    handleKept: !!window.__game._horizonLoop,
    names: live.map((h) => h.name),
  };
});
t('the horizon makes a sound and its hum is held by a stoppable handle',
  humStarted && hzAudio.loopLive >= 1 && hzAudio.handleKept, JSON.stringify(hzAudio));

// --- 5. the walk-through test itself ---------------------------------------
// Sustained WASD locomotion can't be simulated at ~1fps, so exercise the
// crossing predicate directly at the eye height a walking player actually has.
const crossing = await page.evaluate(() => {
  const g = window.__game;
  const a = g.ring.getAperture();
  const V = g.player.position.constructor;
  const eye = g.activeWorld.heightAt(a.center.x, a.center.z) + 1.7;
  const at = (dz, x = 0) => new V(x, eye, a.center.z + dz);
  return {
    open: g.horizon.isOpen,
    through: g.horizon.crossed(at(1.5), at(-1.5)),
    reverse: g.horizon.crossed(at(-1.5), at(1.5)),
    parallel: g.horizon.crossed(at(2.0), at(1.0)),
    offDisc: g.horizon.crossed(at(1.5, 9), at(-1.5, 9)),
  };
});
t('walking through the aperture registers as a crossing',
  crossing.through && crossing.reverse && !crossing.parallel && !crossing.offDisc,
  JSON.stringify(crossing));

// --- 6. no sustained voice outlives the dial --------------------------------
// The motor loop is started once per symbol. It used to go out through the
// fire-and-forget `audio:play` bus event, which discards the handle, so seven
// immortal drones stacked up per dial and rode through the wormhole with you.
const voices = await page.evaluate(() => {
  const a = window.__game.audio;
  const live = [...(a._active || [])].filter((h) => !h.stopped);
  const tally = {};
  for (const h of live) tally[h.name] = (tally[h.name] || 0) + 1;
  return {
    sustained: live.filter((h) => h.sustained).map((h) => h.name),
    spinLoops: live.filter((h) => h.name === 'ring_spin_loop').length,
    tally,
  };
});
t('the ring motor loop does not outlive the dial',
  voices.spinLoops === 0, JSON.stringify(voices));

console.log('\n=== INTERACTION TEST ===');
for (const r of results) console.log(`${r.pass ? 'PASS' : 'FAIL'}  ${r.name}${r.pass ? '' : '  -> ' + r.detail}`);
console.log(`errors: ${errors.length}`);
for (const e of errors.slice(0, 6)) console.log('  -', e.split('\n')[0]);
const failed = results.filter((r) => !r.pass).length;
console.log(`\n${results.length - failed}/${results.length} passed`);
await browser.close();
process.exit(failed ? 1 : 0);
