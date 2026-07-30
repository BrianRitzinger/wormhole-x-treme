// STUB — replaced by the UI agent. See ARCHITECTURE.md.
import { bus } from '../core/bus.js';
import { randomAddress } from '../core/glyphs.js';

export class UI {
  constructor() {
    this.root = document.createElement('div');
    this.root.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:10;';
    this.root.innerHTML = `
      <div id="ui-boot" style="position:absolute;inset:0;background:#05070b;display:flex;
        align-items:center;justify-content:center;color:#8fd0ff;font:14px ui-monospace,monospace;">
        INITIALISING…</div>
      <div id="ui-obj" style="position:absolute;top:16px;left:16px;color:#9ad6ff;font:12px ui-monospace,monospace;"></div>
      <div id="ui-prompt" style="position:absolute;bottom:22%;width:100%;text-align:center;color:#ffd98a;font:13px ui-monospace,monospace;"></div>
      <div id="ui-toast" style="position:absolute;top:12%;width:100%;text-align:center;color:#cfe8ff;font:16px ui-monospace,monospace;"></div>
    `;
    document.body.appendChild(this.root);
    this.boot = this.root.querySelector('#ui-boot');
    this.obj = this.root.querySelector('#ui-obj');
    this.promptEl = this.root.querySelector('#ui-prompt');
    this.toastEl = this.root.querySelector('#ui-toast');
  }
  showBoot() { this.boot.style.display = 'flex'; }
  hideBoot() { this.boot.style.display = 'none'; }
  openDialer() {
    // stub: immediately dial a random address
    setTimeout(() => bus.emit('ui:dial', { address: randomAddress(Date.now() & 0xffff) }), 200);
  }
  closeDialer() {}
  setPrompt(t) { this.promptEl.textContent = t || ''; }
  setObjective(t) { this.obj.textContent = t || ''; }
  toast(t, ms = 2500) {
    this.toastEl.textContent = t;
    clearTimeout(this._tt);
    this._tt = setTimeout(() => (this.toastEl.textContent = ''), ms);
  }
  subtitle(t, ms) { this.toast(t, ms); }
  showAddressBook() {}
  update() {}
  dispose() { this.root.remove(); }
}
