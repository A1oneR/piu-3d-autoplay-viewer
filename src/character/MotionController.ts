import { MathUtils, Vector3 } from 'three';
import { BAR_GRIPS, BAR_RADIUS, E5_PAD_TOP, PAD_TOP } from '../scene/layout';
import type { Preview } from '../scene/layout';
import type { Chart } from '../engine/chart';
import type { FootSample } from './FootMotionPlanner';
import { FootMotionPlanner, supportingYaw } from './FootMotionPlanner';

export const defaultTuning = { lift: 0.11, smoothing: 1, twist: 1 };
export type Tuning = typeof defaultTuning;

export interface BodyPose {
  boundary?: import('three').Plane;
  armBoundary?: import('three').Plane;
  coopSide?: -1 | 1;
  hip: Vector3;
  pelvisRoll?: number;
  nextSupport?: { left: Vector3; right: Vector3 };
  leftFoot: Vector3;
  rightFoot: Vector3;
  leftGrip: Vector3;
  rightGrip: Vector3;
  leftFootYaw?: number;
  rightFootYaw?: number;
  leftThighSwing: number;
  rightThighSwing: number;
  kneeSpread: number;
  snap?: boolean;
  leftBracket: number;
  rightBracket: number;
  hasRail: boolean;
  separateRails: boolean;
  resting: number;
  yaw: number;
  chestYaw: number;
  waistRoll: number;
  chestRoll: number;
  lean: number;
  armSwing: number;
  armSway: number;
  armDrift: Vector3;
}

const vertical = new Vector3(0, 1, 0);
const angleDelta = (from: number, to: number): number => Math.atan2(Math.sin(to - from), Math.cos(to - from));

function footSample(point = new Vector3()): FootSample {
  return { point, stance: new Vector3(), travelYaw: 0, thighSwing: 0, support: 1, impact: 0, resting: 0, bracket: 0 };
}

// Samples cover two lead intervals. The longer cross-deck strides use a
// wider time window to avoid following a quick support change too closely.
const singleTransfer = [0.32, 0.60, 0.08] as const;
const doubleTransfer = [0.125, 0.25, 0.25, 0.25, 0.125] as const;

function supportRatio(left: FootSample, right: FootSample): number {
  // A short step can unload a foot almost completely even with little horizontal travel.
  const airborne = MathUtils.clamp((left.point.y - right.point.y) / 0.065, -1, 1);
  return MathUtils.clamp(0.5 + (right.support - left.support) * 0.37 + airborne * 0.23, 0.05, 0.95);
}

function doubleGrip(grip: Vector3, desiredX: number, [min, max]: readonly [Vector3, Vector3]): void {
  const x = MathUtils.clamp(desiredX, min.x + BAR_RADIUS, max.x - BAR_RADIUS);
  grip.set(x, min.y + BAR_RADIUS * 0.53, min.z - BAR_RADIUS);
}

export class MotionController {
  readonly tuning: Tuning = { ...defaultTuning };
  readonly pose: BodyPose = {
    hip: new Vector3(), leftFoot: new Vector3(), rightFoot: new Vector3(),
    leftGrip: new Vector3(), rightGrip: new Vector3(), leftBracket: 0, rightBracket: 0, hasRail: true, yaw: 0, chestYaw: 0, lean: 0, armSwing: 0,
    separateRails: false, resting: 0, waistRoll: 0, chestRoll: 0, armSway: 0, armDrift: new Vector3(), leftThighSwing: 0, rightThighSwing: 0, kneeSpread: 0,
  };
  private readonly left = footSample(this.pose.leftFoot);
  private readonly right = footSample(this.pose.rightFoot);
  private readonly aheadLeft = footSample();
  private readonly aheadRight = footSample();
  private readonly nextSupport = { left: new Vector3(), right: new Vector3() };
  private readonly armLag = new Vector3();
  private planner: FootMotionPlanner;
  private centerScale = 1;
  private snap = true;
  private yawTarget = 0;
  private crossoverSide = 0;

  constructor(private chart: Chart, private preview: Preview = 'piu', private readonly coop = false) {
    this.planner = new FootMotionPlanner(chart, preview, this.centerScale, coop);
  }

  setChart(chart: Chart, preview = this.preview): void {
    this.chart = chart;
    this.preview = preview;
    this.planner = new FootMotionPlanner(chart, preview, this.centerScale, this.coop);
    this.reset();
  }

