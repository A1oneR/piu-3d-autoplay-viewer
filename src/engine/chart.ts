import { PAD_POSITIONS } from '../scene/layout';
import type { Mode, Preview } from '../scene/layout';

export type Foot = 'L' | 'R';
export type Player = 1 | 2;
export type Note = { player?: Player } & (
  | { time: number; pad: number; foot: Foot; footLocked?: boolean; type: 'tap' }
  | { time: number; pad: number; foot: Foot; footLocked?: boolean; type: 'hold'; endTime: number });

export interface Chart {
  /** Presentation only. The source chart and stored foot edits stay unchanged. */
  coop?: boolean;
  routine?: boolean;
  pairedFeet?: string;
  title: string;
  sourceTitle?: string;
  sourceVariant?: string;
  difficulty?: string;
  preview?: Preview;
  bpm: number;
  timing?: import('./timing').TimingPoint[];
  mode: Mode;
  notes: Note[];
}

export type UnassignedNote = Note extends infer N ? N extends Note ? Omit<N, 'foot'> & { foot?: Foot } : never : never;
export const noteEnd = (note: UnassignedNote): number => note.type === 'hold' ? note.endTime : note.time;
export const compareNotes = (a: UnassignedNote, b: UnassignedNote): number =>
  a.time - b.time || (a.player ?? 0) - (b.player ?? 0) || a.pad - b.pad;

export function routineFeet(input: UnassignedNote[]): Note[] {
  return ([1, 2] as const).flatMap(player =>
    assignFeet(input.filter(n => n.player === player), 'double')).sort(compareNotes);
}

const inferredFeet = new WeakSet<UnassignedNote>();

export function hasInferredFoot(note: Note): boolean {
  return inferredFeet.has(note);
}

export function upperBound<T>(array: readonly T[], value: number, key: (item: T) => number): number {
  let start = 0;
  let end = array.length;
  while (start < end) {
    const middle = (start + end) >>> 1;
    if (key(array[middle]) <= value) start = middle + 1;
    else end = middle;
  }
  return start;
}

export function assignFeet(input: UnassignedNote[], mode: Mode): Note[] {
  const pads = PAD_POSITIONS[mode];
  const notes = input.slice().sort(compareNotes);
  const owner = notes[0]?.player;
  const center = owner ? pads[owner === 1 ? 2 : 7].x : 0;
  const positions = { L: center - 0.23, R: center + 0.23 };
  const depths = { L: 0.2, R: 0.2 };
  const occupied = { L: -Infinity, R: -Infinity };
  let last: Foot = 'R';

  for (let start = 0; start < notes.length;) {
    const time = notes[start].time;
    let end = start + 1;
    while (end < notes.length && notes[end].time === time) end++;
    const used = new Set(notes.slice(start, end).flatMap(note => note.foot ? [note.foot] : []));
    for (let i = start; i < end; i++) {
      const note = notes[i];
      const point = pads[note.pad];
      const cost = (foot: Foot): number => {
        const opposite = foot === 'L' ? 'R' : 'L';
        const crossing = foot === 'L' ? point.x - positions[opposite] : positions[opposite] - point.x;
        // On a shared deck the trailing foot must catch up during long
        // traversals, even when repeating the leading foot is locally cheaper.
        const span = Math.hypot(point.x - positions[opposite], point.z - depths[opposite]);
        const travel = owner ? Math.max(0, span - 0.70) * 4 + (last === foot ? 0.27 : 0)
          + (occupied[foot] >= time - 0.045 ? 1.5 : 0) : 0;
        return Math.hypot(point.x - positions[foot], point.z - depths[foot])
          + travel
          + Math.max(0, crossing) * 0.72 + (last === foot ? 0.3 : 0)
          + (used.has(foot) ? 2 : 0) + (occupied[foot] > time ? 4 : 0);
      };
      const foot = note.foot ?? (cost('L') <= cost('R') ? 'L' : 'R');
      if (!note.foot) inferredFeet.add(note);
      note.foot = foot;
      last = foot;
      used.add(foot);
      positions[foot] = point.x;
      depths[foot] = point.z;
      if (note.type === 'hold') occupied[foot] = Math.max(occupied[foot], note.endTime);
    }
    start = end;
  }
  return notes as Note[];
}
