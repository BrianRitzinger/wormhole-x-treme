// Isolated preview for the operator interface.  Build + shoot:
//   node tools/build.mjs --dev --entry src/ui/preview.js --out dist/preview-ui.html
//   node tools/preview-shot.mjs --target dist/preview-ui.html --out shots/ui \
//     --views "0,0,10" --actions boot,dialer,dialerReturning,toast,subtitle,prompt,progress,addressbook,pause
//
// The 3D scene is deliberately minimal — just enough lit geometry behind the
// overlay to judge contrast and to prove the HUD never eats the mouse.

import * as THREE from 'three';
import { startPreview } from '../core/preview.js';
import { bus, Phase, setPhase, state } from '../core/bus.js';
import { randomAddress, ORIGIN_GLYPH } from '../core/glyphs.js';
import { UI } from './ui.js';

const KNOWN = [
  { address: randomAddress('first-light'), label: 'ARCHIVE ENTRY 001' },
  { address: randomAddress('second-sun'), label: 'ARCHIVE ENTRY 002' },
  { address: randomAddress('deep-quiet'), label: 'ARCHIVE ENTRY 003' },
];

const BOOK = [
  { address: randomAddress('first-light'), label: 'PALE ORCHARD' },
  { address: randomAddress('second-sun'), label: 'TWO SUNS / SALT FLAT' },
  { address: randomAddress('deep-quiet'), label: 'CINDER TERRACES' },
  { address: randomAddress('long-shadow'), label: 'THE LONG SHADOW' },
];

startPreview({
  distance: 10,
  targetY: 2,
  autoSpin: 0.05,
  background: 0x090c10,
  setup({ scene }) {
    // stand-in scenery: a dark faceted ring and a couple of blocks so the
    // overlay is judged against real rendered contrast, not flat black.
    const mat = new THREE.MeshStandardMaterial({ color: 0x241f1a, roughness: 0.55, metalness: 0.85 });
    const ring = new THREE.Mesh(new THREE.TorusGeometry(3.4, 0.42, 6, 9), mat);
    ring.position.y = 3.6;
    scene.add(ring);
    const inner = new THREE.Mesh(
      new THREE.CircleGeometry(3.0, 48),
      new THREE.MeshBasicMaterial({ color: 0x1d5f8c, transparent: true, opacity: 0.55 })
    );
    inner.position.set(0, 3.6, 0.05);
    scene.add(inner);
    const block = new THREE.Mesh(new THREE.BoxGeometry(2.4, 1.1, 1.4),
      new THREE.MeshStandardMaterial({ color: 0x3a4048, roughness: 0.9 }));
    block.position.set(-5.5, 0.55, 2.0);
    scene.add(block);

    const ui = new UI({ engine: null });
    state.recovered.length = 0;
    state.recovered.push(
      { name: 'BASALT CORE SAMPLE', description: 'Vitrified. Still warm.' },
      { name: 'LATTICE FRAGMENT', description: 'Machined; not by us.' }
    );

    setPhase(Phase.IDLE);
    ui.setObjective('Reach the dialling console on the chamber floor.');
    ui.setPrompt('[E] Use dialling console');

    const closeAll = () => {
      ui.hideBoot();
      ui.closeDialer();
      ui.hidePause();
      ui.hideAddressBook();
    };

    let progTimers = [];
    const clearProg = () => { progTimers.forEach(clearTimeout); progTimers = []; };

    const actions = {
      boot: () => { closeAll(); ui.showBoot(); },
      dialer: () => {
        closeAll();
        ui.openDialer({ known: KNOWN });
        // compose a partial address so the buffer is visibly half full
        const a = randomAddress('preview-partial');
        setTimeout(() => { ui._pick(a[0]); }, 260);
        setTimeout(() => { ui._pick(a[1]); }, 520);
        setTimeout(() => { ui._pick(a[2]); }, 780);
        setTimeout(() => { ui._pick(a[2]); }, 1040);  // rejected: duplicate
        setTimeout(() => { ui._pick(ORIGIN_GLYPH); }, 1400); // rejected: origin
        setTimeout(() => { ui._pick(a[3]); }, 1800);
      },
      dialerReturning: () => {
        closeAll();
        ui.openDialer({ known: KNOWN, returning: true });
      },
      toast: () => { closeAll(); ui.toast('RECOVERED — LATTICE FRAGMENT', 6000); },
      subtitle: () => { closeAll(); ui.subtitle('SYMBOL 3 LOCKED', 6000); },
      prompt: () => {
        closeAll();
        bus.emit('player:interactable', { id: 'console', label: 'Use dialling console' });
        ui.setObjective('Dial an address and step through the aperture.');
      },
      progress: () => {
        closeAll();
        clearProg();
        setPhase(Phase.DIALING);
        const addr = randomAddress('preview-lock');
        bus.emit('ring:spinstart', { index: 0 });
        for (let i = 0; i < addr.length; i++) {
          progTimers.push(setTimeout(() => {
            bus.emit('ring:chevronlock', { index: i, glyph: addr[i], ok: true });
            ui.subtitle('SYMBOL ' + (i + 1) + ' LOCKED', 900);
          }, 220 + i * 300));
        }
        progTimers.push(setTimeout(() => {
          bus.emit('ring:dialcomplete', { address: addr, ok: true });
          setPhase(Phase.OPEN);
          ui.toast('APERTURE ESTABLISHED', 3000);
        }, 220 + addr.length * 300));
      },
      addressbook: () => { closeAll(); ui.showAddressBook(BOOK); },
      pause: () => { closeAll(); ui.showPause(); },
      close: () => closeAll(),
    };

    return {
      cameraDistance: 10,
      update: (dt, t) => { ring.rotation.z += dt * 0.15; ui.update(dt, t); },
      actions,
      ui,
    };
  },
});