  setE5CenterScale(scale: number): void {
    if (scale === this.centerScale) return;
    this.centerScale = scale;
    if (this.preview === 'e5') this.planner = new FootMotionPlanner(this.chart, this.preview, scale, this.coop);
  }

  reset(): void {
    this.snap = true;
    this.yawTarget = 0;
    this.crossoverSide = 0;
  }

  // Read the planned stance without advancing pose smoothing or the IK state.
  get clearanceLeft(): number { return this.left.free ?? 0; }
  get clearanceRight(): number { return this.right.free ?? 0; }
  get aheadClearanceLeft(): number { return this.aheadLeft.free ?? 0; }
  get aheadClearanceRight(): number { return this.aheadRight.free ?? 0; }

  stanceAt(time: number, out: Vector3, left: Vector3, right: Vector3): Vector3 {
    this.planner.sample('L', time, 0, this.aheadLeft);
    this.planner.sample('R', time, 0, this.aheadRight);
    left.copy(this.aheadLeft.point);
    right.copy(this.aheadRight.point);
    return out.lerpVectors(left, right, 0.5);
  }

  sample(time: number, dt: number): BodyPose {
    this.pose.snap = this.snap;
    this.planner.sample('L', time, this.tuning.lift, this.left);
    this.planner.sample('R', time, this.tuning.lift, this.right);
    this.pose.leftBracket = this.left.bracket;
    this.pose.rightBracket = this.right.bracket;
    this.pose.leftThighSwing = this.left.thighSwing;
    this.pose.rightThighSwing = this.right.thighSwing;
    const hasRail = this.pose.hasRail = this.preview === 'piu' && !this.chart.routine;
    const doubleRail = this.pose.separateRails = hasRail && this.chart.mode === 'double';
    const { leftFoot: l, rightFoot: r, hip, leftGrip, rightGrip } = this.pose;
    this.armLag.copy(hip);
    const previousChestYaw = this.pose.chestYaw;
    const openDeck = this.preview === 'e5' && !this.chart.routine;
    this.pose.nextSupport = openDeck ? this.nextSupport : undefined;
    const ratio = MathUtils.lerp(0.5, this.right.support / (this.left.support + this.right.support), hasRail ? 0.47 : 0.66);
    const span = Math.hypot(r.x - l.x, r.z - l.z);
    const follow = this.snap ? 1 : 1 - Math.exp(-MathUtils.lerp(31, 7, this.tuning.smoothing) * dt);
    const impact = Math.max(this.left.impact, this.right.impact);
    const weightCenter = MathUtils.lerp(l.x, r.x, ratio);
    // Near a far edge, counterbalance inward so the opposite hand can keep its grip.
    let x = doubleRail ? MathUtils.lerp(weightCenter, MathUtils.clamp(weightCenter, -0.255, 0.255), 0.91) : weightCenter;
    const weightedDepth = MathUtils.lerp(l.z, r.z, ratio);
    let z = hasRail ? MathUtils.clamp(weightedDepth * 0.39 + 0.17, 0.037, 0.30) : weightedDepth * 0.88 - 0.025;
    // Shift onto the planted shoe before toe-off. Blend the near future
    // with the current stance so a quick exchange never chases the airborne leg.
    let reach = span;
    let pressure = ratio, loadAhead = 0;
    if (openDeck) {
      const lead = MathUtils.lerp(0.032, 0.088, this.tuning.smoothing);
      pressure = supportRatio(this.left, this.right);
      x = z = 0;
      // The pelvis cannot follow the full foot excursion during a long
      // transfer. Average the pressure path and reserve reach for both legs.
      const weights = this.chart.mode === 'double' ? doubleTransfer : singleTransfer;
      const samples = weights.length - 1;
      for (let i = 0; i <= samples; i++) {
        const offset = i * lead * 2 / samples;
        if (i) {
          this.planner.sample('L', time + offset, this.tuning.lift, this.aheadLeft);
          this.planner.sample('R', time + offset, this.tuning.lift, this.aheadRight);
        }
        const a = i ? this.aheadLeft.point : l;
        const b = i ? this.aheadRight.point : r;
        if (i === samples / 2) {
          this.nextSupport.left.copy(a);
          this.nextSupport.right.copy(b);
        }
        const width = Math.hypot(b.x - a.x, b.z - a.z);
        const support = i ? supportRatio(this.aheadLeft, this.aheadRight) : pressure;
        const shift = MathUtils.lerp(support, 0.5, 0.86 * MathUtils.smoothstep(width, 0.42, 0.88));
        const weight = weights[i];
        x += MathUtils.lerp(a.x, b.x, shift) * weight;
        z += MathUtils.lerp(a.z, b.z, shift) * weight;
        loadAhead += (1 - 2 * support) * weight;
        reach = Math.max(reach, width);
      }
      z += 0.036;
    }
    const idle = Math.min(this.left.resting, this.right.resting);
    const stride = MathUtils.smoothstep(span, 0.24, 0.65);
    // A normal PIU stance can span 68 cm. Keep the knees loaded for
    // crossovers and wider reaches, even if the next beat is far away.
    const sparse = this.planner.sparseRelaxation(time) * MathUtils.smoothstep(r.x - l.x, -0.15, 0.10);
    // Let the legs extend between steps without fading out the torso's weight shifts.
    const torsoRelaxation = 0.42 * sparse * (1 - MathUtils.smoothstep(span, 0.50, 0.95)) * (1 - 0.45 * impact);
    const resting = Math.max(idle, torsoRelaxation);
    const extension = 0.94 * sparse * (1 - MathUtils.smoothstep(span, 0.68, 0.95)) * (1 - 0.16 * impact);
    const legRest = Math.max(idle, extension);
    this.pose.resting = MathUtils.lerp(this.pose.resting, legRest, follow);
    // Stand taller through ordinary runs, retaining the lower stance for wide reaches.
    const playingHeight = 0.89 + 0.025 * (1 - MathUtils.smoothstep(span, 0.5, 0.9))
      - MathUtils.clamp((span - 0.34) * 0.19, 0, 0.31) - impact * 0.025;
    // The rig converts this nominal standing height to each model's own leg geometry.
    const wide = Math.max(0, reach - 0.30);
    const height = openDeck ? 0.971 - 0.016 * impact - Math.min(0.24, wide * wide * 0.25) : playingHeight;
    const y = (this.preview === 'piu' ? PAD_TOP : E5_PAD_TOP) + MathUtils.lerp(height, 0.99, legRest);
    const transfer = openDeck && !this.snap ? 1 - Math.exp(-MathUtils.lerp(24, 11, this.tuning.smoothing) * dt) : follow;
    hip.set(MathUtils.lerp(hip.x, x, transfer), MathUtils.lerp(hip.y, y, follow), MathUtils.lerp(hip.z, z, transfer));

    this.updateHeading(time, dt);
    // Balance over the loaded foot in torso space. Let the rib cage follow
    // more slowly, so rapid steps don't rock the entire upper body as a unit.
    const pose = this.pose;
    const lateral = (x - hip.x) * Math.cos(pose.chestYaw) - (z - hip.z) * Math.sin(pose.chestYaw);
    const load = this.left.support - this.right.support + 0.35 * (this.left.impact - this.right.impact);
    // Express support in chest space. A crossed left foot can be on the right.
    const dx = MathUtils.lerp(l.x, r.x, pressure) - hip.x;
    const dzSupport = MathUtils.lerp(l.z, r.z, pressure) - hip.z;
    const across = dx * Math.cos(pose.chestYaw) - dzSupport * Math.sin(pose.chestYaw);
    const forward = -dx * Math.sin(pose.chestYaw) - dzSupport * Math.cos(pose.chestYaw);
    const weight = (1 - resting) * MathUtils.lerp(1 - 2 * pressure, loadAhead, 0.4);
    // A slight drop on the unloaded side counterbalances the rib cage.
    pose.pelvisRoll = openDeck ? MathUtils.lerp(pose.pelvisRoll ?? 0, -weight * 0.065, transfer) : 0;
    const bend = (openDeck ? MathUtils.clamp(-across * 1.05 - lateral * 0.45 + weight * 0.095, -0.20, 0.20)
      : MathUtils.clamp(load * 0.21 - lateral * 0.84, -0.245, 0.245))
      * (1 - resting) * (hasRail ? 0.32 : 1);
    pose.waistRoll = MathUtils.lerp(pose.waistRoll, bend, this.snap ? 1 : 1 - Math.exp(-14 * dt));
    pose.chestRoll = MathUtils.lerp(pose.chestRoll, pose.waistRoll * 0.82, this.snap ? 1 : 1 - Math.exp(-15 * dt));
    const dz = r.z - l.z;
    if (!hasRail) {
      this.pose.leftFootYaw = this.freeFootYaw(this.left, 1, dt, this.pose.leftFootYaw);
      this.pose.rightFootYaw = this.freeFootYaw(this.right, -1, dt, this.pose.rightFootYaw);
    } else {
      this.pose.leftFootYaw = this.left.yaw;
      this.pose.rightFootYaw = this.right.yaw;
    }
    // Fold slightly at the waist when absorbing a landing or reaching across the stage.
    const lean = hasRail ? 0.11 + Math.max(0, 0.1 - hip.z) * 0.35
      : openDeck ? MathUtils.lerp(MathUtils.clamp(-0.084 - 0.048 * impact - forward * 0.85, -0.26, 0.06), -0.035, resting)
      : MathUtils.lerp(-0.145 - stride * 0.065 - impact * 0.08, -0.045, resting);
    this.pose.lean = MathUtils.lerp(this.pose.lean, lean, hasRail || this.snap ? follow : 1 - Math.exp(-10 * dt));
    if (!hasRail) {
      this.updateFreeArms(dz, previousChestYaw, dt, resting);
    } else if (doubleRail) {
      const [leftRail, rightRail] = BAR_GRIPS.double;
      doubleGrip(leftGrip, hip.x - 0.23, leftRail);
      doubleGrip(rightGrip, hip.x + 0.23, rightRail);
    } else {
      const [[min, max]] = BAR_GRIPS.single;
      const rawCenter = Math.sign(hip.x) * Math.max(0, Math.abs(hip.x) - 0.17);
      const handCenter = MathUtils.clamp(rawCenter, min.x + 0.22, max.x - 0.22);
      leftGrip.set(MathUtils.lerp(leftGrip.x, handCenter - 0.20, follow), min.y + BAR_RADIUS * 0.53, min.z - BAR_RADIUS);
      rightGrip.set(MathUtils.lerp(rightGrip.x, handCenter + 0.20, follow), max.y + BAR_RADIUS * 0.53, max.z - BAR_RADIUS);
    }
    this.snap = false;
    return this.pose;
  }

