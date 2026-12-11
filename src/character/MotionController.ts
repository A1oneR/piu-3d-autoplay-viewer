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
  separateRails: boolean;
  yaw: number;
  chestYaw: number;
  lean: number;
  armSwing: number;
  armDrift: Vector3;
}

const vertical = new Vector3(0, 1, 0);

function doubleGrip(grip: Vector3, desiredX: number, [min, max]: readonly [Vector3, Vector3]): void {
  const x = MathUtils.clamp(desiredX, min.x + BAR_RADIUS, max.x - BAR_RADIUS);
  grip.set(x, min.y + BAR_RADIUS * 0.53, min.z - BAR_RADIUS);
}

export class MotionController {
  readonly tuning: Tuning = { ...defaultTuning };
  readonly pose: BodyPose = {
    hip: new Vector3(), leftFoot: new Vector3(), rightFoot: new Vector3(),
    leftGrip: new Vector3(), rightGrip: new Vector3(), leftBracket: 0, rightBracket: 0, hasRail: true, yaw: 0, chestYaw: 0, lean: 0, armSwing: 0,
    separateRails: false, armDrift: new Vector3(),
  };
  private readonly left: FootSample = { point: this.pose.leftFoot, stance: new Vector3(), travelYaw: 0, support: 1, impact: 0, bracket: 0 };
  private readonly right: FootSample = { point: this.pose.rightFoot, stance: new Vector3(), travelYaw: 0, support: 1, impact: 0, bracket: 0 };
  private readonly armLag = new Vector3();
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
    this.pose.leftBracket = this.left.bracket;
    this.pose.rightBracket = this.right.bracket;
    const hasRail = this.pose.hasRail = this.preview === 'piu';
    const doubleRail = this.pose.separateRails = hasRail && this.chart.mode === 'double';
    const { leftFoot: l, rightFoot: r, hip, leftGrip, rightGrip } = this.pose;
    this.armLag.copy(hip);
    const previousChestYaw = this.pose.chestYaw;
    const ratio = MathUtils.lerp(0.5, this.right.support / (this.left.support + this.right.support), hasRail ? 0.47 : 0.66);
    const span = Math.hypot(r.x - l.x, r.z - l.z);
    const follow = this.snap ? 1 : 1 - Math.exp(-MathUtils.lerp(31, 7, this.tuning.smoothing) * dt);
    const impact = Math.max(this.left.impact, this.right.impact);
    const weightCenter = MathUtils.lerp(l.x, r.x, ratio);
    // Near a far edge, counterbalance inward so the opposite hand can keep its grip.
    const x = doubleRail ? MathUtils.lerp(weightCenter, MathUtils.clamp(weightCenter, -0.37, 0.37), 0.77) : weightCenter;
    const weightedDepth = MathUtils.lerp(l.z, r.z, ratio);
    const z = hasRail ? MathUtils.clamp(weightedDepth * 0.39 + 0.17, 0.037, 0.30) : weightedDepth * 0.88 - 0.025;
    const y = (hasRail ? PAD_TOP : E5_PAD_TOP) + 0.89 - MathUtils.clamp((span - 0.34) * 0.19, 0, 0.31) - impact * 0.025;
    hip.set(MathUtils.lerp(hip.x, x, follow), MathUtils.lerp(hip.y, y, follow), MathUtils.lerp(hip.z, z, follow));

