// Wormhole X-Treme — operator interface.
//
// Everything here is a DOM overlay styled as the amber/green phosphor terminal
// of a facility that has been running the same executive software since 1994:
// chunky bevelled steel panels, hairline engineering grids, scanlines, a
// screen-curvature vignette and a faint mains flicker. All CSS is injected
// from this module; there are no external assets of any kind — the 39 address
// glyphs are drawn procedurally into cached canvases from src/core/glyphs.js.
//
// Layout scale: every dimension is a multiple of `--u`, which is 1/128th of
// the viewport width or 1/72nd of its height, whichever is smaller. The whole
// interface therefore keeps its proportions from a small window up to 1080p.

import { bus, state, Phase } from '../core/bus.js';
import {
  GLYPH_COUNT, GLYPHS, ORIGIN_GLYPH, ADDRESS_LENGTH,
  drawGlyph, addressToString, randomAddress,
} from '../core/glyphs.js';
import { makeRNG } from '../core/rng.js';

/** Our installation. Invented — no relation to any existing work. */
const SITE = 'BLACKMERE';
const SITE_LINE = 'BLACKMERE DEEP SITE / SUBLEVEL 9';
const EXEC = 'APERTURE CONTROL EXECUTIVE  v3.11.7';

const DEST_LENGTH = ADDRESS_LENGTH - 1;      // six chosen symbols
const CAT_COLS = 13;                          // 39 glyphs = three banks of thirteen
const SRC_SIZE = 144;                         // backing resolution of a cached glyph

/** Colours, matched to the art bible. */
const C = {
  amber: '#ffbe4a',
  dim: '#9a7326',
  lock: '#b8f4ff',   // same pale cyan the ring burns when a symbol locks
  green: '#8fe6a4',
  red: '#ff6249',
};

// ---------------------------------------------------------------------------
// tiny DOM helpers

function el(tag, cls, txt) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (txt != null) n.textContent = txt;
  return n;
}
function add(parent, tag, cls, txt) {
  const n = el(tag, cls, txt);
  parent.appendChild(n);
  return n;
}

// ---------------------------------------------------------------------------
// Character-by-character typer with a block cursor. Non-blocking: it is
// advanced by the UI tick, and can be reset or skipped at any moment.

class Typer {
  constructor(host, opts = {}) {
    this.host = host;
    this.cps = opts.cps || 110;
    this.gap = opts.gap ?? 0.06;      // pause between lines, seconds
    this.maxLines = opts.maxLines || 64;
    this.queue = [];
    this.cur = null;
    this.shown = 0;
    this.acc = 0;
    this.pause = 0;
    this.curEl = null;
    this.cursor = el('i', 'wx-cur');
    this.onIdle = null;
  }
  reset() {
    this.queue.length = 0;
    this.cur = null;
    this.curEl = null;
    this.shown = 0;
    this.acc = 0;
    this.pause = 0;
    if (this.host) this.host.textContent = '';
  }
  push(text, cls) {
    this.queue.push({ t: String(text ?? ''), c: cls || '' });
    return this;
  }
  /** Finish everything immediately (used when a screen is dismissed early). */
  flush() {
    if (this.cur) { this.shown = this.cur.t.length; this._paint(); this._advance(); }
    while (this.queue.length) {
      this.cur = this.queue.shift();
      this.curEl = null;
      this.shown = this.cur.t.length;
      this._paint();
      this._advance();
    }
  }
  get busy() { return !!this.cur || this.queue.length > 0; }
  tick(dt) {
    if (!this.host) return;
    if (this.pause > 0) { this.pause -= dt; return; }
    if (!this.cur) {
      if (!this.queue.length) return;
      this.cur = this.queue.shift();
      this.curEl = null;
      this.shown = 0;
      this.acc = 0;
      this._paint();
      return;
    }
    this.acc += dt * this.cps;
    let changed = false;
    while (this.acc >= 1 && this.shown < this.cur.t.length) {
      this.shown++; this.acc -= 1; changed = true;
    }
    if (changed) this._paint();
    if (this.shown >= this.cur.t.length) {
      this._advance();
      this.pause = this.gap;
      if (!this.busy && this.onIdle) { const f = this.onIdle; this.onIdle = null; f(); }
    }
  }
  _paint() {
    if (!this.curEl) {
      this.curEl = add(this.host, 'div', 'wx-line ' + this.cur.c);
      while (this.host.childElementCount > this.maxLines) this.host.removeChild(this.host.firstChild);
    }
    this.curEl.textContent = this.cur.t.slice(0, this.shown);
    this.curEl.appendChild(this.cursor);
    if (this.host.scrollHeight > this.host.clientHeight) this.host.scrollTop = this.host.scrollHeight;
  }
  _advance() {
    if (this.curEl && this.cursor.parentNode === this.curEl) this.curEl.removeChild(this.cursor);
    this.cur = null;
    this.curEl = null;
  }
}

// ---------------------------------------------------------------------------

