import { E5_PADS, isE5Bracket } from '../scene/layout';
import { isE5OuterBracket } from './brackets';
import type { Chart, Foot, Note } from './chart';

const FEET = ['L', 'R'] as const;

function legalContact(pads: number[]): boolean {
  return pads.length < 2 || (pads.length === 2 && isE5Bracket(pads[0], pads[1]));
}

// Keep the source score untouched. Only the E5 preview consumes these foot assignments.
export function e5Footwork(chart: Chart, locks: readonly (Foot | null)[]): Chart {
  const pads = E5_PADS[chart.mode];
  const positions = { L: pads[chart.mode === 'single' ? 0 : 4].clone(), R: pads[chart.mode === 'single' ? 4 : 5].clone() };
  const held = { L: new Map<number, number>(), R: new Map<number, number>() };
  const notes: Note[] = [];

  for (let start = 0; start < chart.notes.length;) {
    const time = chart.notes[start].time;
    let end = start + 1;
    while (end < chart.notes.length && chart.notes[end].time === time) end++;
    const row = chart.notes.slice(start, end);
    const keys = [...new Set(row.map(note => note.pad))];
    for (const foot of FEET) {
      for (const [pad, until] of held[foot]) if (until <= time) held[foot].delete(pad);
    }

    let best: Map<number, Foot> | undefined;
    let bestCost = Infinity;
    // Two feet can cover at most four distinct keys. Enumerate their legal ownerships.
    for (let mask = 0; keys.length <= 4 && mask < 2 ** keys.length; mask++) {
      const ownership = new Map<number, Foot>(keys.map((pad, bit) => [pad, FEET[(mask >> bit) & 1]]));
      if (row.some((note, index) => locks[start + index] && ownership.get(note.pad) !== locks[start + index])) continue;
      const pressed = (foot: Foot) => [...new Set([...held[foot].keys(), ...keys.filter(pad => ownership.get(pad) === foot)])];
      const left = pressed('L');
      const right = pressed('R');
      if (!legalContact(left) || !legalContact(right) || left.some(pad => right.includes(pad))) continue;
      const brackets = Number(left.length === 2 && isE5OuterBracket(left[0], left[1]))
        + Number(right.length === 2 && isE5OuterBracket(right[0], right[1]));
      const centroid = (keys: number[], foot: Foot) => keys.length === 2
        ? pads[keys[0]].clone().lerp(pads[keys[1]], 0.5) : keys.length === 1 ? pads[keys[0]] : positions[foot];
      const l = centroid(left, 'L');
      const r = centroid(right, 'R');
      const changed = row.reduce((count, note) => count + Number(ownership.get(note.pad) !== note.foot), 0);
      const cost = l.distanceTo(positions.L) + r.distanceTo(positions.R) + Math.max(0, l.x - r.x) * 1.65 + changed * 0.28 - brackets * 0.36;
      if (cost < bestCost) {
        best = ownership;
        bestCost = cost;
      }
    }
    const placed = row.map(note => ({ ...note, foot: best?.get(note.pad) ?? note.foot }));
    notes.push(...placed);
    for (const foot of FEET) {
      const presses = placed.filter(note => note.foot === foot);
      for (const note of presses) {
        if (note.type === 'hold') held[foot].set(note.pad, Math.max(note.endTime, held[foot].get(note.pad) ?? -Infinity));
      }
      const contacts = [...new Set([...held[foot].keys(), ...presses.map(note => note.pad)])];
      if (!contacts.length) continue;
      positions[foot].copy(pads[contacts[0]]);
      if (contacts.length === 2 && legalContact(contacts)) positions[foot].lerp(pads[contacts[1]], 0.5);
    }
    start = end;
  }
  return { ...chart, notes };
}
