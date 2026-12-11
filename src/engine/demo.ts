import type { Chart, Foot, Note } from './chart';

const BPM = 140;
type Step = [beat: number, pad: number, foot: Foot, beatsHeld?: number];
const single: Step[] = [
  [2, 1, 'L'], [2.5, 3, 'R'], [3, 0, 'L'], [3.5, 4, 'R'],
  [4, 2, 'L'], [4.5, 3, 'R'], [5, 1, 'L'], [5.5, 4, 'R'],
  [6, 0, 'L'], [6, 4, 'R'], [7, 1, 'L'], [7, 3, 'R'],
  [8, 2, 'R'], [8.5, 3, 'L'], [9, 4, 'R'], [9.5, 2, 'L'],
  [10, 1, 'R'], [10.5, 0, 'L'], [11, 2, 'R'], [11.5, 1, 'L'],
  [12, 0, 'L', 4], [12, 3, 'R'], [13, 2, 'R'], [14, 4, 'R'], [15, 3, 'R'],
  [16, 2, 'L'], [16.5, 4, 'R'], [17, 1, 'L'], [17.5, 3, 'R'],
  [18, 1, 'L', 2], [18, 3, 'R', 2], [21, 2, 'L'], [21.5, 4, 'R'],
  [22, 3, 'L'], [22.5, 2, 'R'], [23, 0, 'L'], [23.5, 1, 'R'],
  [24, 1, 'L'], [24, 4, 'R'], [25, 2, 'L'], [25.5, 3, 'R'],
  [26, 0, 'L'], [26.5, 2, 'R'], [27, 1, 'L'], [27.5, 4, 'R'],
  [28, 0, 'L'], [28, 4, 'R'], [30, 1, 'L', 3], [30, 3, 'R', 3],
];
const double: Step[] = [
  [2, 3, 'L'], [2.5, 5, 'R'], [3, 4, 'L'], [3.5, 6, 'R'],
  [4, 5, 'L'], [4.5, 7, 'R'], [5, 6, 'L'], [5.5, 8, 'R'],
  [6, 7, 'L'], [6, 9, 'R'], [7, 6, 'L'], [7, 8, 'R'],
  [8, 7, 'R'], [8.5, 8, 'L'], [9, 9, 'R'], [9.5, 7, 'L'],
  [10, 6, 'R'], [10.5, 5, 'L'], [11, 4, 'R'], [11.5, 3, 'L'],
  [12, 3, 'L', 4], [12, 5, 'R'], [13, 6, 'R'], [14, 4, 'R'], [15, 2, 'R'],
  [16, 1, 'L'], [16.5, 2, 'R'], [17, 0, 'L'], [17.5, 4, 'R'],
  [18, 1, 'L', 2], [18, 3, 'R', 2], [21, 2, 'L'], [21.5, 4, 'R'],
  [22, 3, 'L'], [22.5, 6, 'R'], [23, 4, 'L'], [23.5, 5, 'R'],
  [24, 4, 'L'], [24, 6, 'R'], [25, 5, 'L'], [25.5, 7, 'R'],
  [26, 6, 'L'], [26.5, 8, 'R'], [27, 7, 'L'], [27.5, 9, 'R'],
  [28, 5, 'L'], [28, 9, 'R'], [30, 6, 'L', 3], [30, 8, 'R', 3],
];

export function demoChart(mode: Chart['mode']): Chart {
  const notes = (mode === 'single' ? single : double).map(([beat, pad, foot, held]): Note => {
    const time = beat * 60 / BPM;
    return held ? { time, pad, foot, type: 'hold', endTime: (beat + held) * 60 / BPM } : { time, pad, foot, type: 'tap' };
  });
  return { title: 'Neon Footwork', bpm: BPM, mode, notes };
}

export function e5DemoChart(mode: Chart['mode']): Chart {
  const notes: Note[] = [];
  const pairs = [[1, 3], [0, 1], [3, 4], [0, 4]] as const;
  for (const deck of mode === 'single' ? [0] : [0, 1]) {
    for (const [index, [a, b]] of pairs.entries()) {
      const time = (2 + 3 * index + 12 * deck) * 60 / BPM;
      const foot = index % 2 ? 'R' : 'L';
      const support = foot === 'L' ? 'R' : 'L';
      notes.push({ time, pad: a + 5 * deck, foot, type: 'tap' },
        { time, pad: 2 + 5 * deck, foot: support, type: 'tap' },
        { time, pad: b + 5 * deck, foot, type: 'tap' });
    }
  }
  notes.sort((a, b) => a.time - b.time || a.pad - b.pad);
  return { title: 'E 舞封键示范', bpm: BPM, mode, notes };
}
