import type { Mode } from './layout';

// Coordinates are in the usable screen area between the title and combo bars.
export const screenArea = { width: 640, height: 432 };
export const defaultLaneWidth = { single: 212, double: 480 };
export const minLaneWidth = { single: 112, double: 224 };
export const minLaneHeight = 144;
export type ArcadeStyle = 'classic' | 'dancer-studio';
export interface DancerStudioProfile {
  p1Name: string;
  p2Name: string;
  p1Avatar?: string;
  p2Avatar?: string;
}
export const defaultDancerStudioProfile: DancerStudioProfile = {
  p1Name: '1P玩家',
  p2Name: '2P玩家',
};
export interface LaneRect { x: number; y: number; width: number; height: number }
export type ArcadeLayouts = Record<Mode, LaneRect>;

export function presetX(side: 'left' | 'center' | 'right', width: number): number {
  const space = screenArea.width - width;
  const margin = Math.min(28, Math.floor(space / 3));
  return side === 'left' ? margin : side === 'right' ? space - margin : Math.round(space / 2);
}

export function laneRect(mode: Mode, value?: Partial<LaneRect>, right = false): LaneRect {
  const limit = (n: number | undefined, min: number, max: number, fallback: number) =>
    typeof n === 'number' && Number.isFinite(n) ? Math.max(min, Math.min(max, Math.round(n))) : fallback;
  const width = limit(value?.width, minLaneWidth[mode], screenArea.width, defaultLaneWidth[mode]);
  const height = limit(value?.height, minLaneHeight, screenArea.height, screenArea.height);
  const side = mode === 'double' ? 'center' : right ? 'right' : 'left';
  return {
    width, height,
    x: limit(value?.x, 0, screenArea.width - width, presetX(side, width)),
    y: limit(value?.y, 0, screenArea.height - height, 0),
  };
}