const CSS = `
.wx-root{
  --u: clamp(5px, min(0.78125vw, 1.38889vh), 26px);
  --amber:${C.amber}; --dim:${C.dim}; --lock:${C.lock}; --grn:${C.green}; --red:${C.red};
  --ink:#0b0e0a; --steel:#1b2118; --edge:#39422f;
  position:fixed; inset:0; z-index:30; pointer-events:none;
  font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;
  font-size:calc(var(--u)*1.25); line-height:1.45; color:var(--amber);
  letter-spacing:.06em; -webkit-font-smoothing:antialiased;
  text-shadow:0 0 calc(var(--u)*.55) rgba(255,170,60,.45);
  user-select:none;
}
.wx-root *{box-sizing:border-box;}

/* ---- shared panel chrome: bevelled steel with an engineering grid ------- */
.wx-panel{
  position:relative;
  background:
    linear-gradient(180deg, rgba(255,200,110,.055), rgba(0,0,0,0) 38%),
    repeating-linear-gradient(0deg, rgba(150,210,160,.05) 0 1px, transparent 1px calc(var(--u)*1.4)),
    repeating-linear-gradient(90deg, rgba(150,210,160,.05) 0 1px, transparent 1px calc(var(--u)*1.4)),
    linear-gradient(180deg,#161c14,#0d110c);
  border:calc(var(--u)*.22) solid #29311f;
  box-shadow:
    inset calc(var(--u)*.2) calc(var(--u)*.2) 0 rgba(255,225,160,.10),
    inset calc(var(--u)*-.2) calc(var(--u)*-.2) 0 rgba(0,0,0,.8),
    inset 0 0 calc(var(--u)*4) rgba(0,0,0,.55),
    0 calc(var(--u)*.5) calc(var(--u)*2.4) rgba(0,0,0,.72);
}
.wx-panel::before{ /* corner rivets */
  content:''; position:absolute; inset:calc(var(--u)*.45); pointer-events:none;
  border:1px solid rgba(255,200,110,.09);
}
.wx-scan::after{
  content:''; position:absolute; inset:0; pointer-events:none; z-index:5;
  background:repeating-linear-gradient(180deg, rgba(0,0,0,.34) 0 1px, rgba(0,0,0,0) 1px 3px);
  mix-blend-mode:multiply;
}
.wx-flick{animation:wx-flick 7s infinite steps(1);}
@keyframes wx-flick{
  0%,42%{opacity:1} 43%{opacity:.93} 44%{opacity:1}
  71%{opacity:.96} 72%{opacity:1} 88%{opacity:.94} 89%,100%{opacity:1}
}

/* title strip: inverse-video machine label */
.wx-title{
  display:flex; align-items:center; justify-content:space-between; gap:calc(var(--u)*1);
  background:linear-gradient(180deg,#d29c2a,#8a5f11);
  color:#100d05; text-shadow:none; font-size:calc(var(--u)*1.15); font-weight:700;
  letter-spacing:.3em; text-transform:uppercase;
  padding:calc(var(--u)*.35) calc(var(--u)*.9);
  box-shadow:inset 0 1px 0 rgba(255,240,200,.55), inset 0 -1px 0 rgba(0,0,0,.5);
}
.wx-title .r{font-weight:400; letter-spacing:.16em; opacity:.8;}
.wx-label{
  font-size:calc(var(--u)*1.02); letter-spacing:.34em; color:var(--dim);
  text-transform:uppercase; padding:calc(var(--u)*.3) 0;
  display:flex; align-items:center; gap:calc(var(--u)*.7);
}
.wx-label::after{content:''; flex:1; height:1px; background:linear-gradient(90deg,rgba(255,190,74,.35),rgba(255,190,74,0));}
.wx-cur{display:inline-block; width:.6em; height:1.02em; margin-left:.12em;
  background:var(--amber); vertical-align:-.16em; animation:wx-blink 1.05s steps(1) infinite;}
@keyframes wx-blink{0%,55%{opacity:1}56%,100%{opacity:0}}
.wx-line{white-space:pre-wrap;}
.wx-line.ok{color:var(--grn);} .wx-line.bad{color:var(--red);} .wx-line.hi{color:#ffe2a8;}
.wx-line.mut{color:var(--dim);}

/* ---- overlays ---------------------------------------------------------- */
.wx-ov{position:absolute; inset:0; display:flex; align-items:center; justify-content:center;
  opacity:0; visibility:hidden; pointer-events:none; transition:opacity .38s ease;}
.wx-ov.on{opacity:1; visibility:visible; pointer-events:auto;}
.wx-dim{background:radial-gradient(120% 90% at 50% 45%, rgba(6,9,6,.72), rgba(2,4,2,.94));}

/* global CRT treatment, only while a full screen is up */
.wx-crt{position:absolute; inset:0; pointer-events:none; opacity:0; transition:opacity .4s; z-index:60;}
.wx-crt.on{opacity:1;}
.wx-crt .v{position:absolute; inset:0;
  background:
    radial-gradient(115% 88% at 50% 50%, rgba(0,0,0,0) 52%, rgba(0,0,0,.5) 82%, rgba(0,0,0,.92) 100%),
    radial-gradient(150% 60% at 50% -12%, rgba(255,200,120,.05), rgba(0,0,0,0) 60%);}
.wx-crt .s{position:absolute; inset:0; opacity:.5;
  background:repeating-linear-gradient(180deg, rgba(0,0,0,.42) 0 1px, rgba(0,0,0,0) 1px 3px);}
.wx-crt .f{position:absolute; inset:0; background:rgba(255,190,90,.03); animation:wx-flick 5s infinite steps(1);}

/* ---- HUD --------------------------------------------------------------- */
.wx-obj{position:absolute; left:calc(var(--u)*2.2); top:calc(var(--u)*2.0);
  display:none; align-items:stretch; max-width:46vw;}
.wx-obj.on{display:flex;}
.wx-obj .bar{width:calc(var(--u)*.5); background:linear-gradient(180deg,var(--amber),rgba(255,190,74,.15));
  animation:wx-objbar 2.4s ease-in-out infinite;}
@keyframes wx-objbar{0%,100%{opacity:.35}50%{opacity:1}}
.wx-obj .bx{background:linear-gradient(180deg,rgba(18,24,16,.86),rgba(8,11,7,.86));
  border:1px solid rgba(255,190,74,.22); border-left:0;
  padding:calc(var(--u)*.5) calc(var(--u)*1.1) calc(var(--u)*.55);}
.wx-obj .k{font-size:calc(var(--u)*.92); letter-spacing:.34em; color:var(--dim);}
.wx-obj .t{font-size:calc(var(--u)*1.28); color:#ffdca0;}

.wx-toast{position:absolute; left:0; right:0; top:16%; text-align:center; opacity:0;
  transition:opacity .45s ease;}
.wx-toast.on{opacity:1;}
.wx-toast .rule{height:calc(var(--u)*.16); margin:0 auto calc(var(--u)*.9);
  background:linear-gradient(90deg,rgba(255,190,74,0),var(--amber),rgba(255,190,74,0));
  width:0; transition:width .6s cubic-bezier(.2,.8,.2,1);}
.wx-toast.on .rule{width:min(74vw, calc(var(--u)*76));}
.wx-toast .rule.b{margin:calc(var(--u)*.9) auto 0;}
.wx-toast .t{font-size:calc(var(--u)*3.0); letter-spacing:.42em; text-indent:.42em;
  /* The arrival title card lands on whatever sky the world has, including a
     white snow field — keep a dark shadow under the amber glow. */
  color:#ffe6b4; text-shadow:0 0 calc(var(--u)*1.6) rgba(255,170,60,.7),
    0 calc(var(--u)*.1) calc(var(--u)*.5) rgba(0,0,0,.95);}
.wx-toast .s{font-size:calc(var(--u)*1.1); letter-spacing:.42em; color:var(--dim); margin-top:calc(var(--u)*.5);}

.wx-sub{position:absolute; left:0; right:0; bottom:16%; text-align:center; opacity:0;
  transition:opacity .25s;}
.wx-sub.on{opacity:1;}
.wx-sub span{display:inline-block; padding:calc(var(--u)*.32) calc(var(--u)*1.5);
  background:linear-gradient(180deg,rgba(16,22,14,.9),rgba(6,9,6,.9));
  border-top:1px solid rgba(255,190,74,.35); border-bottom:1px solid rgba(255,190,74,.35);
  font-size:calc(var(--u)*1.24); letter-spacing:.34em; color:#ffdca0;}

.wx-prompt{position:absolute; left:0; right:0; top:57%; text-align:center; opacity:0;
  transition:opacity .18s;}
.wx-prompt.on{opacity:1;}
.wx-prompt .k{display:inline-block; min-width:calc(var(--u)*2.4); margin-right:calc(var(--u)*.8);
  padding:calc(var(--u)*.1) calc(var(--u)*.55);
  background:linear-gradient(180deg,#2d3524,#151a11); border:1px solid var(--edge);
  box-shadow:inset 1px 1px 0 rgba(255,225,160,.2), 0 calc(var(--u)*.18) 0 rgba(0,0,0,.7);
  color:#ffe2a8;}
/* The prompt floats over the world, so it has to survive a snow field as well
   as a dark chamber: a soft dark plate behind it plus a hard shadow. */
.wx-prompt .t{font-size:calc(var(--u)*1.3); letter-spacing:.2em; color:#ffe6b4;
  padding:calc(var(--u)*.16) calc(var(--u)*.7);
  background:rgba(6,9,13,.62); border:1px solid rgba(255,220,160,.16);
  text-shadow:0 1px 2px rgba(0,0,0,.95), 0 0 calc(var(--u)*.7) rgba(0,0,0,.8);}

.wx-ret{position:absolute; left:50%; top:50%; width:calc(var(--u)*2.2); height:calc(var(--u)*2.2);
  margin:calc(var(--u)*-1.1) 0 0 calc(var(--u)*-1.1); opacity:0; transition:opacity .25s;}
.wx-ret.on{opacity:.85;}
.wx-ret i{position:absolute; background:var(--amber); box-shadow:0 0 calc(var(--u)*.5) rgba(255,190,74,.8);}
.wx-ret .h{left:0; right:0; top:50%; height:1px; margin-top:-.5px;
  clip-path:polygon(0 0,32% 0,32% 100%,0 100%,100% 100%,68% 100%,68% 0,100% 0);}
.wx-ret .v{top:0; bottom:0; left:50%; width:1px; margin-left:-.5px;
  clip-path:polygon(0 0,100% 0,100% 32%,0 32%,0 68%,100% 68%,100% 100%,0 100%);}
.wx-ret .d{left:50%; top:50%; width:calc(var(--u)*.22); height:calc(var(--u)*.22);
  margin:calc(var(--u)*-.11) 0 0 calc(var(--u)*-.11);}

/* HUD blackout — while the player is between worlds there is no world for
   the objective, the reticle or the interaction prompt to refer to. */
.wx-root.wx-nohud .wx-obj,
.wx-root.wx-nohud .wx-ret,
.wx-root.wx-nohud .wx-prompt,
.wx-root.wx-nohud .wx-prog{opacity:0 !important; transition:opacity .18s ease;}

/* dial progress readout */
.wx-prog{position:absolute; right:calc(var(--u)*2.2); bottom:calc(var(--u)*2.2);
  width:calc(var(--u)*30); padding:calc(var(--u)*.7); opacity:0; transform:translateY(calc(var(--u)*.8));
  transition:opacity .3s, transform .3s;}
.wx-prog.on{opacity:1; transform:none;}
.wx-prog .hd{display:flex; justify-content:space-between; font-size:calc(var(--u)*.95);
  letter-spacing:.28em; color:var(--dim); margin-bottom:calc(var(--u)*.5);}
.wx-prog .row{display:grid; grid-template-columns:repeat(7,1fr); gap:calc(var(--u)*.35);}
.wx-prog .c{position:relative; aspect-ratio:1; background:#080b07;
  border:1px solid #2b3322; box-shadow:inset 1px 1px 0 rgba(255,225,160,.08), inset -1px -1px 0 rgba(0,0,0,.7);}
.wx-prog .c canvas{position:absolute; inset:8%; width:84%; height:84%; opacity:0; transition:opacity .18s;}
.wx-prog .c.set{border-color:#3f6f7a; box-shadow:inset 0 0 calc(var(--u)*.9) rgba(184,244,255,.4);}
.wx-prog .c.set canvas{opacity:1;}
.wx-prog .c.set::after{content:''; position:absolute; left:12%; right:12%; bottom:-1px; height:calc(var(--u)*.18);
  background:var(--lock); box-shadow:0 0 calc(var(--u)*.7) var(--lock);}
.wx-prog .c.fail{border-color:#7a3128; box-shadow:inset 0 0 calc(var(--u)*.9) rgba(255,98,73,.5);}

/* ---- boot screen ------------------------------------------------------- */
.wx-boot{background:#04060a;}
.wx-bootw{width:calc(var(--u)*92); max-width:96vw; padding:calc(var(--u)*1.6) calc(var(--u)*2);}
.wx-boot .hdr{display:flex; justify-content:space-between; align-items:flex-end;
  border-bottom:calc(var(--u)*.2) solid rgba(255,190,74,.35); padding-bottom:calc(var(--u)*.6);}
.wx-boot .hdr .a{font-size:calc(var(--u)*2.0); letter-spacing:.4em; color:#ffdca0;}
.wx-boot .hdr .b{font-size:calc(var(--u)*1.0); letter-spacing:.2em; color:var(--dim); text-align:right;}
.wx-boot .log{height:calc(var(--u)*22); overflow:hidden; margin-top:calc(var(--u)*1.0);
  font-size:calc(var(--u)*1.22); color:#d6b063;}
.wx-boot .bar{position:relative; height:calc(var(--u)*1.5); margin-top:calc(var(--u)*.6);
  background:#080b07; border:1px solid #2f3823;
  box-shadow:inset 1px 1px 0 rgba(0,0,0,.9), inset -1px -1px 0 rgba(255,225,160,.08);}
.wx-boot .bar i{position:absolute; left:1px; top:1px; bottom:1px; width:0%;
  background:repeating-linear-gradient(90deg,var(--amber) 0 calc(var(--u)*.55), rgba(255,190,74,.25) calc(var(--u)*.55) calc(var(--u)*.75));
  box-shadow:0 0 calc(var(--u)*.9) rgba(255,190,74,.55); transition:width .35s linear;}
.wx-boot .pct{display:flex; justify-content:space-between; font-size:calc(var(--u)*1.0);
  letter-spacing:.26em; color:var(--dim); margin-top:calc(var(--u)*.35);}
.wx-legend{display:grid; grid-template-columns:repeat(3,1fr); gap:calc(var(--u)*.5) calc(var(--u)*1.4);
  margin-top:calc(var(--u)*1.2); padding-top:calc(var(--u)*1.0); border-top:1px solid rgba(255,190,74,.2);}
.wx-legend .i{display:flex; align-items:center; gap:calc(var(--u)*.7); font-size:calc(var(--u)*1.05);}
.wx-legend .kc{min-width:calc(var(--u)*7.2); text-align:center; color:#ffe2a8;
  padding:calc(var(--u)*.14) calc(var(--u)*.5); background:linear-gradient(180deg,#2d3524,#151a11);
  border:1px solid var(--edge); box-shadow:inset 1px 1px 0 rgba(255,225,160,.18), 0 calc(var(--u)*.16) 0 rgba(0,0,0,.7);
  letter-spacing:.12em; font-size:calc(var(--u)*.98);}
.wx-legend .d{color:var(--dim); letter-spacing:.16em;}
.wx-engage{margin-top:calc(var(--u)*1.3); text-align:center; font-size:calc(var(--u)*1.6);
  letter-spacing:.5em; text-indent:.5em; color:var(--grn); opacity:0; transition:opacity .5s;}
.wx-engage.on{opacity:1; animation:wx-pulse 1.5s ease-in-out infinite;}
@keyframes wx-pulse{0%,100%{opacity:.45}50%{opacity:1}}

/* ---- dialler ----------------------------------------------------------- */
.wx-dialer{width:calc(var(--u)*118); max-width:97vw; max-height:96vh; overflow:hidden;
  display:flex; flex-direction:column;}
.wx-dialer .body{padding:calc(var(--u)*1.1) calc(var(--u)*1.2) calc(var(--u)*1.2);
  display:flex; flex-direction:column; gap:calc(var(--u)*.8);}
.wx-top{display:grid; grid-template-columns:1fr calc(var(--u)*33); gap:calc(var(--u)*1.2);}
.wx-slots{display:grid; grid-template-columns:repeat(7,1fr); gap:calc(var(--u)*.7);}
.wx-slot{position:relative; aspect-ratio:1/1.02; background:linear-gradient(180deg,#0a0e08,#060806);
  border:1px solid #313a26;
  box-shadow:inset calc(var(--u)*.16) calc(var(--u)*.16) 0 rgba(255,225,160,.09),
             inset calc(var(--u)*-.16) calc(var(--u)*-.16) 0 rgba(0,0,0,.8);}
.wx-slot .n{position:absolute; top:calc(var(--u)*.25); left:calc(var(--u)*.4);
  font-size:calc(var(--u)*.9); color:#5f6a48; letter-spacing:.1em;}
.wx-slot .g{position:absolute; inset:14% 10% 18%;}
.wx-slot .g canvas{width:100%; height:100%; display:block;}
.wx-slot .cap{position:absolute; left:0; right:0; bottom:calc(var(--u)*.25); text-align:center;
  font-size:calc(var(--u)*.85); letter-spacing:.18em; color:#5f6a48;}
.wx-slot.empty .g{background:
  radial-gradient(circle at 50% 50%, rgba(255,190,74,0) 62%, rgba(255,190,74,.16) 63%, rgba(255,190,74,0) 66%);}
.wx-slot.cur{border-color:var(--amber); box-shadow:inset 0 0 calc(var(--u)*1.4) rgba(255,190,74,.35),
  0 0 calc(var(--u)*1.2) rgba(255,190,74,.25);}
.wx-slot.cur .n{color:var(--amber);}
.wx-slot.set{border-color:#3d6f7c; background:linear-gradient(180deg,#07100f,#050807);
  box-shadow:inset 0 0 calc(var(--u)*1.8) rgba(184,244,255,.22);}
.wx-slot.set .cap{color:var(--lock);}
.wx-slot.set::after{content:''; position:absolute; left:14%; right:14%; bottom:calc(var(--u)*-.1);
  height:calc(var(--u)*.2); background:var(--lock); box-shadow:0 0 calc(var(--u)*.9) var(--lock);}
.wx-slot.fixed{border-color:#6b5a2a; background:
  repeating-linear-gradient(45deg, rgba(255,190,74,.055) 0 calc(var(--u)*.5), rgba(0,0,0,0) calc(var(--u)*.5) calc(var(--u)*1.0)),
  linear-gradient(180deg,#100d07,#070605);}
.wx-slot.fixed .cap{color:#c39a3f;}
.wx-shake{animation:wx-shake .38s;}
@keyframes wx-shake{0%,100%{transform:translateX(0)}20%{transform:translateX(calc(var(--u)*-.5))}
  45%{transform:translateX(calc(var(--u)*.45))}70%{transform:translateX(calc(var(--u)*-.25))}}

.wx-arch{display:flex; flex-direction:column; min-height:0;}
.wx-arch .list{flex:1; overflow-y:auto; padding:calc(var(--u)*.35);}
.wx-ent{display:block; width:100%; text-align:left; pointer-events:auto; cursor:pointer;
  background:rgba(255,190,74,.03); border:1px solid rgba(255,190,74,.14);
  padding:calc(var(--u)*.3) calc(var(--u)*.45); margin-bottom:calc(var(--u)*.35);}
.wx-ent:hover{background:rgba(255,190,74,.13); border-color:rgba(255,190,74,.5);}
.wx-ent .l{font-size:calc(var(--u)*.92); letter-spacing:.2em; color:var(--dim);
  display:flex; justify-content:space-between;}
.wx-ent:hover .l{color:#ffdca0;}
.wx-strip{display:flex; gap:calc(var(--u)*.22); margin-top:calc(var(--u)*.2);}
.wx-strip canvas{width:calc(var(--u)*2.1); height:calc(var(--u)*2.1); display:block;}
.wx-strip.big canvas{width:calc(var(--u)*3.0); height:calc(var(--u)*3.0);}

.wx-cat{display:grid; grid-template-columns:repeat(${CAT_COLS},1fr); gap:calc(var(--u)*.42);}
.wx-key{position:relative; aspect-ratio:1; pointer-events:auto; cursor:pointer;
  background:linear-gradient(180deg,#151b12,#0a0d08); border:1px solid #2c3522;
  box-shadow:inset calc(var(--u)*.14) calc(var(--u)*.14) 0 rgba(255,225,160,.10),
             inset calc(var(--u)*-.14) calc(var(--u)*-.14) 0 rgba(0,0,0,.85);}
.wx-key canvas{position:absolute; inset:11% 11% 15%; width:78%; height:74%;
  transition:filter .12s;}
.wx-key .i{position:absolute; right:calc(var(--u)*.22); bottom:calc(var(--u)*.1);
  font-size:calc(var(--u)*.82); color:#6b6141; letter-spacing:0; text-shadow:none;}
.wx-key:hover{background:linear-gradient(180deg,#26301c,#131a0f); border-color:var(--amber);}
.wx-key:hover canvas{filter:brightness(1.75) drop-shadow(0 0 calc(var(--u)*.6) rgba(255,190,74,.8));}
.wx-key:hover .i{color:#ffdca0;}
.wx-key.cur{border-color:var(--amber);
  box-shadow:inset 0 0 calc(var(--u)*1.2) rgba(255,190,74,.35), 0 0 calc(var(--u)*1.0) rgba(255,190,74,.35);}
.wx-key.cur canvas{filter:brightness(1.5);}
.wx-key.used{cursor:not-allowed; background:linear-gradient(180deg,#0d100b,#070906);}
.wx-key.used canvas{filter:grayscale(1) brightness(.42);}
.wx-key.used::after{content:''; position:absolute; inset:0;
  background:repeating-linear-gradient(45deg, rgba(0,0,0,.5) 0 calc(var(--u)*.35), rgba(0,0,0,0) calc(var(--u)*.35) calc(var(--u)*.7));}
.wx-key.orig{border-color:#6b5a2a;}
.wx-key.orig canvas{filter:hue-rotate(-12deg) brightness(1.15);}
.wx-key.rej{animation:wx-rej .42s;}
@keyframes wx-rej{0%,100%{background:linear-gradient(180deg,#151b12,#0a0d08); border-color:#2c3522;}
  15%,55%{background:#3d100b; border-color:var(--red); box-shadow:0 0 calc(var(--u)*1.6) rgba(255,98,73,.7);}}

.wx-foot{display:grid; grid-template-columns:1fr auto; gap:calc(var(--u)*1.2); align-items:stretch;}
.wx-readout{padding:calc(var(--u)*.45) calc(var(--u)*.8); height:calc(var(--u)*7.0); overflow:hidden;
  font-size:calc(var(--u)*1.12); color:#d6b063;}
.wx-btns{display:flex; align-items:center; gap:calc(var(--u)*.7);}
.wx-btn{pointer-events:auto; cursor:pointer; font:inherit; letter-spacing:.22em; text-transform:uppercase;
  color:var(--amber); text-shadow:inherit;
  background:linear-gradient(180deg,#252d1c,#12170f); border:1px solid #3d4830;
  padding:calc(var(--u)*.75) calc(var(--u)*1.3); font-size:calc(var(--u)*1.12);
  box-shadow:inset calc(var(--u)*.14) calc(var(--u)*.14) 0 rgba(255,225,160,.16),
             inset calc(var(--u)*-.14) calc(var(--u)*-.14) 0 rgba(0,0,0,.85),
             0 calc(var(--u)*.24) 0 rgba(0,0,0,.7);}
.wx-btn:hover{background:linear-gradient(180deg,#323d25,#1a2214); color:#ffe6b4;}
.wx-btn:active{transform:translateY(calc(var(--u)*.14)); box-shadow:inset 0 0 calc(var(--u)*1) rgba(0,0,0,.8);}
.wx-btn .sub{display:block; font-size:calc(var(--u)*.82); letter-spacing:.18em; color:var(--dim); margin-top:calc(var(--u)*.12);}
.wx-btn:disabled{cursor:not-allowed; color:#6d6440; border-color:#2a3120; opacity:.6;}
.wx-btn:disabled:hover{background:linear-gradient(180deg,#252d1c,#12170f); color:#6d6440;}
.wx-btn.go{color:var(--grn); border-color:#3f6a48; padding-inline:calc(var(--u)*2.0);}
.wx-btn.go:not(:disabled){box-shadow:inset calc(var(--u)*.14) calc(var(--u)*.14) 0 rgba(200,255,210,.18),
  inset calc(var(--u)*-.14) calc(var(--u)*-.14) 0 rgba(0,0,0,.85), 0 0 calc(var(--u)*1.6) rgba(143,230,164,.35);}

/* ---- pause / help + address book -------------------------------------- */
.wx-menu{width:calc(var(--u)*106); max-width:96vw; max-height:94vh; display:flex; flex-direction:column;}
.wx-menu .body{padding:calc(var(--u)*1.2); display:flex; flex-direction:column; gap:calc(var(--u)*1.0); min-height:0;}
.wx-cols{display:grid; grid-template-columns:1.05fr 1fr 1fr; gap:calc(var(--u)*1.2); min-height:0;}
.wx-col{display:flex; flex-direction:column; min-height:0;}
.wx-col .in{flex:1; overflow-y:auto; padding:calc(var(--u)*.7); min-height:calc(var(--u)*18); max-height:calc(var(--u)*30);}
.wx-kv{display:flex; justify-content:space-between; gap:calc(var(--u)*.8); padding:calc(var(--u)*.24) 0;
  font-size:calc(var(--u)*1.08); border-bottom:1px dotted rgba(255,190,74,.14);}
.wx-kv .k{color:#ffe2a8;} .wx-kv .v{color:var(--dim); letter-spacing:.14em; text-align:right;}
.wx-item{padding:calc(var(--u)*.35) 0; border-bottom:1px dotted rgba(255,190,74,.14);}
.wx-item .n{color:#ffdca0; font-size:calc(var(--u)*1.1);}
.wx-item .d{color:var(--dim); font-size:calc(var(--u)*.95);}
.wx-empty{color:#5f6a48; font-size:calc(var(--u)*1.05); letter-spacing:.2em;}
.wx-menu .fbar{display:flex; justify-content:space-between; align-items:center;}
.wx-menu .fnote{font-size:calc(var(--u)*.95); color:var(--dim); letter-spacing:.2em;}
.wx-book{width:calc(var(--u)*74); max-width:94vw; max-height:90vh; display:flex; flex-direction:column;}
.wx-book .body{padding:calc(var(--u)*1.1); display:flex; flex-direction:column; gap:calc(var(--u)*.8); min-height:0;}
.wx-book .list{overflow-y:auto; max-height:calc(var(--u)*44); padding-right:calc(var(--u)*.4);}
.wx-brow{display:flex; align-items:center; justify-content:space-between; gap:calc(var(--u)*1.0);
  padding:calc(var(--u)*.5) calc(var(--u)*.6); border-bottom:1px solid rgba(255,190,74,.12);}
.wx-brow .meta .n{color:#ffdca0; font-size:calc(var(--u)*1.16); letter-spacing:.16em;}
.wx-brow .meta .a{color:var(--dim); font-size:calc(var(--u)*.92); letter-spacing:.2em;}

/* scrollbars — keep them in period */
.wx-root ::-webkit-scrollbar{width:calc(var(--u)*.6);}
.wx-root ::-webkit-scrollbar-track{background:#0a0d08;}
.wx-root ::-webkit-scrollbar-thumb{background:#3d4830;}
`;