  private updateHeading(time: number, dt: number): void {
    const width = this.right.stance.x - this.left.stance.x;
    const depth = this.right.stance.z - this.left.stance.z;
    this.planner.sample('L', time + 0.12, this.tuning.lift, this.aheadLeft);
    this.planner.sample('R', time + 0.12, this.tuning.lift, this.aheadRight);
    const nextWidth = this.aheadRight.stance.x - this.aheadLeft.stance.x;
    const nextDepth = this.aheadRight.stance.z - this.aheadLeft.stance.z;
    const footWidth = this.right.point.x - this.left.point.x;
    const footDepth = this.right.point.z - this.left.point.z;

    const stable = Math.hypot(width, depth) > 0.11;
    const nextStable = Math.hypot(nextWidth, nextDepth) > 0.13;
    let heading = stable ? supportingYaw(width, depth) : this.yawTarget;
    const upcoming = nextStable ? supportingYaw(nextWidth, nextDepth) : heading;
    // A reversed pair can be almost level in depth and still needs a side turn to clear the knees.
    const reversal = Math.max(-width, -footWidth);
    const crossed = MathUtils.smoothstep(Math.max(reversal, -nextWidth * 0.82), 0.035, 0.30);
    this.pose.kneeSpread = MathUtils.smoothstep(reversal, 0.02, 0.20);
    if (crossed < 0.08) this.crossoverSide = 0;
    if (crossed > 0.12 && !this.crossoverSide) {
      const entering = nextWidth < Math.min(-0.05, width - 0.05);
      const upcomingStagger = (nextDepth + this.aheadRight.point.z - this.aheadLeft.point.z) * 0.5;
      // While entering a cross, the swing may not have cleared the support foot yet.
      const stagger = entering && Math.abs(upcomingStagger) > 0.10 ? upcomingStagger
        : footDepth * 0.6 + depth * 0.25 + nextDepth * 0.15;
      const travel = this.left.thighSwing + this.right.thighSwing;
      this.crossoverSide = Math.abs(stagger) > 0.045 ? -Math.sign(stagger)
        : Math.sign(this.yawTarget || heading || travel) || 1;
    }
    // Release the turn before the moving foot passes behind its support on the way out.
    const unwinding = MathUtils.smoothstep(nextWidth, -0.18, 0.10)
      * MathUtils.smoothstep(nextDepth * this.crossoverSide, 0.04, 0.26);
    heading = MathUtils.lerp(heading, upcoming, !stable && this.snap ? 1 : MathUtils.lerp(0.28, 0.70, unwinding));
    this.yawTarget = heading;
    const sideTurn = this.crossoverSide * (1.06 + 0.24 * Math.abs(Math.sin(heading)));
    const accent = (this.left.travelYaw + this.right.travelYaw) * 0.16;
    const turnWeight = crossed * (1 - unwinding);
    const target = MathUtils.clamp(MathUtils.lerp(heading * 0.82 + accent, sideTurn, turnWeight) * this.tuning.twist, -1.32, 1.32);
    const pose = this.pose;
    const follow = this.snap ? 1 : 1 - Math.exp(-MathUtils.lerp(24, 16, this.tuning.smoothing) * dt);
    const turn = angleDelta(pose.yaw, target);
    const limit = 9.5 * dt;
    pose.yaw = this.snap ? target : pose.yaw + MathUtils.clamp(turn * follow, -limit, limit);

    const lead = MathUtils.clamp(turn * 0.20, -0.14, 0.14);
    const chest = pose.hasRail ? pose.yaw * 0.42
      : MathUtils.clamp(pose.yaw * MathUtils.lerp(0.82, 0.92, crossed) + lead, -1.20, 1.20);
    pose.chestYaw = this.snap ? chest : pose.chestYaw + angleDelta(pose.chestYaw, chest) * follow;
  }

