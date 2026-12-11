export type LoopPoint = 'a' | 'b';

export type LoopSelection =
  | { readonly enabled: false; readonly a?: number; readonly b?: number }
  | { readonly enabled: true; readonly a: number; readonly b: number };

const MIN_SPAN = 0.1;

export function loopPointBounds(points: LoopSelection, point: LoopPoint, start: number, end: number): [number, number] {
  // Round the gap bounds to avoid floating-point drift when nudging adjacent markers.
  const snap = (time: number) => Math.round(time * 1e6) / 1e6;
  return point === 'a'
    ? [start, Math.max(start, snap((points.b ?? end) - MIN_SPAN))]
    : [Math.min(end, snap((points.a ?? start) + MIN_SPAN)), end];
}

export function clampTime(time: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, time));
}

export function loopSelection(a: number | undefined, b: number | undefined, enabled: boolean): LoopSelection {
  return enabled && a !== undefined && b !== undefined && b > a ? { a, b, enabled: true } : { a, b, enabled: false };
}