// ---------------------------------------------------------------------------

export class UI {
  constructor({ engine } = {}) {
    this.engine = engine || null;
    this.disposed = false;

    this._offs = [];
    this._timers = new Set();
    this._srcCache = new Map();   // id -> white glyph canvas
    this._rng = makeRNG('ui-telemetry');
    this._t = 0;
    this._extDrive = 0;
    this._last = (typeof performance !== 'undefined' ? performance.now() : Date.now());
    this._telAcc = 0;

    this._known = [];             // stored addresses, {address,label}
    this._book = [];              // visited worlds
    this._entry = new Array(DEST_LENGTH).fill(null);
    this._cursor = 1;             // catalogue cursor (skip the origin mark)
    this._dialerOpen = false;
    this._pauseOpen = false;
    this._bookOpen = false;
    this._bootOpen = false;
    this._hadLock = false;
    this._uiGuard = 0;            // suppress pointer-lock-driven pause right after a UI action

    this._injectStyle();
    this._build();
    this._wireBus();
    this._wireKeys();

    this._rafStep = this._rafStep.bind(this);
    this._raf = requestAnimationFrame(this._rafStep);
  }

  // -- lifecycle ----------------------------------------------------------

  _injectStyle() {
    this.style = el('style');
    this.style.setAttribute('data-wx', 'ui');
    this.style.textContent = CSS;
    document.head.appendChild(this.style);
  }

