import { MathUtils, Vector3 } from 'three';
import { BAR_GRIPS, BAR_RADIUS, E5_PAD_TOP, PAD_TOP } from '../scene/layout';
import type { Preview } from '../scene/layout';
import type { Chart } from '../engine/chart';
import type { FootSample } from './FootMotionPlanner';
import { FootMotionPlanner } from './FootMotionPlanner';

export const defaultTuning = { lift: 0.12, smoothing: 0.56, twist: 0.82 };
export type Tuning = typeof defaultTuning;

export interface BodyPose {
  hip: Vector3;
  leftFoot: Vector3;
  rightFoot: Vector3;
  leftGrip: Vector3;
  rightGrip: Vector3;
  leftFootYaw?: number;
  rightFootYaw?: number;
  leftBracket: number;
  rightBracket: number;
  hasRail: boolean;
  yaw: number;
  chestYaw: number;
  lean: number;
  armSwing: number;
}

export class MotionController {
  readonly tuning: Tuning = { ...defaultTuning };
  readonly pose: BodyPose = {
    hip: new Vector3(), leftFoot: new Vector3(), rightFoot: new Vector3(),
    leftGrip: new Vector3(), rightGrip: new Vector3(), leftBracket: 0, rightBracket: 0, hasRail: true, yaw: 0, chestYaw: 0, lean: 0, armSwing: 0,
  };
  private readonly left: FootSample = { point: this.pose.leftFoot, support: 1, impact: 0, bracket: 0 };
  private readonly right: FootSample = { point: this.pose.rightFoot, support: 1, impact: 0, bracket: 0 };
  private planner: FootMotionPlanner;
  private centerScale = 1;
  private snap = true;
  private yawTarget = 0;

  constructor(private chart: Chart, private preview: Preview = 'piu') {
    this.planner = new FootMotionPlanner(chart, preview, this.centerScale);
  }

  setChart(chart: Chart, preview = this.preview): void {
    this.chart = chart;
    this.preview = preview;
    this.planner = new FootMotionPlanner(chart, preview, this.centerScale);
    this.reset();
  }

  setE5CenterScale(scale: number): void {
    if (scale === this.centerScale) return;
    this.centerScale = scale;
    if (this.preview === 'e5') this.planner = new FootMotionPlanner(this.chart, this.preview, scale);
  }

  reset(): void {
    this.snap = true;
    this.yawTarget = 0;
  }

  sample(time: number, dt: number): BodyPose {
    this.planner.sample('L', time, this.tuning.lift, this.left);
    this.planner.sample('R', time, this.tuning.lift, this.right);
    this.pose.leftFootYaw = this.left.yaw;
    this.pose.rightFootYaw = this.right.yaw;
    this.pose.leftBracket = this.left.bracket;
    this.pose.rightBracket = this.right.bracket;
    const hasRail = this.pose.hasRail = this.preview === 'piu';
    const { leftFoot: l, rightFoot: r, hip, leftGrip, rightGrip } = this.pose;
    const ratio = MathUtils.lerp(0.5, this.right.support / (this.left.support + this.right.support), hasRail ? 0.47 : 0.66);
    const span = Math.hypot(r.x - l.x, r.z - l.z);
    const follow = this.snap ? 1 : 1 - Math.exp(-MathUtils.lerp(31, 7, this.tuning.smoothing) * dt);
    const impact = Math.max(this.left.impact, this.right.impact);
    const x = MathUtils.lerp(l.x, r.x, ratio);
    const weightedDepth = MathUtils.lerp(l.z, r.z, ratio);
    const z = hasRail ? MathUtils.clamp(weightedDepth * 0.39 + 0.17, 0.037, 0.30) : weightedDepth * 0.88 - 0.025;
    const y = (hasRail ? PAD_TOP : E5_PAD_TOP) + 0.89 - MathUtils.clamp((span - 0.34) * 0.19, 0, 0.31) - impact * 0.025;
    hip.set(MathUtils.lerp(hip.x, x, follow), MathUtils.lerp(hip.y, y, follow), MathUtils.lerp(hip.z, z, follow));

    const dx = r.x - l.x;
    const dz = r.z - l.z;
    if (span > 0.035) {
      const heading = -Math.atan2(dz, dx);
      // With nearly coincident Z, keep the preceding crossover side to avoid a 180° discontinuity.
      if (dx >= 0 || Math.abs(dz) > 0.045 || this.snap) {
        this.yawTarget = MathUtils.clamp(heading, -1.13, 1.13);
      }
    }
    const twist = this.yawTarget * this.tuning.twist;
    this.pose.yaw = MathUtils.lerp(this.pose.yaw, twist, follow);
    this.pose.chestYaw = MathUtils.lerp(this.pose.chestYaw, twist * 0.42, follow);
    const lean = hasRail ? 0.11 + Math.max(0, 0.1 - hip.z) * 0.35 : -0.10;
    this.pose.lean = MathUtils.lerp(this.pose.lean, lean, follow);
    const swing = MathUtils.clamp(dz * 0.045 + (this.left.support - this.right.support) * 0.052
      + (this.right.impact - this.left.impact) * 0.022, -0.058, 0.058);
    this.pose.armSwing = MathUtils.lerp(this.pose.armSwing, swing, this.snap ? 1 : 1 - Math.exp(-13 * dt));

    if (hasRail) {
      const [min, max] = BAR_GRIPS[this.chart.mode];
      const rawCenter = this.chart.mode === 'single'
        ? Math.sign(hip.x) * Math.max(0, Math.abs(hip.x) - 0.17)
        : hip.x;
      const handCenter = MathUtils.clamp(rawCenter, min.x + 0.25, max.x - 0.25);
      leftGrip.set(MathUtils.lerp(leftGrip.x, handCenter - 0.23, follow), min.y + BAR_RADIUS * 0.53, min.z - BAR_RADIUS);
      rightGrip.set(MathUtils.lerp(rightGrip.x, handCenter + 0.23, follow), max.y + BAR_RADIUS * 0.53, max.z - BAR_RADIUS);
    }
    this.snap = false;
    return this.pose;
  }
}
