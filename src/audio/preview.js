// Audio subsystem preview.
//
// There is nothing to look at in an audio module, so this page is a control
// surface: every sound key is a button, every ambience is a button, and the
// offline self-test runs automatically on load and prints its table to the
// console. `window.__audioTest` exposes the same triggers for automation.
//
//   node tools/build.mjs --dev --entry src/audio/preview.js --out dist/preview-audio.html
//   node tools/preview-shot.mjs --target dist/preview-audio.html --out shots/audio

import { startPreview } from '../core/preview.js';
import { bus } from '../core/bus.js';
import { AudioEngine, SOUND_KEYS, AMBIENCE_KEYS } from './audio.js';
import { selftest } from './selftest.js';

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const GROUPS = [
  ['UI', ['ui_click', 'ui_error', 'ui_confirm']],
  ['RING', ['ring_spin_start', 'ring_spin_loop', 'ring_spin_stop', 'chevron_lock', 'dial_fail']],
  ['WORMHOLE', ['horizon_burst', 'horizon_loop', 'horizon_close', 'transit']],
  ['WORLD', ['footstep_metal', 'footstep_concrete', 'footstep_dirt', 'klaxon',
    'artifact_pickup', 'console_hum']],
];

const CSS = `
#audio-panel{position:fixed;top:0;right:0;width:300px;max-height:100%;overflow:auto;z-index:50;
  background:rgba(8,11,15,.92);border-left:2px solid #3a4048;box-shadow:-8px 0 24px #0008;
  font:11px/1.45 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;color:#e8b21a;padding:10px 12px 24px}
#audio-panel h1{font-size:12px;letter-spacing:.18em;margin:0 0 8px;color:#ffc07a;
  border-bottom:1px solid #3a4048;padding-bottom:6px}
#audio-panel h2{font-size:10px;letter-spacing:.22em;margin:12px 0 5px;color:#7d848c}
#audio-panel button{display:block;width:100%;text-align:left;margin:2px 0;padding:4px 7px;
  background:#171c23;color:#e8b21a;border:1px solid #3a4048;cursor:pointer;
  font:inherit;letter-spacing:.06em}
#audio-panel button:hover{background:#232b35;color:#ffc07a;border-color:#7d848c}
#audio-panel button.on{background:#4a3a10;color:#ffd08a;border-color:#e8b21a}
#audio-panel .row{display:flex;gap:4px}
#audio-panel .row button{width:auto;flex:1;text-align:center}
#audio-panel .log{margin-top:10px;border-top:1px solid #3a4048;padding-top:8px;
  color:#8fd0a0;white-space:pre-wrap;font-size:10px;max-height:220px;overflow:auto}
#audio-panel .fail{color:#d0382c}
`;

function el(tag, parent, props) {
  const n = document.createElement(tag);
  if (props) Object.assign(n, props);
  if (parent) parent.appendChild(n);
  return n;
}

