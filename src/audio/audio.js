// STUB — replaced by the AUDIO agent. See ARCHITECTURE.md.
export class AudioEngine {
  constructor() {
    this.ctx = null;
    this.master = null;
  }
  async resume() {
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      this.ctx = new AC();
      this.master = this.ctx.createGain();
      this.master.gain.value = 0.6;
      this.master.connect(this.ctx.destination);
    }
    if (this.ctx.state === 'suspended') await this.ctx.resume();
  }
  play(name) {
    if (!this.ctx) return { stop() {} };
    const o = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    o.frequency.value = 220;
    g.gain.setValueAtTime(0.0001, this.ctx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.15, this.ctx.currentTime + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, this.ctx.currentTime + 0.2);
    o.connect(g).connect(this.master);
    o.start();
    o.stop(this.ctx.currentTime + 0.25);
    return { stop: () => o.stop() };
  }
  setAmbience() {}
  setListener() {}
  dispose() { this.ctx?.close(); }
}