  _later(fn, ms) {
    const id = setTimeout(() => { this._timers.delete(id); if (!this.disposed) fn(); }, ms);
    this._timers.add(id);
    return id;
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    cancelAnimationFrame(this._raf);
    for (const id of this._timers) clearTimeout(id);
    this._timers.clear();
    for (const off of this._offs) { try { off(); } catch (e) { /* already gone */ } }
    this._offs.length = 0;
    removeEventListener('keydown', this._onKey, true);
    document.removeEventListener('pointerlockchange', this._onLock);
    if (this.root && this.root.parentNode) this.root.parentNode.removeChild(this.root);
    if (this.style && this.style.parentNode) this.style.parentNode.removeChild(this.style);
    this._srcCache.clear();
    this.root = null;
  }

  // -- glyph rendering ----------------------------------------------------

  /** White-on-transparent master render of one glyph. Built once, reused. */
  _src(id) {
    const key = id % GLYPH_COUNT;
    let c = this._srcCache.get(key);
    if (c) return c;
    c = document.createElement('canvas');
    c.width = c.height = SRC_SIZE;
    const ctx = c.getContext('2d');
    ctx.strokeStyle = '#fff';
    ctx.fillStyle = '#fff';
    drawGlyph(ctx, GLYPHS[key], SRC_SIZE / 2, SRC_SIZE / 2, SRC_SIZE * 0.38, 0.085);
    this._srcCache.set(key, c);
    return c;
  }