startPreview({
  distance: 14,
  targetY: 2,
  async setup({ scene, camera, THREE }) {
    const audio = new AudioEngine();
    await audio.resume();
    audio.setListener(camera);

    // Two visible emitters so positional playback can be heard as the camera
    // orbits: the ring at the origin, a console off to one side.
    const group = new THREE.Group();
    scene.add(group);
    const ringMat = new THREE.MeshStandardMaterial({ color: 0x241f1a, metalness: 0.9, roughness: 0.45 });
    const ringMesh = new THREE.Mesh(new THREE.TorusGeometry(4, 0.55, 8, 24), ringMat);
    ringMesh.position.y = 4.4;
    group.add(ringMesh);
    const conMat = new THREE.MeshStandardMaterial({ color: 0x7d848c, metalness: 0.6, roughness: 0.6 });
    const console3d = new THREE.Mesh(new THREE.BoxGeometry(1.6, 1.1, 0.9), conMat);
    console3d.position.set(6.5, 0.55, 3.0);
    group.add(console3d);
    const RING_POS = new THREE.Vector3(0, 4.4, 0);
    const CONSOLE_POS = console3d.position.clone();

    // --- control surface ---
    const panel = el('div', document.body, { id: 'audio-panel' });
    el('style', document.head).textContent = CSS;
    el('h1', panel).textContent = 'AUDIO — SYNTHESIS BENCH';

    const handles = new Map();
    const buttons = new Map();

    function trigger(key, opts) {
      const held = handles.get(key);
      if (held) { held.stop(); handles.delete(key); paint(key, false); return null; }
      const h = key === 'chevron_lock'
        ? audio.play(key, { index: (trigger._chev = ((trigger._chev || 0) + 1) % 7) })
        : audio.play(key, opts);
      if (h && h.sustained) { handles.set(key, h); paint(key, true); }
      return h;
    }
    function paint(key, on) {
      const b = buttons.get(key);
      if (b) b.classList.toggle('on', !!on);
    }

    for (const [title, keys] of GROUPS) {
      el('h2', panel).textContent = title;
      for (const key of keys) {
        const b = el('button', panel);
        b.textContent = key;
        b.onclick = () => { audio.resume(); trigger(key); };
        buttons.set(key, b);
      }
    }

    el('h2', panel).textContent = 'AMBIENCE (1.5s crossfade)';
    let ambKey = null;
    const ambButtons = new Map();
    for (const key of AMBIENCE_KEYS.concat(['(none)'])) {
      const b = el('button', panel);
      b.textContent = key;
      b.onclick = () => {
        audio.resume();
        ambKey = key === '(none)' ? null : key;
        audio.setAmbience(ambKey);
        for (const [k, bb] of ambButtons) bb.classList.toggle('on', k === key && ambKey);
      };
      ambButtons.set(key, b);
    }

    el('h2', panel).textContent = 'SPACE / MASTER';
    const spaceRow = el('div', panel, { className: 'row' });
    for (const s of ['chamber', 'outdoor']) {
      const b = el('button', spaceRow);
      b.textContent = s;
      b.classList.toggle('on', audio.space === s);
      b.onclick = () => {
        audio.setSpace(s);
        for (const c of spaceRow.children) c.classList.toggle('on', c.textContent === s);
      };
    }
    const ctlRow = el('div', panel, { className: 'row' });
    const muteB = el('button', ctlRow);
    muteB.textContent = 'mute';
    muteB.onclick = () => muteB.classList.toggle('on', audio.toggleMute());
    const stopB = el('button', ctlRow);
    stopB.textContent = 'stop all';
    stopB.onclick = () => {
      audio.stopAll();
      handles.clear();
      for (const [k] of buttons) paint(k, false);
      for (const [, bb] of ambButtons) bb.classList.remove('on');
      ambKey = null;
    };

    el('h2', panel).textContent = 'SCENARIOS';
    const scenarios = {
      dial_sequence: async () => {
        audio.resume();
        audio.setAmbience('facility');
        for (let i = 0; i < 7; i++) {
          const spin = audio.play('ring_spin_start');
          const loop = audio.play('ring_spin_loop', { rate: 1 + i * 0.04 });
          await wait(900 + 200 * ((i * 7) % 3));
          loop.stop(0.3);
          audio.play('ring_spin_stop');
          await wait(600);
          audio.playAt('chevron_lock', RING_POS, { index: i });
          void spin;
          await wait(700);
        }
        await wait(400);
        audio.play('horizon_burst');
        const hz = audio.play('horizon_loop');
        handles.set('horizon_loop', hz);
        paint('horizon_loop', true);
      },
      offworld_arrival: async () => {
        audio.resume();
        audio.play('transit');
        await wait(1800);
        audio.setSpace('outdoor');
        audio.setAmbience('wind');
        await wait(2500);
        audio.setAmbience('alien_eerie');
      },
      walk_cycle: async () => {
        audio.resume();
        for (const surface of ['concrete', 'concrete', 'metal', 'metal', 'metal', 'dirt', 'dirt', 'dirt']) {
          bus.emit('player:footstep', { surface });
          await wait(420);
        }
      },
    };
    for (const name of Object.keys(scenarios)) {
      const b = el('button', panel);
      b.textContent = name;
      b.onclick = scenarios[name];
    }

    el('h2', panel).textContent = 'VERIFY';
    const runB = el('button', panel);
    runB.textContent = 'run offline self-test';
    const log = el('div', panel, { className: 'log' });
    log.textContent = 'self-test queued…';

    async function runSelftest() {
      log.textContent = 'rendering…';
      const res = await selftest();
      window.__audioTest.results = res;
      const head = `${res.rows.length - res.failures.length}/${res.rows.length} passed`;
      log.innerHTML = '';
      el('div', log).textContent = head;
      for (const r of res.rows) {
        const d = el('div', log);
        d.className = r.pass ? '' : 'fail';
        d.textContent = `${r.pass ? '·' : '!'} ${r.name} dur=${r.duration} peak=${r.peak} rms=${r.rms}` +
          (r.notes ? ` — ${r.notes}` : '');
      }
      return res;
    }
    runB.onclick = runSelftest;

    /** Confirm the *real* (non-offline) context path builds every sound. */
    function handleCheck() {
      const out = { state: audio.ctx ? audio.ctx.state : 'none', bad: [], count: 0 };
      for (const key of SOUND_KEYS) {
        let h = null;
        try { h = audio.play(key, { gain: 0.0001, loop: false }); } catch (err) { out.bad.push(`${key}: threw ${err.message}`); continue; }
        if (!h || typeof h.stop !== 'function') { out.bad.push(`${key}: no handle`); continue; }
        try { h.stop(0.01); } catch (err) { out.bad.push(`${key}: stop threw ${err.message}`); }
        out.count++;
      }
      for (const key of AMBIENCE_KEYS) {
        try { audio.setAmbience(key, { fade: 0.05, gain: 0.0001 }); } catch (err) { out.bad.push(`amb ${key}: ${err.message}`); }
      }
      audio.setAmbience(null, { fade: 0.05 });
      out.active = audio._active.size;
      console.log('[audio] realtime handle check:', JSON.stringify(out));
      return out;
    }

    window.__audioTest = {
      engine: audio,
      keys: SOUND_KEYS.slice(),
      ambienceKeys: AMBIENCE_KEYS.slice(),
      results: null,
      play: (k, o) => audio.play(k, o),
      playAt: (k, p, o) => audio.playAt(k, p || RING_POS, o),
      trigger,
      stopAll: () => audio.stopAll(),
      ambience: (k) => audio.setAmbience(k),
      space: (k) => audio.setSpace(k),
      mute: () => audio.toggleMute(),
      selftest: runSelftest,
      handleCheck,
      scenarios,
      positions: { ring: RING_POS, console: CONSOLE_POS },
    };

    // Auto-verify on load: offline render table first, then the live path.
    setTimeout(async () => {
      try {
        await runSelftest();
        handleCheck();
      } catch (err) {
        console.error('[audio] selftest crashed', err);
      }
      window.__audioTest.done = true;
    }, 200);

    return {
      cameraTarget: new THREE.Vector3(0, 2.4, 0),
      actions: {
        selftest: runSelftest,
        handleCheck,
        chevrons: () => { for (let i = 0; i < 3; i++) setTimeout(() => audio.play('chevron_lock', { index: i }), i * 500); },
        burst: () => audio.play('horizon_burst'),
        dial: scenarios.dial_sequence,
      },
      update() {
        ringMesh.rotation.z += 0.004;
      },
    };
  },
});