  private freeFootYaw(foot: FootSample, toeOut: number, dt: number, previous?: number): number {
    const natural = this.pose.yaw + toeOut * 0.14 + foot.travelYaw * this.tuning.twist * 0.28;
    let target = natural;
    if (foot.fixedYaw !== undefined && foot.yawWeight === 1) {
      target = foot.fixedYaw;
    } else if (foot.yaw !== undefined && foot.bracket > 0) {
      const forward = angleDelta(natural, foot.yaw) * foot.bracket;
      if (this.chart.mode === 'double') {
        // Use the planned toe direction even when entering from a different pose or seeking.
        target += forward;
      } else {
        // The bracket defines an axis. Either end can be the toe.
        const axis = angleDelta(this.pose.yaw, foot.yaw);
        const alternate = angleDelta(this.pose.yaw, foot.yaw + Math.PI);
        const cost = (angle: number) => Math.abs(angle - toeOut * 0.14)
          + (this.snap || previous === undefined ? 0 : Math.abs(angleDelta(previous, this.pose.yaw + angle)) * 0.18);
        const best = cost(axis) <= cost(alternate) ? axis : alternate;
        target = MathUtils.lerp(natural, this.pose.yaw + MathUtils.clamp(best * toeOut, -0.94, 1.32) * toeOut, foot.bracket);
      }
      if (foot.fixedYaw !== undefined && foot.yawWeight) {
        target += angleDelta(target, foot.fixedYaw) * foot.yawWeight;
      }
    }
    if (this.snap || previous === undefined) return target;
    const limit = 14 * dt;
    return previous + MathUtils.clamp(angleDelta(previous, target), -limit, limit);
  }