  /** Paint a cached glyph into a canvas element, tinted. */
  _paint(canvas, id, color, size = SRC_SIZE) {
    if (canvas.width !== size) { canvas.width = canvas.height = size; }
    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, size, size);
    if (id == null) return;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(this._src(id), 0, 0, size, size);
    ctx.globalCompositeOperation = 'source-in';
    ctx.fillStyle = color;
    ctx.fillRect(0, 0, size, size);
    ctx.globalCompositeOperation = 'source-over';
  }

  _glyphCanvas(id, color, size = 64) {
    const c = el('canvas');
    this._paint(c, id, color, size);
    return c;
  }

  /** A row of small glyph canvases for an address. */
  _strip(address, cls) {
    const s = el('div', 'wx-strip' + (cls ? ' ' + cls : ''));
    const size = cls === 'big' ? 64 : 48;
    for (let i = 0; i < ADDRESS_LENGTH; i++) {
      const g = address && address[i] != null ? address[i] : null;
      s.appendChild(this._glyphCanvas(g, i === ADDRESS_LENGTH - 1 ? C.amber : C.lock, size));
    }
    return s;
  }

  // -- DOM ----------------------------------------------------------------

  _build() {
    this.root = el('div', 'wx-root');

    this._buildHud();
    this._buildBoot();
    this._buildDialer();
    this._buildMenu();
    this._buildBook();

    // global CRT treatment, only while a full screen is up
    this.crt = add(this.root, 'div', 'wx-crt');
    add(this.crt, 'div', 'v');
    add(this.crt, 'div', 's');
    add(this.crt, 'div', 'f');

    document.body.appendChild(this.root);
  }

  _buildHud() {
    // objective
    this.objEl = add(this.root, 'div', 'wx-obj');
    add(this.objEl, 'div', 'bar');
    const bx = add(this.objEl, 'div', 'bx');
    add(bx, 'div', 'k', 'CURRENT TASKING');
    this.objText = add(bx, 'div', 't', '');

    // toast / title card
    this.toastEl = add(this.root, 'div', 'wx-toast');
    add(this.toastEl, 'div', 'rule');
    this.toastText = add(this.toastEl, 'div', 't', '');
    this.toastSub = add(this.toastEl, 'div', 's', '');
    add(this.toastEl, 'div', 'rule b');

    // lower-third status line
    this.subEl = add(this.root, 'div', 'wx-sub');
    this.subText = add(this.subEl, 'span', null, '');

    // interaction prompt
    this.promptEl = add(this.root, 'div', 'wx-prompt');
    this.promptKey = add(this.promptEl, 'span', 'k', 'E');
    this.promptText = add(this.promptEl, 'span', 't', '');

    // reticle
    this.retEl = add(this.root, 'div', 'wx-ret');
    add(this.retEl, 'i', 'h');
    add(this.retEl, 'i', 'v');
    add(this.retEl, 'i', 'd');

    // dial progress readout
    this.progEl = add(this.root, 'div', 'wx-prog wx-panel wx-scan');
    const ph = add(this.progEl, 'div', 'hd');
    add(ph, 'span', null, 'ADDRESS LOCK');
    this.progCount = add(ph, 'span', null, '0/7');
    const prow = add(this.progEl, 'div', 'row');
    this.progCells = [];
    for (let i = 0; i < ADDRESS_LENGTH; i++) {
      const c = add(prow, 'div', 'c');
      const cv = el('canvas');
      this._paint(cv, null, C.lock, 64);
      c.appendChild(cv);
      this.progCells.push({ box: c, canvas: cv });
    }
  }

  _buildBoot() {
    this.bootOv = add(this.root, 'div', 'wx-ov wx-boot');
    const w = add(this.bootOv, 'div', 'wx-bootw wx-panel wx-scan wx-flick');
    const h = add(w, 'div', 'hdr');
    const a = add(h, 'div', 'a', SITE);
    a.title = '';
    const b = add(h, 'div', 'b');
    add(b, 'div', null, SITE_LINE);
    add(b, 'div', null, EXEC);
    this.bootLog = add(w, 'div', 'log');
    const bar = add(w, 'div', 'bar');
    this.bootBar = add(bar, 'i');
    const pct = add(w, 'div', 'pct');
    this.bootPctL = add(pct, 'span', null, 'CAPACITOR BANK / CHARGE');
    this.bootPctR = add(pct, 'span', null, '000%');

    const lg = add(w, 'div', 'wx-legend');
    const rows = [
      ['W A S D', 'MOVE'], ['MOUSE', 'LOOK'], ['SHIFT', 'RUN'],
      ['CTRL', 'CROUCH'], ['E', 'INTERACT'], ['ESC', 'MENU / RELEASE CURSOR'],
    ];
    for (const [k, d] of rows) {
      const i = add(lg, 'div', 'i');
      add(i, 'span', 'kc', k);
      add(i, 'span', 'd', d);
    }
    this.bootEngage = add(w, 'div', 'wx-engage', 'CLICK TO ENGAGE');

    this.bootTyper = new Typer(this.bootLog, { cps: 150, gap: 0.05, maxLines: 20 });
    this.bootOv.addEventListener('click', () => {
      if (!this._bootOpen) return;
      if (this.bootTyper.busy) { this.bootTyper.flush(); this._bootProgress(1); return; }
      bus.emit('audio:play', { name: 'ui_confirm' });
      bus.emit('ui:engage', {});
      this.hideBoot();
    });
  }

  _buildDialer() {
    this.dialerOv = add(this.root, 'div', 'wx-ov wx-dim');
    const p = add(this.dialerOv, 'div', 'wx-dialer wx-panel wx-scan wx-flick');
    const t = add(p, 'div', 'wx-title');
    add(t, 'span', null, 'Dialling Console — ' + SITE);
    this.dialerTele = add(t, 'span', 'r', '');
    const body = add(p, 'div', 'body');

    // --- top row: address buffer + stored archive ---
    const top = add(body, 'div', 'wx-top');

    const left = add(top, 'div', 'wx-col');
    add(left, 'div', 'wx-label', 'Address Buffer');
    this.slotRow = add(left, 'div', 'wx-slots');
    this.slots = [];
    for (let i = 0; i < ADDRESS_LENGTH; i++) {
      const s = add(this.slotRow, 'div', 'wx-slot empty');
      add(s, 'div', 'n', String(i + 1).padStart(2, '0'));
      const g = add(s, 'div', 'g');
      const cv = el('canvas');
      g.appendChild(cv);
      const cap = add(s, 'div', 'cap', i === ADDRESS_LENGTH - 1 ? 'ORIGIN' : '——');
      this.slots.push({ box: s, canvas: cv, cap });
    }

    const arch = add(top, 'div', 'wx-arch wx-panel wx-scan');
    add(arch, 'div', 'wx-title').appendChild(el('span', null, 'Stored Vectors'));
    this.archList = add(arch, 'div', 'list');

    // --- catalogue ---
    add(body, 'div', 'wx-label', 'Symbol Catalogue — 39 Marks');
    this.catEl = add(body, 'div', 'wx-cat');
    this.keys = [];
    for (let i = 0; i < GLYPH_COUNT; i++) {
      const k = add(this.catEl, 'div', 'wx-key' + (i === ORIGIN_GLYPH ? ' orig' : ''));
      const cv = el('canvas');
      this._paint(cv, i, i === ORIGIN_GLYPH ? C.amber : '#e0aa54', 128);
      k.appendChild(cv);
      add(k, 'span', 'i', String(i).padStart(2, '0'));
      k.addEventListener('click', () => this._pick(i));
      k.addEventListener('mouseenter', () => { this._cursor = i; this._syncCursor(); this._hint(i); });
      this.keys.push(k);
    }

    // --- footer: readout log + controls ---
    const foot = add(body, 'div', 'wx-foot');
    this.readout = add(foot, 'div', 'wx-readout wx-panel wx-scan');
    this.dialLog = new Typer(this.readout, { cps: 220, gap: 0.02, maxLines: 5 });

    const btns = add(foot, 'div', 'wx-btns');
    this.btnDel = add(btns, 'button', 'wx-btn');
    this.btnDel.appendChild(el('span', null, '◀ Delete'));
    this.btnDel.appendChild(el('span', 'sub', 'BKSP'));
    this.btnDel.addEventListener('click', () => this._backspace());

    this.btnClr = add(btns, 'button', 'wx-btn');
    this.btnClr.appendChild(el('span', null, 'Purge'));
    this.btnClr.appendChild(el('span', 'sub', 'DEL'));
    this.btnClr.addEventListener('click', () => this._clear());

    this.btnGo = add(btns, 'button', 'wx-btn go');
    this.btnGo.appendChild(el('span', null, 'Engage'));
    this.btnGo.appendChild(el('span', 'sub', 'ENTER'));
    this.btnGo.addEventListener('click', () => this._commit());
  }

  _buildMenu() {
    this.menuOv = add(this.root, 'div', 'wx-ov wx-dim');
    const p = add(this.menuOv, 'div', 'wx-menu wx-panel wx-scan wx-flick');
    const t = add(p, 'div', 'wx-title');
    add(t, 'span', null, 'Operator Console — Halted');
    add(t, 'span', 'r', SITE_LINE);
    const body = add(p, 'div', 'body');
    const cols = add(body, 'div', 'wx-cols');

    const c1 = add(cols, 'div', 'wx-col');
    add(c1, 'div', 'wx-label', 'Controls');
    const in1 = add(c1, 'div', 'in wx-panel');
    const rows = [
      ['MOVE', 'W A S D'], ['LOOK', 'MOUSE'], ['RUN', 'SHIFT'], ['CROUCH', 'CTRL'],
      ['INTERACT', 'E'], ['RELEASE CURSOR', 'ESC'], ['RESUME', 'CLICK / ESC'],
    ];
    for (const [k, v] of rows) {
      const r = add(in1, 'div', 'wx-kv');
      add(r, 'span', 'k', k);
      add(r, 'span', 'v', v);
    }

    const c2 = add(cols, 'div', 'wx-col');
    add(c2, 'div', 'wx-label', 'Recovered');
    this.menuArtifacts = add(c2, 'div', 'in wx-panel');

    const c3 = add(cols, 'div', 'wx-col');
    add(c3, 'div', 'wx-label', 'Address Archive');
    this.menuArchive = add(c3, 'div', 'in wx-panel');

    const f = add(body, 'div', 'fbar');
    add(f, 'div', 'fnote', EXEC + '   •   ' + SITE_LINE);
    const rb = add(f, 'button', 'wx-btn');
    rb.appendChild(el('span', null, 'Resume'));
    rb.appendChild(el('span', 'sub', 'ESC'));
    rb.addEventListener('click', () => this.hidePause());
  }

  _buildBook() {
    this.bookOv = add(this.root, 'div', 'wx-ov wx-dim');
    const p = add(this.bookOv, 'div', 'wx-book wx-panel wx-scan wx-flick');
    const t = add(p, 'div', 'wx-title');
    add(t, 'span', null, 'Survey Log — Charted Vectors');
    add(t, 'span', 'r', SITE);
    const body = add(p, 'div', 'body');
    this.bookList = add(body, 'div', 'list');
    const f = add(body, 'div', 'fbar');
    add(f, 'div', 'fnote', 'SURVEY RECORDS ARE WRITTEN TO TAPE AT SHIFT CHANGE');
    const cb = add(f, 'button', 'wx-btn');
    cb.appendChild(el('span', null, 'Close'));
    cb.appendChild(el('span', 'sub', 'ESC'));
    cb.addEventListener('click', () => this.hideAddressBook());
  }

  // -- bus + input --------------------------------------------------------

  _wireBus() {
    const on = (evt, fn) => this._offs.push(bus.on(evt, fn));

    on('phase', ({ phase }) => this._onPhase(phase));

    on('player:interactable', (p) => {
      if (!p || p.id == null) this.setPrompt(null);
      else this.setPrompt('[E] ' + (p.label || 'Use'));
    });

    on('ring:spinstart', () => this._progShow());
    on('ring:chevronlock', ({ index, glyph, ok }) => this._progLock(index, glyph, ok !== false));
    on('ring:dialcomplete', ({ ok }) => this._progDone(ok !== false));
    on('ring:fail', () => this._progDone(false));

    on('world:artifactfound', () => { /* main.js drives the toast copy */ });
  }

  _wireKeys() {
    this._onKey = (e) => {
      if (this.disposed) return;
      if (this._bootOpen) {
        if (e.code === 'Enter' || e.code === 'Space') {
          e.preventDefault();
          this.bootOv.click();
        }
        return;
      }
      if (this._dialerOpen) { this._dialerKey(e); return; }
      if (e.code === 'Escape') {
        e.preventDefault();
        if (this._bookOpen) this.hideAddressBook();
        else if (this._pauseOpen) this.hidePause();
        else this.showPause();
      }
    };
    addEventListener('keydown', this._onKey, true);

    // Releasing the cursor is how you get the menu — mirror the browser's own
    // Escape behaviour instead of fighting it.
    this._onLock = () => {
      if (this.disposed) return;
      const locked = !!document.pointerLockElement;
      if (locked) { this._hadLock = true; return; }
      if (!this._hadLock) return;
      this._hadLock = false;
      if (this._uiGuard > 0) return;
      if (this._bootOpen || this._dialerOpen || this._pauseOpen || this._bookOpen) return;
      if (state.phase === Phase.TRANSIT) return;
      this.showPause();
    };
    document.addEventListener('pointerlockchange', this._onLock);
  }

  _onPhase(phase) {
    this._phase = phase;
    this._syncReticle();
    if (phase === Phase.DIALING) this._progShow();
  }

  // -- tick ---------------------------------------------------------------

  _rafStep() {
    if (this.disposed) return;
    const now = (typeof performance !== 'undefined' ? performance.now() : Date.now());
    const dt = Math.min(0.05, Math.max(0, (now - this._last) / 1000));
    this._last = now;
    if (this._extDrive > 0) this._extDrive -= dt;   // main.js is driving us
    else this._tick(dt);
    this._raf = requestAnimationFrame(this._rafStep);
  }

  /** Called by main.js if present; otherwise our own rAF drives the same tick. */
  update(dt, t) {
    if (this.disposed) return;
    this._extDrive = 0.4;
    this._last = (typeof performance !== 'undefined' ? performance.now() : Date.now());
    this._tick(Math.min(0.05, dt || 0.016), t);
  }

  _tick(dt) {
    this._t += dt;
    if (this._uiGuard > 0) this._uiGuard -= dt;
    this.bootTyper.tick(dt);
    this.dialLog.tick(dt);

    // period telemetry: meaningless numbers scrolling on a thirty-year-old bus
    this._telAcc += dt;
    if (this._telAcc > 0.14) {
      this._telAcc = 0;
      if (this._dialerOpen) {
        const bus16 = Math.floor(this._rng() * 0xffff).toString(16).toUpperCase().padStart(4, '0');
        const flux = (0.94 + this._rng() * 0.06).toFixed(4);
        this.dialerTele.textContent = 'BUS 0x' + bus16 + '  FLUX ' + flux;
      }
    }
  }

  // -- boot ---------------------------------------------------------------

  showBoot() {
    if (this.disposed) return;
    this._bootOpen = true;
    this.bootOv.classList.add('on');
    this._screen(true);
    this._syncReticle();
    this.bootEngage.classList.remove('on');
    this.bootBar.style.width = '0%';
    this._bootStep = 0;

    const T = this.bootTyper;
    T.reset();
    const lines = [
      ['> POWER ON SELF TEST ................ PASS', 'mut'],
      ['> CORE STORE 640K / PARITY .......... PASS', 'mut'],
      ['> SUBLEVEL 9 ATMOSPHERE ............. NOMINAL', ''],
      ['> COOLANT LOOP B / PRESSURE ......... NOMINAL', ''],
      ['> ARMATURE BUS / NINE CLAMP SERVOS .. LINK UP', ''],
      ['> SYMBOL CATALOGUE (39 MARKS) ....... CHECKSUM VALID', ''],
      ['> POINT-OF-ORIGIN MARK .............. ' + SITE + ' / INDEX 00', 'hi'],
      ['> CAPACITOR BANK .................... CHARGING', ''],
      ['', ''],
      ['SITE HAS OPERATED CONTINUOUSLY SINCE 1994.', 'mut'],
      ['NO FAULTS LOGGED SINCE LAST MAINTENANCE WINDOW.', 'mut'],
    ];
    for (const [t, c] of lines) T.push(t, c);
    T.onIdle = () => {
      this._bootProgress(1);
      this.bootEngage.classList.add('on');
    };
    // step the charge bar as the log scrolls past
    this._bootTick(lines.length);
  }

  _bootTick(total) {
    let n = 0;
    const step = () => {
      if (this.disposed || !this._bootOpen) return;
      n++;
      this._bootProgress(Math.min(0.97, n / total));
      if (n < total) this._later(step, 190);
    };
    this._later(step, 200);
  }

  _bootProgress(f) {
    const pct = Math.round(f * 100);
    this.bootBar.style.width = pct + '%';
    this.bootPctR.textContent = String(pct).padStart(3, '0') + '%';
    this.bootPctL.textContent = pct >= 100 ? 'CAPACITOR BANK / READY' : 'CAPACITOR BANK / CHARGE';
  }

  hideBoot() {
    if (this.disposed) return;
    this._bootOpen = false;
    this.bootOv.classList.remove('on');
    this._screen(false);
    this._syncReticle();
    this._uiGuard = 0.6;
  }

  // -- dialler ------------------------------------------------------------

  openDialer(opts = {}) {
    if (this.disposed) return;
    const o = opts || {};
    if (Array.isArray(o.known) && o.known.length) this._known = o.known.slice();

    this._dialerOpen = true;
    this._entry = new Array(DEST_LENGTH).fill(null);
    this._cursor = 1;
    this.dialerOv.classList.add('on');
    this._screen(true);
    this._syncReticle();
    this.setPrompt(null);
    this._renderArchive();

    const L = this.dialLog;
    L.reset();
    if (o.returning) {
      const home = this._returnAddress(o);
      L.push('RETURN VECTOR LOADED FROM FIELD RECORDER.', 'ok');
      L.push('CONFIRM AND ENGAGE TO RE-CROSS.', 'mut');
      for (let i = 0; i < DEST_LENGTH; i++) this._entry[i] = home[i];
    } else {
      L.push('OPERATOR: COMPOSE SIX MARKS. SLOT 07 IS WIRED TO THE', 'mut');
      L.push('POINT-OF-ORIGIN MARK (' + SITE + ' / 00) AND CANNOT BE SET.', 'mut');
    }
    this._syncSlots();
    this._syncKeys();
    this._syncCursor();
  }

  /** Offworld return vector — used when the caller does not supply one. */
  _returnAddress(o) {
    const a = o.homeAddress || o.returnAddress;
    if (Array.isArray(a) && a.length >= DEST_LENGTH) return a.slice(0, DEST_LENGTH);
    return randomAddress(SITE + '-return-vector').slice(0, DEST_LENGTH);
  }

  closeDialer() {
    if (this.disposed) return;
    if (!this._dialerOpen) return;
    this._dialerOpen = false;
    this.dialerOv.classList.remove('on');
    this._screen(false);
    this._syncReticle();
    this._uiGuard = 0.6;
    this._hadLock = false;
  }

  _dialerKey(e) {
    const code = e.code;
    if (code === 'Escape') {
      e.preventDefault();
      this.closeDialer();
      bus.emit('ui:dialcancel', {});
      bus.emit('audio:play', { name: 'ui_click' });
      return;
    }
    if (code === 'Backspace') { e.preventDefault(); this._backspace(); return; }
    if (code === 'Delete') { e.preventDefault(); this._clear(); return; }
    if (code === 'Enter' || code === 'NumpadEnter' || code === 'Space') {
      e.preventDefault();
      if (this._filled() >= DEST_LENGTH) this._commit();
      else this._pick(this._cursor);
      return;
    }
    const move = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -CAT_COLS, ArrowDown: CAT_COLS }[code];
    if (move) {
      e.preventDefault();
      let n = this._cursor + move;
      if (Math.abs(move) === 1) n = (n + GLYPH_COUNT) % GLYPH_COUNT;
      else if (n < 0 || n >= GLYPH_COUNT) n = this._cursor;
      this._cursor = n;
      this._syncCursor();
      this._hint(n);
    }
  }

  _filled() {
    let n = 0;
    for (const v of this._entry) if (v != null) n++;
    return n;
  }

  _pick(id) {
    const slot = this._filled();
    if (slot >= DEST_LENGTH) { this._reject(id, 'BUFFER FULL — DELETE A MARK FIRST.'); return; }
    if (id === ORIGIN_GLYPH) { this._reject(id, 'ORIGIN MARK IS RESERVED FOR SLOT 07.'); return; }
    if (this._entry.includes(id)) { this._reject(id, 'MARK ' + this._pad(id) + ' ALREADY IN BUFFER.'); return; }
    this._entry[slot] = id;
    bus.emit('audio:play', { name: 'ui_click' });
    this.dialLog.push('SLOT ' + this._pad(slot + 1) + ' SET — MARK ' + this._pad(id), 'hi');
    this._syncSlots();
    this._syncKeys();
    if (this._filled() >= DEST_LENGTH) {
      this.dialLog.push('SEQUENCE COMPLETE — READY TO ENGAGE.', 'ok');
    }
  }

  _reject(id, msg) {
    bus.emit('audio:play', { name: 'ui_error' });
    const k = this.keys[id];
    if (k) { k.classList.remove('rej'); void k.offsetWidth; k.classList.add('rej'); }
    this.slotRow.classList.remove('wx-shake'); void this.slotRow.offsetWidth;
    this.slotRow.classList.add('wx-shake');
    this.dialLog.push('REJECTED — ' + msg, 'bad');
  }

  _backspace() {
    const n = this._filled();
    if (n <= 0) { this._reject(ORIGIN_GLYPH, 'BUFFER EMPTY.'); return; }
    this._entry[n - 1] = null;
    bus.emit('audio:play', { name: 'ui_click' });
    this.dialLog.push('SLOT ' + this._pad(n) + ' CLEARED.', 'mut');
    this._syncSlots();
    this._syncKeys();
  }

  _clear() {
    this._entry.fill(null);
    bus.emit('audio:play', { name: 'ui_click' });
    this.dialLog.push('BUFFER PURGED.', 'mut');
    this._syncSlots();
    this._syncKeys();
  }

  _commit() {
    if (this._filled() < DEST_LENGTH) {
      this._reject(this._cursor, 'SEQUENCE INCOMPLETE.');
      return;
    }
    const address = [...this._entry, ORIGIN_GLYPH];
    bus.emit('audio:play', { name: 'ui_confirm' });
    this.dialLog.push('ENGAGING — ' + addressToString(address).toUpperCase(), 'ok');
    this.subtitle('SEQUENCE ENGAGED', 1600);
    this.closeDialer();
    this._progReset();
    bus.emit('ui:dial', { address });
  }

  _fill(address) {
    if (!Array.isArray(address)) return;
    this._entry.fill(null);
    let n = 0;
    for (const g of address) {
      if (n >= DEST_LENGTH) break;
      if (g === ORIGIN_GLYPH || this._entry.includes(g)) continue;
      this._entry[n++] = g;
    }
    bus.emit('audio:play', { name: 'ui_click' });
    this.dialLog.push('VECTOR RECALLED FROM ARCHIVE.', 'ok');
    this._syncSlots();
    this._syncKeys();
  }

  _pad(n) { return String(n).padStart(2, '0'); }

  _hint(id) {
    if (!this._dialerOpen) return;
    // catalogue index readout lives in the slot caption of the active slot
    const slot = this._filled();
    if (slot < DEST_LENGTH) this.slots[slot].cap.textContent = 'MARK ' + this._pad(id);
  }

  _syncSlots() {
    for (let i = 0; i < ADDRESS_LENGTH; i++) {
      const s = this.slots[i];
      const fixed = i === ADDRESS_LENGTH - 1;
      const g = fixed ? ORIGIN_GLYPH : this._entry[i];
      s.box.classList.toggle('fixed', fixed);
      s.box.classList.toggle('set', !fixed && g != null);
      s.box.classList.toggle('empty', !fixed && g == null);
      s.box.classList.toggle('cur', !fixed && i === this._filled());
      this._paint(s.canvas, g, fixed ? C.amber : C.lock, 128);
      s.cap.textContent = fixed ? 'ORIGIN' : (g == null ? '——' : 'MARK ' + this._pad(g));
    }
    const full = this._filled() >= DEST_LENGTH;
    this.btnGo.disabled = !full;
    this.btnDel.disabled = this._filled() === 0;
  }

  _syncKeys() {
    for (let i = 0; i < GLYPH_COUNT; i++) {
      const used = i === ORIGIN_GLYPH || this._entry.includes(i);
      this.keys[i].classList.toggle('used', used);
    }
  }

  _syncCursor() {
    for (let i = 0; i < GLYPH_COUNT; i++) this.keys[i].classList.toggle('cur', i === this._cursor);
  }

  _renderArchive() {
    const host = this.archList;
    host.textContent = '';
    const list = this._known.length ? this._known : [];
    if (!list.length) {
      add(host, 'div', 'wx-empty', 'NO STORED VECTORS');
      return;
    }
    list.forEach((entry, i) => {
      const addr = entry && entry.address ? entry.address : entry;
      if (!Array.isArray(addr)) return;
      const b = add(host, 'button', 'wx-ent');
      const l = add(b, 'div', 'l');
      add(l, 'span', null, (entry.label || 'ARCHIVE ' + this._pad(i + 1)).toUpperCase());
      add(l, 'span', null, addressToString(addr).toUpperCase());
      b.appendChild(this._strip(addr));
      b.addEventListener('click', () => this._fill(addr));
    });
  }

  // -- dial progress readout ----------------------------------------------

  _progShow() {
    if (this.disposed) return;
    clearTimeout(this._progHide);
    this.progEl.classList.add('on');
  }

  _progReset() {
    for (const c of this.progCells) {
      c.box.classList.remove('set', 'fail');
      this._paint(c.canvas, null, C.lock, 64);
    }
    this.progCount.textContent = '0/' + ADDRESS_LENGTH;
  }

  _progLock(index, glyph, ok) {
    if (this.disposed) return;
    this._progShow();
    const c = this.progCells[index];
    if (!c) return;
    this._paint(c.canvas, glyph == null ? ORIGIN_GLYPH : glyph, ok ? C.lock : C.red, 64);
    c.box.classList.toggle('set', ok);
    c.box.classList.toggle('fail', !ok);
    let n = 0;
    for (const cc of this.progCells) if (cc.box.classList.contains('set')) n++;
    this.progCount.textContent = n + '/' + ADDRESS_LENGTH;
  }

  _progDone(ok) {
    if (this.disposed) return;
    this.progCount.textContent = ok ? 'LOCKED' : 'NO LOCK';
    clearTimeout(this._progHide);
    this._progHide = this._later(() => {
      this.progEl.classList.remove('on');
      this._later(() => this._progReset(), 400);
    }, 3200);
  }

  // -- HUD ----------------------------------------------------------------

  /**
   * Blackout for the whole diegetic HUD. Used for the wormhole flight: the
   * objective, reticle and prompt all refer to a world the player is not in
   * for the duration, and reading "STEP THROUGH THE APERTURE" while already
   * mid-trip is the tell.
   */
  setHudVisible(on) {
    if (this.disposed) return;
    this.root.classList.toggle('wx-nohud', !on);
  }

  setObjective(text) {
    if (this.disposed) return;
    const t = text == null ? '' : String(text);
    this.objText.textContent = t.toUpperCase();
    this.objEl.classList.toggle('on', !!t);
  }

  setPrompt(text) {
    if (this.disposed) return;
    if (!text) { this.promptEl.classList.remove('on'); return; }
    let s = String(text);
    let key = 'E';
    const m = s.match(/^\s*\[([^\]]+)\]\s*(.*)$/);
    if (m) { key = m[1]; s = m[2]; }
    this.promptKey.textContent = key;
    this.promptText.textContent = s;
    this.promptEl.classList.add('on');
  }

  toast(text, ms = 3200) {
    if (this.disposed) return;
    const s = String(text == null ? '' : text);
    // "RECOVERED — SOMETHING" reads as a title card with a kicker line
    const parts = s.split(/\s+—\s+|\s+--\s+/);
    if (parts.length > 1) {
      this.toastSub.textContent = parts[0].toUpperCase();
      this.toastText.textContent = parts.slice(1).join(' — ').toUpperCase();
    } else {
      this.toastSub.textContent = '';
      this.toastText.textContent = s.toUpperCase();
    }
    this.toastEl.classList.remove('on');
    void this.toastEl.offsetWidth;
    this.toastEl.classList.add('on');
    clearTimeout(this._toastT);
    this._toastT = this._later(() => this.toastEl.classList.remove('on'), Math.max(400, ms));
  }

  subtitle(text, ms = 1600) {
    if (this.disposed) return;
    this.subText.textContent = String(text == null ? '' : text).toUpperCase();
    this.subEl.classList.add('on');
    clearTimeout(this._subT);
    this._subT = this._later(() => this.subEl.classList.remove('on'), Math.max(300, ms));
  }

  _syncReticle() {
    const blocked = this._bootOpen || this._dialerOpen || this._pauseOpen || this._bookOpen;
    const ph = this._phase || state.phase;
    const roaming = ph !== Phase.BOOT && ph !== Phase.TRANSIT;
    this.retEl.classList.toggle('on', !blocked && roaming);
    if (blocked) this.promptEl.classList.remove('on');
  }

  /** Full CRT treatment (vignette + heavy scanlines) only while a screen is up. */
  _screen(on) {
    this.crt.classList.toggle('on', !!on);
  }

  // -- address book / pause ----------------------------------------------

  showAddressBook(list) {
    if (this.disposed) return;
    if (Array.isArray(list)) this._book = list.slice();
    const host = this.bookList;
    host.textContent = '';
    if (!this._book.length) {
      add(host, 'div', 'wx-empty', 'NO WORLDS CHARTED');
    } else {
      this._book.forEach((entry, i) => {
        const addr = entry && entry.address ? entry.address : entry;
        const row = add(host, 'div', 'wx-brow');
        const meta = add(row, 'div', 'meta');
        add(meta, 'div', 'n', String((entry && (entry.label || entry.name)) || 'WORLD ' + this._pad(i + 1)).toUpperCase());
        add(meta, 'div', 'a', Array.isArray(addr) ? addressToString(addr).toUpperCase() : String(addr));
        if (Array.isArray(addr)) row.appendChild(this._strip(addr, 'big'));
      });
    }
    this._bookOpen = true;
    this.bookOv.classList.add('on');
    this._screen(true);
    this._syncReticle();
  }

  hideAddressBook() {
    if (this.disposed) return;
    this._bookOpen = false;
    this.bookOv.classList.remove('on');
    this._screen(this._pauseOpen || this._dialerOpen || this._bootOpen);
    this._syncReticle();
    this._uiGuard = 0.6;
  }

  showPause() {
    if (this.disposed) return;
    // recovered artifacts
    const a = this.menuArtifacts;
    a.textContent = '';
    const rec = (state && state.recovered) || [];
    if (!rec.length) add(a, 'div', 'wx-empty', 'NOTHING RECOVERED');
    for (const r of rec) {
      const it = add(a, 'div', 'wx-item');
      add(it, 'div', 'n', String(r.name || 'UNLABELLED').toUpperCase());
      if (r.description) add(it, 'div', 'd', String(r.description));
    }

    // address archive: stored vectors + anything charted
    const h = this.menuArchive;
    h.textContent = '';
    const seen = new Set();
    const rows = [];
    for (const e of this._known) if (e && Array.isArray(e.address)) rows.push(e);
    for (const e of this._book) {
      const addr = e && e.address ? e.address : e;
      if (Array.isArray(addr)) rows.push({ address: addr, label: (e && (e.label || e.name)) || 'CHARTED' });
    }
    if (state && state.visited) {
      for (const k of state.visited) if (!seen.has(k)) { seen.add(k); }
    }
    if (!rows.length) add(h, 'div', 'wx-empty', 'NO STORED VECTORS');
    for (const e of rows) {
      const it = add(h, 'div', 'wx-item');
      add(it, 'div', 'n', String(e.label || 'ARCHIVE').toUpperCase());
      it.appendChild(this._strip(e.address));
    }

    this._pauseOpen = true;
    this.menuOv.classList.add('on');
    this._screen(true);
    this._syncReticle();
    bus.emit('ui:pause', {});
  }

  hidePause() {
    if (this.disposed) return;
    this._pauseOpen = false;
    this.menuOv.classList.remove('on');
    this._screen(this._dialerOpen || this._bootOpen || this._bookOpen);
    this._syncReticle();
    this._uiGuard = 0.6;
    bus.emit('ui:resume', {});
  }
}

export default UI;
