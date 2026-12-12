import { Vector3 } from 'three';
export { isE5Bracket } from '../engine/brackets';

export type StageStyle = 'dark' | 'bright' | 'arcade';
export type Mode = 'single' | 'double';
export type Preview = 'piu' | 'e5';
export const PAD_TOP = 0.16;
// Lengthen the corners toward the center, keeping the rail-side edge fixed.
export const PAD_PITCH = 0.32;
export const PIU_SURFACE_DEPTH = 0.88;
export const PIU_CORNER_DEPTH = 0.35;
export const PIU_CENTER_DEPTH = 0.36;
export const PIU_GAP = 0.006;
export const PIU_ROW_PITCH = (PIU_SURFACE_DEPTH - PIU_GAP - PIU_CORNER_DEPTH) / 2;
export const PIU_MIDDLE_DEPTH = PIU_SURFACE_DEPTH - 2 * (PIU_CORNER_DEPTH + PIU_GAP);
export const PIU_PANEL_WIDTH = PAD_PITCH - PIU_GAP;
export const DECK_SPACING = 3 * PAD_PITCH + 0.04;
export const arcadeDistanceRange = { min: 0.90, max: 2.20, initial: 1.22 };
export const ARROWS = ['↙', '↖', '◆', '↗', '↘'] as const;
export const PAD_NAMES = ['左下', '左上', '中心', '右上', '右下'] as const;
export const PAD_COLORS = [0x6e91ff, 0xf3678d, 0xd6a8ff, 0xf3678d, 0x6e91ff] as const;

// Dancer faces −Z. +Z is the rear of both decks.
const directions = [[-1, 1], [-1, -1], [0, 0], [1, -1], [1, 1]] as const;
export const SINGLE_PADS = directions.map(([x, z]) => new Vector3(x * PAD_PITCH, PAD_TOP, z * PIU_ROW_PITCH));
export const DOUBLE_PADS = [-DECK_SPACING / 2, DECK_SPACING / 2].flatMap(x =>
  SINGLE_PADS.map(pad => new Vector3(pad.x + x, pad.y, pad.z)),
);
export const PAD_POSITIONS: Record<Mode, readonly Vector3[]> = { single: SINGLE_PADS, double: DOUBLE_PADS };
export const DECK_CENTERS: Record<Mode, readonly number[]> = { single: [0], double: [-DECK_SPACING / 2, DECK_SPACING / 2] };

export const BAR_RADIUS = 0.021;
export const RAIL_HALF_WIDTH = 0.29;
const railGrips = (center: number) =>
  [new Vector3(center - 0.245, 1.12, 0.49), new Vector3(center + 0.245, 1.12, 0.49)] as const;
export const BAR_GRIPS = {
  single: [railGrips(0)],
  double: [railGrips(-DECK_SPACING / 2), railGrips(DECK_SPACING / 2)],
} as const;

// Open E5-style deck with large corner plates and a small center plate.
// Dimensions are for the animation model, not manufacturing measurements.
export const E5_PAD_TOP = 0.106;
export const E5_DECK_WIDTH = 0.945;
const E5_SURFACE_HALF = 0.449;
const E5_DIAMOND_RADIUS = 0.193;
export const e5CenterRange = { min: 0.75, max: 1.3 };
const E5_PITCH = 0.254;
const E5_SPACING = 0.969;
const E5_SINGLE = directions.map(([x, z]) => new Vector3(x * E5_PITCH, E5_PAD_TOP, z * E5_PITCH));
export const E5_DECK_CENTERS: Record<Mode, readonly number[]> = {
  single: [0], double: [-E5_SPACING / 2, E5_SPACING / 2],
};
export const E5_PADS: Record<Mode, readonly Vector3[]> = {
  single: E5_SINGLE,
  double: E5_DECK_CENTERS.double.flatMap(x => E5_SINGLE.map(pad => new Vector3(pad.x + x, pad.y, pad.z))),
};

export type PadVertex = [x: number, z: number];

export function e5PanelOutline(index: number, inset = 0, centerScale = 1): PadVertex[] {
  const pad = index % 5;
  const centerRadius = E5_DIAMOND_RADIUS * centerScale;
  if (pad === 2) {
    const radius = centerRadius - Math.SQRT2 * inset;
    return [[0, -radius], [radius, 0], [0, radius], [-radius, 0]];
  }
  const signX = pad < 2 ? -1 : 1;
  const signZ = pad === 0 || pad === 4 ? 1 : -1;
  const outside = E5_SURFACE_HALF - inset;
  const cut = centerRadius + Math.SQRT2 * inset - inset;
  const points: PadVertex[] = [[inset, cut], [cut, inset], [outside, inset], [outside, outside], [inset, outside]];
  return points.map(([x, z]) => [x * signX, z * signZ]);
}

export function landingOutline(preview: Preview, mode: Mode, index: number, inset: number, centerScale = 1): PadVertex[] {
  if (preview === 'e5') {
    const offset = E5_DECK_CENTERS[mode][Math.floor(index / 5)];
    return e5PanelOutline(index, inset, centerScale).map(([x, z]) => [x + offset, z]);
  }
  const { x, z } = PAD_POSITIONS[mode][index];
  const half = PIU_PANEL_WIDTH / 2 - inset;
  const depth = (index % 5 === 2 ? PIU_CENTER_DEPTH : PIU_CORNER_DEPTH) / 2 - inset;
  return [[x - half, z - depth], [x + half, z - depth], [x + half, z + depth], [x - half, z + depth]];
}