  private updateFreeArms(footDepth: number, previousChestYaw: number, dt: number, resting: number): void {
    const { hip, chestYaw, armDrift } = this.pose;
    const frequency = this.snap || dt <= 0 ? 0 : 1 / dt;
    const lag = this.armLag.sub(hip).multiplyScalar(frequency).applyAxisAngle(vertical, -chestYaw);
    const follow = this.snap ? 1 : 1 - Math.exp(-12 * dt);
    armDrift.set(
      MathUtils.lerp(armDrift.x, MathUtils.clamp(lag.x * 0.055, -0.075, 0.075), follow),
      MathUtils.lerp(armDrift.y, MathUtils.clamp(lag.y * 0.075, -0.035, 0.035), follow),
      MathUtils.lerp(armDrift.z, MathUtils.clamp(lag.z * 0.075, -0.082, 0.082), follow),
    );
    // Let the shoulders lead a turn. The hands follow more slowly and settle
    // as the torso stops, including during a long hold or after a seek.
    const turnRate = angleDelta(previousChestYaw, chestYaw) * frequency;
    const sway = MathUtils.clamp(lag.x * 0.075 + turnRate * 0.012, -0.10, 0.10);
    this.pose.armSway = MathUtils.lerp(this.pose.armSway, sway, this.snap ? 1 : 1 - Math.exp(-7 * dt));
    const swing = -footDepth * 0.12 * (1 - resting) + (this.left.support - this.right.support) * 0.21
      + (this.right.impact - this.left.impact) * 0.07 + turnRate * 0.012;
    this.pose.armSwing = MathUtils.lerp(this.pose.armSwing, MathUtils.clamp(swing, -0.17, 0.17), follow);
  }
}
