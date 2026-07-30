// Every world and every artifact gets an invented designation derived from the
// dialled address. The syllabary is deliberately synthetic — nothing here maps
// onto a real language, place or existing fiction.

import { makeRNG } from '../core/rng.js';

const CATALOGUE = ['KX', 'VH', 'TRN', 'ZQ', 'ARC', 'NLM', 'OMR', 'PYX', 'SEV', 'DRN', 'IBX', 'QUL'];

const HEAD = ['Tess', 'Vor', 'Khal', 'Ammu', 'Sel', 'Nyr', 'Orr', 'Thal', 'Ish', 'Zar',
  'Cael', 'Mur', 'Ebb', 'Ossi', 'Ryn', 'Ulth', 'Vash', 'Kirr', 'Ansi', 'Dree',
  'Hesh', 'Lom', 'Praz', 'Tuun', 'Wex', 'Yrr', 'Ghal', 'Sund', 'Vell', 'Umbe'];

const TAIL = ['ura', 'is', 'oth', 'ann', 'ex', 'ari', 'un', 'eth', 'or', 'ia',
  'esh', 'ov', 'ael', 'ib', 'ynn', 'ost', 'ura', 'em', 'ash', 'ol'];

const EPITHET = ['Reach', 'Verge', 'Expanse', 'Hollow', 'Threshold', 'Shelf', 'Divide',
  'Waste', 'Basin', 'Terminus', 'Span', 'Meridian', 'Rise', 'Fold', 'Descent',
  'Approach', 'Quarter', 'Drift', 'Marches', 'Stand'];

const RELIC_FORM = ['Core', 'Node', 'Ingot', 'Reliquary', 'Sigil-Stone', 'Vessel', 'Anchor',
  'Lattice', 'Coil', 'Tally-Stone', 'Casket', 'Spindle', 'Wafer', 'Keystone', 'Beacon'];

const RELIC_ADJ = ['Sealed', 'Fractured', 'Weeping', 'Silent', 'Cold', 'Half-Buried',
  'Humming', 'Blackened', 'Unspent', 'Patient', 'Hollow', 'Bright'];

const RELIC_LINE = [
  'Still warm, though nothing here has been warm for a very long time.',
  'The surface answers pressure a fraction of a second before you apply it.',
  'Heavier than its size allows. Something inside it is still turning.',
  'Cut from one piece. No tool marks, no seams, no wear.',
  'It hums at the edge of hearing and the hum follows you when you move.',
  'The inner faces are polished mirror-bright and reflect nothing at all.',
  'Cold enough to sting, and it does not take heat from your glove.',
  'Whoever set it down did so carefully, and did not come back for it.',
  'The markings continue under the surface, layer after layer, all the way down.',
  'It shifts weight when carried, as if orienting on something distant.',
  'Buried to the shoulder and levered free with a sound like a held breath.',
  'A tally is scored into one face. The count is not finished.',
];

/** Deterministic world designation, e.g. "VH-2291 · Ossiath Verge". */
export function worldName(seed) {
  const rng = makeRNG(seed ^ 0x5bd1e995);
  const code = `${rng.pick(CATALOGUE)}-${String(rng.int(1000, 9899))}`;
  const proper = rng.pick(HEAD) + rng.pick(TAIL);
  return { code, proper, full: `${code} · ${proper} ${rng.pick(EPITHET)}` };
}

/** Deterministic artifact name + one-line field note. */
export function artifactName(seed, worldProper) {
  const rng = makeRNG(seed ^ 0x27d4eb2f);
  const name = rng.bool(0.55)
    ? `${worldProper} ${rng.pick(RELIC_FORM)}`
    : `The ${rng.pick(RELIC_ADJ)} ${rng.pick(RELIC_FORM)}`;
  return { name, description: rng.pick(RELIC_LINE) };
}
