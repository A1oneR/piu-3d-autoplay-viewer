import { MathUtils, Plane, Vector3 } from 'three';
import { RoutinePath } from './RoutinePath';
import type { Chart } from '../engine/chart';
import { DECK_CENTERS, E5_DECK_CENTERS } from '../scene/layout';
import type { Preview } from '../scene/layout';
import { MotionController } from './MotionController';
import type { BodyPose, Tuning } from './MotionController';

// A Single chart is played in unison. Double has one shared clock and score,
// but each half has its own support foot, holds, brackets and rail.
export function playerChart(chart: Chart, player: 0 | 1): Chart {
  if (chart.routine) return { ...chart, notes: chart.notes.filter(n => n.player === player + 1) };
  if (chart.mode === 'single') return chart;
  return { ...chart, mode: 'single', notes: chart.notes
    .filter(note => Math.floor(note.pad / 5) === player)
    .map(note => ({ ...note, pad: note.pad % 5 })) };
}

class Dancer {
  readonly controller: MotionController;
  private readonly world: BodyPose;
  private readonly forecast = { left: new Vector3(), right: new Vector3() };
  private readonly points = { hip: new Vector3(), leftGrip: new Vector3(), rightGrip: new Vector3(),
    leftFoot: new Vector3(), rightFoot: new Vector3() };

  constructor(chart: Chart, preview: Preview, readonly side: -1 | 1, private readonly center: number) {
    this.controller = new MotionController(chart, preview, true);
    this.world = { ...this.controller.pose, coopSide: chart.routine ? undefined : side,
      boundary: new Plane(new Vector3(side, 0, 0)), ...this.points };
  }

  sample(time: number, dt: number, tuning: Tuning): BodyPose {
    Object.assign(this.controller.tuning, tuning);
    const local = this.controller.sample(time, dt);
    const pose = Object.assign(this.world, local, this.points);
    // World corrections must never feed back into local pose smoothing.
    for (const key of ['leftFoot', 'rightFoot', 'hip', 'leftGrip', 'rightGrip'] as const) {
      pose[key].copy(local[key]);
      if (pose.coopSide) pose[key].x += this.center;
    }
    if (!pose.coopSide) return pose;
    if (local.nextSupport) {
      pose.nextSupport = this.forecast;
      for (const side of ['left', 'right'] as const) {
        const foot = this.forecast[side].copy(local.nextSupport[side]);
        foot.x = this.side * Math.max(0.16, this.side * (foot.x + this.center));
      }
    }
    // Reserve space for both shoe widths, even on inward detours. A regular
    // inner pad still has room to land on its outer half.
    for (const foot of [pose.leftFoot, pose.rightFoot]) {
      foot.x = this.side * Math.max(0.16, this.side * foot.x);
    }
    pose.hip.x = this.side * Math.max(0.34, this.side * pose.hip.x);
    return pose;
  }
}

export class CoopMotion {
  private readonly path?: RoutinePath;
  private readonly left: Dancer;
  private readonly right: Dancer;
  constructor(chart: Chart, preview: Preview) {
    const centers = (preview === 'piu' ? DECK_CENTERS : E5_DECK_CENTERS).double;
    this.left = new Dancer(playerChart(chart, 0), preview, -1, centers[0]);
    this.right = new Dancer(playerChart(chart, 1), preview, 1, centers[1]);
    if (chart.routine) this.path = new RoutinePath(chart, preview, [this.left.controller, this.right.controller]);
  }

  reset(): void {
    this.left.controller.reset();
    this.right.controller.reset();
  }

  setE5CenterScale(scale: number): void {
    this.left.controller.setE5CenterScale(scale);
    this.right.controller.setE5CenterScale(scale);
  }

  sample(time: number, dt: number, tuning: Tuning): readonly [BodyPose, BodyPose] {
    const a = this.left.sample(time, dt, tuning);
    const b = this.right.sample(time, dt, tuning);
    if (this.path) {
      this.path.apply(time, a, b);
      return [a, b];
    }
    // Continuous shoulder separation. Pay for the extra reach with the legs,
    // never by moving a planted shoe or letting go of the rail.
    const gap = b.hip.x - a.hip.x;
    const target = a.hasRail ? 0.86 : 0.98;
    const correction = Math.max(0, target - gap) / 2;
    a.hip.x -= correction;
    b.hip.x += correction;
    const close = 1 - MathUtils.smoothstep(gap, target - 0.08, target + 0.12);
    for (const pose of [a, b]) {
      pose.waistRoll *= 1 - 0.65 * close;
      pose.chestRoll *= 1 - 0.65 * close;
      pose.armSway *= 1 - 0.8 * close;
    }
    return [a, b];
  }
}