    const dx = r.x - l.x;
    const dz = r.z - l.z;
    if (!hasRail) {
      const width = this.right.stance.x - this.left.stance.x;
      const depth = this.right.stance.z - this.left.stance.z;
      const travel = this.left.travelYaw + this.right.travelYaw;
      if (width < -0.045 && Math.abs(depth) < 0.065) {
        // Keep turning to the same side through a crossover with both keys in the same row.
        const direction = Math.abs(this.yawTarget) > 0.12 ? this.yawTarget : travel || -depth || 1;
        this.yawTarget = Math.sign(direction) * 1.43;
      } else {
        const heading = Math.atan2(-depth, Math.max(0.085, width));
        this.yawTarget = MathUtils.clamp(heading + travel * 0.24, -1.43, 1.43);
      }
    } else if (span > 0.035) {
      const heading = -Math.atan2(dz, dx);
      // With nearly coincident Z, keep the preceding crossover side to avoid a 180° discontinuity.
      if (dx >= 0 || Math.abs(dz) > 0.045 || this.snap) {
        this.yawTarget = MathUtils.clamp(heading, -1.13, 1.13);
      }
    }
    const twist = this.yawTarget * this.tuning.twist;
    const chestTarget = twist * (hasRail ? 0.42 : 0.87);
    const turnLimit = hasRail || this.snap ? Infinity : 8 * dt;
    this.pose.yaw += MathUtils.clamp((twist - this.pose.yaw) * follow, -turnLimit, turnLimit);
    this.pose.chestYaw += MathUtils.clamp((chestTarget - this.pose.chestYaw) * follow, -turnLimit, turnLimit);
    const footTurn = this.pose.yaw * 0.84;
    // At full bracket contact the planned toe-to-heel angle takes over completely.
    this.pose.leftFootYaw = hasRail ? this.left.yaw : (this.left.yaw ?? 0)
      + (footTurn + 0.14 + this.left.travelYaw * this.tuning.twist * 0.28) * (1 - this.left.bracket);
    this.pose.rightFootYaw = hasRail ? this.right.yaw : (this.right.yaw ?? 0)
      + (footTurn - 0.14 + this.right.travelYaw * this.tuning.twist * 0.28) * (1 - this.right.bracket);
    const lean = hasRail ? 0.11 + Math.max(0, 0.1 - hip.z) * 0.35 : -0.10;
    this.pose.lean = MathUtils.lerp(this.pose.lean, lean, follow);
    if (!hasRail) {
      this.updateFreeArms(dz, previousChestYaw, dt);
    } else if (doubleRail) {
      const [leftRail, rightRail] = BAR_GRIPS.double;
      doubleGrip(leftGrip, hip.x - 0.23, leftRail);
      doubleGrip(rightGrip, hip.x + 0.23, rightRail);
    } else {
      const [[min, max]] = BAR_GRIPS.single;
      const rawCenter = Math.sign(hip.x) * Math.max(0, Math.abs(hip.x) - 0.17);
      const handCenter = MathUtils.clamp(rawCenter, min.x + 0.25, max.x - 0.25);
      leftGrip.set(MathUtils.lerp(leftGrip.x, handCenter - 0.23, follow), min.y + BAR_RADIUS * 0.53, min.z - BAR_RADIUS);
      rightGrip.set(MathUtils.lerp(rightGrip.x, handCenter + 0.23, follow), max.y + BAR_RADIUS * 0.53, max.z - BAR_RADIUS);
    }
    this.snap = false;
    return this.pose;
  }

  private updateFreeArms(footDepth: number, previousChestYaw: number, dt: number): void {
    const { hip, chestYaw, armDrift } = this.pose;
    const frequency = this.snap || dt <= 0 ? 0 : 1 / dt;
    const lag = this.armLag.sub(hip).multiplyScalar(frequency).applyAxisAngle(vertical, -chestYaw);
    const follow = this.snap ? 1 : 1 - Math.exp(-12 * dt);
    armDrift.set(
      MathUtils.lerp(armDrift.x, MathUtils.clamp(lag.x * 0.055, -0.075, 0.075), follow),
      MathUtils.lerp(armDrift.y, MathUtils.clamp(lag.y * 0.075, -0.035, 0.035), follow),
      MathUtils.lerp(armDrift.z, MathUtils.clamp(lag.z * 0.075, -0.082, 0.082), follow),
    );
    const swing = footDepth * 0.025 + (this.left.support - this.right.support) * 0.18
      + (this.right.impact - this.left.impact) * 0.07 + (chestYaw - previousChestYaw) * frequency * 0.015;
    this.pose.armSwing = MathUtils.lerp(this.pose.armSwing, MathUtils.clamp(swing, -0.16, 0.16), follow);
  }
}
