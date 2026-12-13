import { bracketPair } from './brackets';
import type { Foot, Note } from './chart';
import type { Preview } from '../scene/layout';

export interface FootEdit { index: number; foot: Foot | null }
export type PairChoice = Foot | 'split';

export interface EditBeat {
  start: number;
  end: number;
  keys: number[];
  held: Record<Foot, number[]>;
}

export function editBeats(notes: readonly Note[]): EditBeat[] {
  const beats: EditBeat[] = [];
  const tracks = Array.from({ length: 3 }, () => ({ L: new Map<number, number>(), R: new Map<number, number>() }));
  for (let start = 0; start < notes.length;) {
    const time = notes[start].time;
    let end = start + 1;
    while (notes[end]?.time === time && notes[end].player === notes[start].player) end++;
    const holds = tracks[notes[start].player ?? 0];
    for (const foot of ['L', 'R'] as const) {
      for (const [pad, until] of holds[foot]) if (until <= time) holds[foot].delete(pad);
    }
    const row = notes.slice(start, end);
    beats.push({ start, end, keys: [...new Set(row.map(note => note.pad))], held: { L: [...holds.L.keys()], R: [...holds.R.keys()] } });
    for (const note of row) if (note.type === 'hold') {
      const owner = holds[note.foot];
      owner.set(note.pad, Math.max(owner.get(note.pad) ?? -Infinity, note.endTime));
    }
    start = end;
  }
  return beats;
}

export function planPairEdit(notes: readonly Note[], beat: EditBeat, pair: readonly [number, number],
  choice: PairChoice, preview: Preview): FootEdit[] | undefined {
  const [a, b] = pair;
  if (choice !== 'split' && !bracketPair(pair, preview)) return;
  const row = notes.slice(beat.start, beat.end);
  const existing = { L: new Set(beat.held.L), R: new Set(beat.held.R) };
  for (const note of row) {
    if (note.pad !== a && note.pad !== b) existing[note.foot].add(note.pad);
  }
  const legal = (keys: Set<number>) => keys.size < 2 || Boolean(bracketPair([...keys], preview));
  let best: FootEdit[] | undefined;
  let bestChanges = Infinity;
  const assignments: [Foot, Foot][] = choice === 'split' ? [['L', 'R'], ['R', 'L']] : [[choice, choice]];
  for (const [first, second] of assignments) {
    const pads = { L: new Set(existing.L), R: new Set(existing.R) };
    pads[first].add(a);
    pads[second].add(b);
    if (!legal(pads.L) || !legal(pads.R) || [...pads.L].some(pad => pads.R.has(pad))) continue;
    const edits = row.flatMap((note, offset) => note.pad === a || note.pad === b
      ? [{ index: beat.start + offset, foot: note.pad === a ? first : second }] : []);
    const changes = edits.reduce((total, { index, foot }) => total + Number(notes[index].foot !== foot), 0);
    if (changes < bestChanges) {
      bestChanges = changes;
      best = edits;
    }
  }
  return best;
}
