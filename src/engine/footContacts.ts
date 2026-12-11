import { bracketPair } from './brackets';
import type { Note } from './chart';
import type { Preview } from '../scene/layout';

export interface FootContact {
  time: number;
  release: number;
  pads: number[];
  held: number[];
  pair?: [number, number];
  pairEnd?: number;
  settling: boolean;
  pivot: boolean;
}

// Resolve simultaneous attacks together, including pads already held by this foot.
export function footContacts(notes: readonly Note[], preview: Preview): FootContact[] {
  const events = new Map<number, Note[]>();
  for (const note of notes) {
    const row = events.get(note.time) ?? [];
    row.push(note);
    events.set(note.time, row);
    if (note.type === 'hold' && !events.has(note.endTime)) events.set(note.endTime, []);
  }

  const contacts: FootContact[] = [];
  const holds = new Map<number, number>();
  for (const [time, row] of [...events].sort(([a], [b]) => a - b)) {
    for (const [pad, end] of holds) if (end <= time) holds.delete(pad);
    const pivot = holds.size > 0;
    for (const note of row) {
      if (note.type === 'hold') holds.set(note.pad, Math.max(note.endTime, holds.get(note.pad) ?? -Infinity));
    }
    const held = [...holds.keys()];
    const pads = [...new Set([...held, ...row.map(note => note.pad)])];
    if (!pads.length) continue;
    const pair = bracketPair(pads, preview);
    const pairEnd = pair ? Math.min(holds.get(pair[0]) ?? time + 0.105, holds.get(pair[1]) ?? time + 0.105) : undefined;
    contacts.push({ time, release: Math.max(time, ...holds.values()), pads, held, pair, pairEnd, settling: !row.length, pivot });
  }
  return contacts;
}
