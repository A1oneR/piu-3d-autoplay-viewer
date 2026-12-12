import { upperBound } from './chart';
import type { Chart } from './chart';

export type ScrollMode = 'constant' | 'bpm';
export interface TimingPoint {
  time: number;
  beat: number;
  bpm: number; // Zero freezes the beat clock during a stop or delay.
}

function segment(chart: Chart, time: number): TimingPoint | undefined {
  const points = chart.timing;
  return points?.[upperBound(points, time, point => point.time) - 1];
}

export function beatAt(chart: Chart, time: number): number {
  const point = segment(chart, time);
  if (point) return point.beat + (time - point.time) * point.bpm / 60;
  return (time - (chart.timing?.[0]?.time ?? 0)) * chart.bpm / 60;
}

export function bpmLabel(chart: Chart, time: number): string {
  const bpm = segment(chart, time)?.bpm ?? chart.bpm;
  return Number(bpm.toFixed(3)) + ' BPM';
}

export function readTiming(value: unknown): TimingPoint[] | undefined {
  if (!Array.isArray(value) || !value.length) return;
  const points: TimingPoint[] = [];
  for (const item of value) {
    if (!item || ![item.time, item.beat, item.bpm].every(Number.isFinite) || item.bpm < 0) return;
    const { time, beat, bpm } = item;
    const prev = points.at(-1);
    // Positions must be monotone for the visible-note binary searches.
    if (prev && (time < prev.time || beat < prev.beat
      || beat < prev.beat + (time - prev.time - 0.000002) * prev.bpm / 60)) return;
    points.push({ time, beat, bpm });
  }
  return points.at(-1)!.bpm > 0 ? points : undefined;
}
