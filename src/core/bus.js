// Tiny synchronous event bus + shared game state.
// Subsystems talk through this instead of holding references to each other.

const listeners = new Map();

export const bus = {
  on(evt, fn) {
    if (!listeners.has(evt)) listeners.set(evt, new Set());
    listeners.get(evt).add(fn);
    return () => bus.off(evt, fn);
  },
  once(evt, fn) {
    const off = bus.on(evt, (...a) => { off(); fn(...a); });
    return off;
  },
  off(evt, fn) {
    const s = listeners.get(evt);
    if (s) s.delete(fn);
  },
  emit(evt, payload) {
    const s = listeners.get(evt);
    if (!s) return;
    for (const fn of Array.from(s)) {
      try { fn(payload); } catch (e) { console.error(`[bus] ${evt} handler failed`, e); }
    }
  },
  clear() { listeners.clear(); },
};

/**
 * Game phases.
 *   BOOT       – building the facility
 *   IDLE       – free roam in the embarkation room, ring dormant
 *   DIALING    – ring spinning / symbols locking
 *   OPEN       – event horizon established, walk-through allowed
 *   TRANSIT    – whiteout at the threshold, either side of the trip
 *   TUNNEL     – in the wormhole, flying it (src/tunnel)
 *   OFFWORLD   – free roam on the alien world
 *   SHUTDOWN   – horizon collapsing
 */
export const Phase = Object.freeze({
  BOOT: 'BOOT',
  IDLE: 'IDLE',
  DIALING: 'DIALING',
  OPEN: 'OPEN',
  TRANSIT: 'TRANSIT',
  TUNNEL: 'TUNNEL',
  OFFWORLD: 'OFFWORLD',
  SHUTDOWN: 'SHUTDOWN',
});

export const state = {
  phase: Phase.BOOT,
  /** which side of the wormhole the player is standing on */
  location: 'facility', // 'facility' | 'offworld'
  /** current dialled address, array of glyph ids */
  address: [],
  /** worlds already visited, keyed by address string */
  visited: new Set(),
  /** artifacts recovered */
  recovered: [],
  /** currently displayed world record (see world contract in ARCHITECTURE.md) */
  world: null,
  /** seconds since boot */
  time: 0,
  paused: false,
};

export function setPhase(p) {
  if (state.phase === p) return;
  const prev = state.phase;
  state.phase = p;
  bus.emit('phase', { phase: p, prev });
}
