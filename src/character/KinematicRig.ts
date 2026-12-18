import { MathUtils, Object3D, Quaternion, Vector3 } from 'three';
import type { BodyPose } from './MotionController';
import type { Plane } from 'three';
import { defaultRelaxedArms } from './avatars';
import type { ModelTuning, RelaxedArmTuning } from './avatars';
import { solveTwoBoneIK } from './TwoBoneIK';
import type { ChainSolution } from './TwoBoneIK';

export type Limb = readonly [Object3D, Object3D, Object3D];
export interface RigBones {
  hips: Object3D;
  spine: Object3D;
  chest?: Object3D;
  head: Object3D;
  leftLeg: Limb;
  rightLeg: Limb;
  leftArm: Limb;
  rightArm: Limb;
}

export interface Character {
  readonly tuning: ModelTuning;
  readonly object: Object3D;
  update(pose: BodyPose, delta: number): void;
  dispose?(): void;
}

export interface Sole {
  height: number;
  centerX: number;
  centerZ: number;
}

export interface HandGripConfig {
  narrowShoulders?: boolean;
  palmOffset: Vector3;
  leftRailRest: Quaternion;
  rightRailRest: Quaternion;
}

const Y = new Vector3(0, 1, 0);
const X = new Vector3(1, 0, 0);
const Z = new Vector3(0, 0, 1);
const worldTurn = new Quaternion();
const worldRotation = new Quaternion();
const worldTilt = new Quaternion();
const parentRotation = new Quaternion();
const position = new Vector3();
const direction = new Vector3();
const bendNormal = new Vector3();
const localNormal = new Vector3();
const twistSin = new Vector3();
const parentPosition = new Vector3();
const segmentA = new Vector3();
const segmentB = new Vector3();
const segmentDelta = new Vector3();
const avoidanceAngles = [0, -0.3, 0.3, -0.6, 0.6, -0.9, 0.9] as const;
const legClearance = 0.15;
const jointCenter = new Vector3(), radial = new Vector3(), outward = new Vector3();

function segmentDistance(a: Vector3, b: Vector3, c: Vector3, d: Vector3): number {
  segmentA.subVectors(b, a);
  segmentB.subVectors(d, c);
  segmentDelta.subVectors(a, c);
  const aa = segmentA.lengthSq();
  const bb = segmentA.dot(segmentB);
  const cc = segmentB.lengthSq();
  const ad = segmentA.dot(segmentDelta);
  const bd = segmentB.dot(segmentDelta);
  const determinant = aa * cc - bb * bb;
  const s = determinant > 1e-10 ? MathUtils.clamp((bb * bd - cc * ad) / determinant, 0, 1) : 0;
  const t = MathUtils.clamp((bb * s + bd) / cc, 0, 1);
  return segmentDelta.addScaledVector(segmentA, MathUtils.clamp((bb * t - ad) / aa, 0, 1)).addScaledVector(segmentB, -t).length();
}

function legDistance(leftRoot: Vector3, rightRoot: Vector3, left: ChainSolution, right: ChainSolution): number {
  const { joint: l, end: leftAnkle } = left;
  const { joint: r, end: rightAnkle } = right;
  return Math.min(
    segmentDistance(leftRoot, l, rightRoot, r),
    segmentDistance(l, leftAnkle, rightRoot, r),
    segmentDistance(leftRoot, l, r, rightAnkle),
    segmentDistance(l, leftAnkle, r, rightAnkle),
  );
}

function kneeOptions() {
  return avoidanceAngles.map(angle => ({
    angle, offset: 0, joint: new Vector3(), end: new Vector3(),
    ahead: { joint: new Vector3(), end: new Vector3() },
  }));
}

class LegForecast {
  readonly root = new Vector3();
  readonly result: ChainSolution = { joint: new Vector3(), end: new Vector3() };
  readonly kneeTravel = new Vector3();
  private readonly lastRoot = new Vector3();
  private readonly lastKnee = new Vector3();
  private readonly lastAnkle = new Vector3();
  private initialized = false;

  update(chain: Chain, factor: number): void {
    const { root, result: { joint, end } } = chain;
    const scale = this.initialized ? factor : 0;
    this.root.subVectors(root, this.lastRoot).multiplyScalar(scale).clampLength(0, 0.12).add(root);
    this.kneeTravel.subVectors(joint, this.lastKnee).multiplyScalar(scale).clampLength(0, 0.12);
    this.result.joint.copy(joint).add(this.kneeTravel);
    this.result.end.subVectors(end, this.lastAnkle).multiplyScalar(scale).clampLength(0, 0.12).add(end);
    this.lastRoot.copy(root);
    this.lastKnee.copy(joint);
    this.lastAnkle.copy(end);
    this.initialized = true;
  }
}

function worldQuaternion(node: Object3D, orientation: Quaternion): void {
  if (node.parent) {
    node.parent.getWorldQuaternion(parentRotation).invert();
    node.quaternion.multiplyQuaternions(parentRotation, orientation);
  } else node.quaternion.copy(orientation);
  node.updateWorldMatrix(false, true);
}

function rotateRest(node: Object3D, rest: Quaternion, yaw: number, pitch = 0, roll = 0, sideBend = 0): void {
  worldTurn.setFromAxisAngle(Y, yaw);
  worldRotation.setFromAxisAngle(X, pitch);
  if (sideBend) worldRotation.multiply(worldTilt.setFromAxisAngle(Z, sideBend));
  worldRotation.premultiply(worldTurn).multiply(rest);
  if (roll) worldRotation.premultiply(worldTilt.setFromAxisAngle(Z, roll));
  worldQuaternion(node, worldRotation);
}

function pointBone(node: Object3D, restDirection: Vector3, restSide: Vector3, target: Vector3, side: Vector3): void {
  direction.subVectors(target, node.position).normalize();
  worldTurn.setFromUnitVectors(restDirection, direction);
  localNormal.copy(restSide).addScaledVector(restDirection, -restSide.dot(restDirection)).normalize().applyQuaternion(worldTurn);
  const angle = Math.atan2(direction.dot(twistSin.crossVectors(localNormal, side)), localNormal.dot(side));
  worldRotation.setFromAxisAngle(direction, angle).multiply(worldTurn);
  node.quaternion.copy(worldRotation);
  node.updateWorldMatrix(false, true);
}

class Chain {
  readonly result = { joint: new Vector3(), end: new Vector3() };
  readonly root = new Vector3();
  readonly target = new Vector3();
  readonly pole = new Vector3();
  private readonly upperAxis: Vector3;
  private readonly lowerAxis: Vector3;
  private readonly endRest: Quaternion;
  private readonly lowerRestDirection: Vector3;
  readonly upperLength: number;
  readonly lowerLength: number;

  constructor(readonly bones: Limb, private readonly leg: boolean, private readonly restSide: Vector3) {
    const [upper, lower, end] = bones;
    this.upperAxis = upper.worldToLocal(lower.getWorldPosition(new Vector3())).normalize();
    this.lowerAxis = lower.worldToLocal(end.getWorldPosition(new Vector3())).normalize();
    this.endRest = end.getWorldQuaternion(new Quaternion());
    this.lowerRestDirection = end.getWorldPosition(new Vector3()).sub(lower.getWorldPosition(new Vector3())).normalize();
    this.upperLength = upper.getWorldPosition(new Vector3()).distanceTo(lower.getWorldPosition(new Vector3()));
    this.lowerLength = lower.getWorldPosition(new Vector3()).distanceTo(end.getWorldPosition(new Vector3()));
    if (Math.min(this.upperLength, this.lowerLength) < 0.01) throw new Error('模型存在长度无效的手臂或腿骨。');
  }

  // Rotate the joint along its IK circle instead of pushing the ankle or
  // wrist off target. A Routine's separating plane rotates during a pass.
  clearSeam(boundary: Plane, routine = false): void {
    const { joint, end } = this.result;
    const margin = routine ? 0.21 : this.leg ? 0.105 : 0.095;
    if (boundary.distanceToPoint(joint) >= margin) return;
    direction.subVectors(end, this.root).normalize();
    radial.subVectors(joint, this.root);
    jointCenter.copy(this.root).addScaledVector(direction, radial.dot(direction));
    radial.subVectors(joint, jointCenter);
    const radius = radial.length();
    outward.copy(boundary.normal).addScaledVector(direction, -boundary.normal.dot(direction));
    const projection = outward.length();
    if (projection < 1e-6 || radius < 1e-6) return;
    outward.divideScalar(projection);
    const along = MathUtils.clamp((margin - boundary.distanceToPoint(jointCenter)) / projection, -radius, radius);
    if (routine) {
      // Work in the IK circle. Fade the angular correction through the
      // antipodal case instead of snapping between its two tangent solutions.
      const angle = Math.acos(MathUtils.clamp(radial.dot(outward) / radius, -1, 1));
      const limit = Math.acos(MathUtils.clamp(along / radius, -1, 1));
      const turn = Math.min(angle - limit, 0.52, (Math.PI - angle) * 0.85);
      outward.addScaledVector(radial, -outward.dot(radial) / (radius * radius));
      if (outward.lengthSq() < 1e-10) return;
      joint.copy(jointCenter).addScaledVector(radial, Math.cos(turn))
        .addScaledVector(outward.normalize(), radius * Math.sin(turn));
      return;
    }
    radial.addScaledVector(outward, -radial.dot(outward));
    if (radial.lengthSq() < 1e-10) radial.crossVectors(direction, outward);
    joint.copy(jointCenter).addScaledVector(outward, along)
      .addScaledVector(radial.normalize(), Math.sqrt(Math.max(0, radius * radius - along * along)));
  }

  solve(yaw: number, endOrientation?: Quaternion | 'forearm', outwardRoll = 0, boundary?: Plane): void {
    this.bones[0].getWorldPosition(this.root);
    solveTwoBoneIK(this.root, this.target, this.upperLength, this.lowerLength, this.pole, this.result);
    if (boundary) this.clearSeam(boundary);
    this.apply(yaw, endOrientation, outwardRoll);
  }

  apply(yaw: number, endOrientation?: Quaternion | 'forearm', outwardRoll = 0): void {
    const [upper, lower, end] = this.bones;
    bendNormal.crossVectors(direction.subVectors(this.result.joint, this.root), position.subVectors(this.result.end, this.root))
      .normalize();
    if (!this.leg) bendNormal.negate();
    parentPosition.copy(bendNormal);
    upper.parent?.getWorldQuaternion(parentRotation).invert();
    parentPosition.applyQuaternion(parentRotation);
    pointBone(upper, this.upperAxis, this.restSide, upper.parent!.worldToLocal(position.copy(this.result.joint)), parentPosition);
    parentPosition.copy(bendNormal);
    lower.parent!.getWorldQuaternion(parentRotation).invert();
    parentPosition.applyQuaternion(parentRotation);
    pointBone(lower, this.lowerAxis, this.restSide, lower.parent!.worldToLocal(position.copy(this.result.end)), parentPosition);
    if (endOrientation === 'forearm') {
      // Solve the palm in chest space so it turns with the arm, even when
      // the forearm hangs almost vertically.
      direction.subVectors(this.result.end, this.result.joint).normalize().applyAxisAngle(Y, -yaw);
      worldTurn.setFromUnitVectors(this.lowerRestDirection, direction);
      worldRotation.multiplyQuaternions(worldTurn, this.endRest);
      if (outwardRoll) worldRotation.premultiply(worldTurn.setFromAxisAngle(Z, outwardRoll));
      worldRotation.premultiply(worldTurn.setFromAxisAngle(Y, yaw));
      worldQuaternion(end, worldRotation);
    } else if (endOrientation) worldQuaternion(end, endOrientation);
    else rotateRest(end, this.endRest, yaw, this.leg ? 0 : -0.13);
  }
}

export class KinematicRig {
  private readonly hipsRest: Quaternion;
  private readonly spineRest: Quaternion;
  private readonly chestRest?: Quaternion;
  private readonly chestAxis = new Vector3();
  private readonly chestUp = new Vector3();
  private readonly headRest: Quaternion;
  private readonly ll: Chain;
  private readonly rl: Chain;
  private readonly la: Chain;
  private readonly ra: Chain;
  private readonly hipPosition = new Vector3();
  private readonly soleOffset = new Vector3();
  private readonly kneeOffset = new Vector3();
  private readonly armOffset = new Vector3();
  private readonly leftKnees = kneeOptions();
  private readonly rightKnees = kneeOptions();
  private readonly leftForecast = new LegForecast();
  private readonly rightForecast = new LegForecast();
  private readonly candidatePole = new Vector3();
  private leftAvoidance = 0;
  private rightAvoidance = 0;
  private readonly standingOffset: number;
  private readonly legCalibration: number;
  private compression = 0;

  constructor(
    private readonly bones: RigBones,
    private readonly sole: readonly [Sole, Sole],
    private readonly handGrip?: HandGripConfig,
    private readonly relaxedArms: Readonly<RelaxedArmTuning> = defaultRelaxedArms,
  ) {
    this.hipsRest = bones.hips.getWorldQuaternion(new Quaternion());
    this.spineRest = bones.spine.getWorldQuaternion(new Quaternion());
    if (bones.chest) {
      this.chestRest = bones.chest.quaternion.clone();
      const inverseChest = bones.chest.getWorldQuaternion(new Quaternion()).invert();
      this.chestAxis.copy(Z).applyQuaternion(inverseChest);
      this.chestUp.copy(Y).applyQuaternion(inverseChest);
    }
    this.headRest = bones.head.getWorldQuaternion(new Quaternion());

    // In the normalized rest pose the leg plane normal is dancer-left in world coordinates.
    const localSide = (node: Object3D, axis: Vector3) =>
      axis.clone().applyQuaternion(node.getWorldQuaternion(new Quaternion()).invert());
    this.ll = new Chain(bones.leftLeg, true, localSide(bones.leftLeg[0], new Vector3(-1, 0, 0)));
    this.rl = new Chain(bones.rightLeg, true, localSide(bones.rightLeg[0], new Vector3(-1, 0, 0)));
    // A VRM's hips origin can sit well above the thigh joints even after leg scaling.
    const hipsY = bones.hips.getWorldPosition(new Vector3()).y;
    const standingHeight = (leg: Chain, foot: Sole) =>
      hipsY - leg.bones[0].getWorldPosition(new Vector3()).y + leg.upperLength + leg.lowerLength + foot.height;
    this.legCalibration = Math.min(standingHeight(this.ll, sole[0]), standingHeight(this.rl, sole[1])) - 0.99;
    this.standingOffset = Math.max(0, this.legCalibration);
    this.la = new Chain(bones.leftArm, false, localSide(bones.leftArm[0], new Vector3(0, 0, -1)));
    this.ra = new Chain(bones.rightArm, false, localSide(bones.rightArm[0], new Vector3(0, 0, 1)));
  }

  update(pose: BodyPose, delta = 1 / 60): void {
    const turn = pose.hasRail ? pose.yaw * 0.53 : 0;
    const leftYaw = (pose.leftFootYaw ?? 0) + turn * (1 - pose.leftBracket);
    const rightYaw = (pose.rightFootYaw ?? 0) + turn * (1 - pose.rightBracket);
    this.placeFoot(this.ll, pose.leftFoot, this.sole[0], leftYaw);
    this.placeFoot(this.rl, pose.rightFoot, this.sole[1], rightYaw);
    const lastHeight = this.hipPosition.y;
    this.hipPosition.copy(pose.hip);
    // A high hips origin also needs compensation during play. Keep some
    // reserve for landings and let the reach limits below handle wide steps.
    const activeOffset = Math.min(0.065, this.standingOffset * 0.75);
    const openDeck = !!pose.nextSupport;
    this.hipPosition.y += openDeck ? this.legCalibration : MathUtils.lerp(activeOffset, this.standingOffset, pose.resting);
    if (pose.armBoundary) {
      // Keep the supporting leg tall when a co-op stride brings the other foot
      // under the pelvis. The reach ceiling below still protects planted feet.
      this.hipPosition.y += (0.055 + this.standingOffset - activeOffset) * (1 - pose.resting);
    }
    const { hips, spine, head } = this.bones;
    hips.parent!.worldToLocal(hips.position.copy(this.hipPosition));
    rotateRest(hips, this.hipsRest, pose.yaw, 0, 0, pose.pelvisRoll);

    // When spreading wide, lower the pelvis just enough to keep the ankles inside both leg arcs.
    const kneeClearance = MathUtils.lerp(0.008, 0.0015, pose.resting);
    const leftLimit = this.hipCeiling(this.ll, kneeClearance);
    const rightLimit = this.hipCeiling(this.rl, kneeClearance);
    let ceiling = Math.min(leftLimit, rightLimit, this.hipPosition.y);
    if (pose.armBoundary) {
      // Ease into the reach limit instead of abruptly switching support
      // legs at full extension. The soft minimum never exceeds either leg.
      const range = 0.085;
      const soften = (a: number, b: number) =>
        Math.min(a, b) - Math.max(0, range - Math.abs(a - b)) ** 2 / (4 * range);
      ceiling = soften(soften(leftLimit, rightLimit), this.hipPosition.y);
    }
    if (pose.nextSupport) {
      // Prepare for an extended landing before the foot touches the floor.
      // Keep the actual current reach limit hard, but ease out of compression.
      const forecast = Math.min(
        this.landingLimit(this.ll, pose.leftFoot, pose.nextSupport.left),
        this.landingLimit(this.rl, pose.rightFoot, pose.nextSupport.right));
      const drop = MathUtils.clamp(this.hipPosition.y - forecast - 0.012, 0, 0.055) * 0.64;
      this.compression = MathUtils.lerp(this.compression, drop, pose.snap ? 1 : 1 - Math.exp(-24 * delta));
      ceiling = Math.min(ceiling, this.hipPosition.y - this.compression);
      if (!pose.snap && lastHeight > 0 && ceiling > lastHeight) {
        ceiling = Math.min(ceiling, lastHeight + 0.62 * delta);
      }
    }
    if (ceiling < this.hipPosition.y) {
      this.hipPosition.y = Math.max(0.34, ceiling);
      hips.parent!.worldToLocal(hips.position.copy(this.hipPosition));
      hips.updateWorldMatrix(false, true);
    }
    if (pose.hasRail) {
      this.la.target.copy(pose.leftGrip);
      this.ra.target.copy(pose.rightGrip);
      if (this.handGrip) {
        this.la.target.add(this.handGrip.palmOffset);
        this.ra.target.add(this.handGrip.palmOffset);
      }
    }
    let lean = pose.lean;
    let roll = 0;
    const { chest } = this.bones;
    // The waist follows the pelvis first. Finish the turn at the rib cage,
    // leaving the rail reach solver in control of the supported posture.
    const twist = chest && !pose.hasRail ? (pose.chestYaw - pose.yaw) * 0.55 : 0;
    if (chest && this.chestRest) {
      chest.quaternion.copy(this.chestRest)
        .multiply(worldTurn.setFromAxisAngle(this.chestUp, twist))
        .multiply(worldTilt.setFromAxisAngle(this.chestAxis, pose.chestRoll - pose.waistRoll));
    }
    const bend = chest ? pose.waistRoll : (pose.waistRoll + pose.chestRoll) * 0.5;
    rotateRest(spine, this.spineRest, pose.chestYaw - twist, lean, 0, bend);
    const gripIterations = pose.separateRails ? 8 : 4;
    for (let iteration = 0; pose.hasRail && iteration < gripIterations; iteration++) {
      const leftGap = Math.max(0, this.gripGap(this.la));
      const rightGap = Math.max(0, this.gripGap(this.ra));
      const gap = Math.max(leftGap, rightGap);
      if (gap <= 0.0002) break;
      const nextLean = Math.min(0.65, lean + gap * 4.8);
      const nextRoll = pose.separateRails ? MathUtils.clamp(roll + (leftGap - rightGap) * 3.8, -0.50, 0.50) : roll;
      if (nextLean === lean && nextRoll === roll) break;
      lean = nextLean;
      roll = nextRoll;
      rotateRest(spine, this.spineRest, pose.chestYaw, lean, roll, bend);
    }
    // A high resting pelvis can put the rail just out of reach on shorter arms.
    if (pose.hasRail) {
      const drop = Math.min(0.06, Math.max(0, this.gripDrop(this.la), this.gripDrop(this.ra)));
      if (drop > 0.0002) {
        this.hipPosition.y -= drop;
        hips.parent!.worldToLocal(hips.position.copy(this.hipPosition));
        hips.updateWorldMatrix(false, true);
      }
    }
    rotateRest(head, this.headRest, pose.chestYaw * (pose.hasRail ? 0.67 : 0.82), -0.055, roll * 0.35, pose.chestRoll * 0.3);
    const kneeYaw = pose.yaw;
    const kneeTracking = pose.hasRail ? 0 : 0.55;
    const leftDelta = Math.atan2(Math.sin(leftYaw - kneeYaw), Math.cos(leftYaw - kneeYaw));
    const rightDelta = Math.atan2(Math.sin(rightYaw - kneeYaw), Math.cos(rightYaw - kneeYaw));
    const leftKneeYaw = kneeYaw + leftDelta * kneeTracking * (1 - pose.leftBracket);
    const rightKneeYaw = kneeYaw + rightDelta * kneeTracking * (1 - pose.rightBracket);
    this.ll.pole.set(0, 0, -1).applyAxisAngle(Y, leftKneeYaw);
    this.rl.pole.set(0, 0, -1).applyAxisAngle(Y, rightKneeYaw);
    // Lead the moving thigh toward its key, leaving the support leg planted.
    this.ll.pole.x += pose.leftThighSwing * (1 - pose.leftBracket) * 0.85;
    this.rl.pole.x += pose.rightThighSwing * (1 - pose.rightBracket) * 0.85;
    // Separate the bending planes in pelvis space while keeping both ankle targets fixed.
    this.kneeOffset.set(pose.kneeSpread * 0.58, 0, 0).applyAxisAngle(Y, kneeYaw);
    this.ll.pole.sub(this.kneeOffset);
    this.rl.pole.add(this.kneeOffset);
    this.solveLegs(leftYaw, rightYaw, kneeYaw, delta, Boolean(pose.snap), pose.boundary, !!pose.armBoundary);
    if (pose.hasRail) {
      this.la.pole.set(-0.75, -0.72, 0.12);
      this.ra.pole.set(0.75, -0.72, 0.12);
      // Tuck the elbow nearest the neighbouring player behind the torso.
      if (pose.coopSide === 1) this.la.pole.set(-0.12, 0.24, 1);
      if (pose.coopSide === -1) this.ra.pole.set(0.12, 0.24, 1);
      this.la.solve(0, this.handGrip?.leftRailRest, 0, pose.boundary);
      this.ra.solve(0, this.handGrip?.rightRailRest, 0, pose.boundary);
    } else {
      this.hangArm(this.la, -1, pose);
      this.hangArm(this.ra, 1, pose);
    }
  }

  private solveLegs(leftYaw: number, rightYaw: number, kneeYaw: number, delta: number, snap: boolean, boundary?: Plane, routine = false): void {
    const left = this.ll;
    const right = this.rl;
    if (snap) this.leftAvoidance = this.rightAvoidance = 0;
    left.bones[0].getWorldPosition(left.root);
    right.bones[0].getWorldPosition(right.root);
    solveTwoBoneIK(left.root, left.target, left.upperLength, left.lowerLength, left.pole, left.result);
    solveTwoBoneIK(right.root, right.target, right.upperLength, right.lowerLength, right.pole, right.result);
    const distance = legDistance(left.root, right.root, left.result, right.result);
    const aheadLeft = this.leftForecast;
    const aheadRight = this.rightForecast;
    // Start clearing an approaching contact while there is still room to turn both knees.
    const factor = snap || delta <= 0 ? 0 : 0.045 / Math.max(delta, 1 / 240);
    aheadLeft.update(left, factor);
    aheadRight.update(right, factor);
    const approach = legDistance(aheadLeft.root, aheadRight.root, aheadLeft.result, aheadRight.result);
    const rate = snap ? Infinity : 18 * delta;
    let leftOffset = 0;
    let rightOffset = 0;
    if (Math.min(distance, approach) < legClearance) {
      this.sampleKnees(left, kneeYaw, this.leftKnees, aheadLeft);
      this.sampleKnees(right, kneeYaw, this.rightKnees, aheadRight);
      let totalWeight = 0;
      for (const l of this.leftKnees) for (const r of this.rightKnees) {
        const al = l.offset;
        const ar = r.offset;
        const gap = legDistance(left.root, right.root, l, r);
        const futureGap = legDistance(aheadLeft.root, aheadRight.root, l.ahead, r.ahead);
        const conflict = Math.max(0, legClearance - gap) ** 2 + 0.60 * Math.max(0, legClearance - futureGap) ** 2;
        const change = (al - this.leftAvoidance) ** 2 + (ar - this.rightAvoidance) ** 2;
        const cost = conflict + 0.0018 * (al * al + ar * ar) + 0.004 * change;
        const weight = Math.exp(-cost / 0.00042);
        totalWeight += weight;
        leftOffset += weight * al;
        rightOffset += weight * ar;
      }
      const strength = 1 - MathUtils.smoothstep(Math.min(distance, approach), 0.11, legClearance);
      leftOffset *= strength / totalWeight;
      rightOffset *= strength / totalWeight;
    }
    this.leftAvoidance += MathUtils.clamp(leftOffset - this.leftAvoidance, -rate, rate);
    this.rightAvoidance += MathUtils.clamp(rightOffset - this.rightAvoidance, -rate, rate);
    if (this.leftAvoidance || this.rightAvoidance) {
      left.pole.applyAxisAngle(Y, this.limitKneeAngle(left, kneeYaw, this.leftAvoidance));
      right.pole.applyAxisAngle(Y, this.limitKneeAngle(right, kneeYaw, this.rightAvoidance));
      solveTwoBoneIK(left.root, left.target, left.upperLength, left.lowerLength, left.pole, left.result);
      solveTwoBoneIK(right.root, right.target, right.upperLength, right.lowerLength, right.pole, right.result);
    }
    if (boundary) {
      left.clearSeam(boundary, routine);
      right.clearSeam(boundary, routine);
    }
    left.apply(leftYaw);
    right.apply(rightYaw);
  }

  private limitKneeAngle(chain: Chain, heading: number, offset: number): number {
    const relative = MathUtils.euclideanModulo(Math.atan2(-chain.pole.x, -chain.pole.z) - heading + Math.PI, 2 * Math.PI) - Math.PI;
    return MathUtils.clamp(offset, Math.min(0, -1.23 - relative), Math.max(0, 1.23 - relative));
  }

  private sampleKnees(chain: Chain, heading: number, candidates: ReturnType<typeof kneeOptions>, forecast: LegForecast): void {
    for (const candidate of candidates) {
      candidate.offset = this.limitKneeAngle(chain, heading, candidate.angle);
      this.candidatePole.copy(chain.pole).applyAxisAngle(Y, candidate.offset);
      solveTwoBoneIK(chain.root, chain.target, chain.upperLength, chain.lowerLength, this.candidatePole, candidate);
      candidate.ahead.joint.copy(candidate.joint).add(forecast.kneeTravel);
      candidate.ahead.end.copy(forecast.result.end);
    }
  }

  private hangArm(chain: Chain, side: number, pose: BodyPose): void {
    const { chestYaw: yaw, armSwing: swing, armDrift: drift, armSway: sway } = pose;
    const length = chain.upperLength + chain.lowerLength;
    const narrow = this.handGrip?.narrowShoulders;
    const pitch = (side * swing + drift.z) / length * (narrow ? 0.75 : 1);
    const shortening = Math.min(0.052, Math.max(0, -pitch) * (narrow ? 0.08 : 0.18));
    const reach = length * ((narrow ? 0.985 : 0.974) - shortening);
    const { abduction, wristTilt } = this.relaxedArms;
    const angle = MathUtils.degToRad(abduction) + Math.max(0, side * sway) * 0.65;
    // Clear the skirt with the wrist, keeping the elbow close to the body.
    const outward = reach * Math.sin(angle) + (narrow ? 0.030 : 0);
    const drop = Math.sqrt(Math.max(0, reach * reach - outward * outward));
    chain.bones[0].getWorldPosition(chain.root);
    this.armOffset.set(side * Math.max(outward * 0.68, outward + side * drift.x),
      -drop * Math.cos(pitch) + drift.y, -0.025 + drop * Math.sin(pitch)).applyAxisAngle(Y, yaw);
    chain.target.copy(chain.root).add(this.armOffset);
    const boundary = pose.armBoundary ?? pose.boundary;
    if (boundary) chain.target.addScaledVector(boundary.normal,
      Math.max(0, 0.15 - boundary.distanceToPoint(chain.target)));
    chain.pole.set(side * ((narrow ? 0.29 : 0.68) + (abduction - defaultRelaxedArms.abduction) * 0.045), 0, 1).applyAxisAngle(Y, yaw);
    chain.solve(yaw, 'forearm', side * MathUtils.degToRad(wristTilt - (narrow ? 11 : 0)) + sway * 0.7, boundary);
  }

  private placeFoot(chain: Chain, point: Vector3, sole: Sole, yaw: number): void {
    this.soleOffset.set(-sole.centerX, sole.height, -sole.centerZ).applyAxisAngle(Y, yaw);
    chain.target.copy(point).add(this.soleOffset);
  }

  private gripDrop(chain: Chain): number {
    if (this.gripGap(chain) <= 0.0002) return 0;
    const reach = chain.upperLength + chain.lowerLength - 0.0002;
    const horizontal = Math.hypot(chain.root.x - chain.target.x, chain.root.z - chain.target.z);
    return chain.root.y - chain.target.y - Math.sqrt(Math.max(0, reach * reach - horizontal * horizontal));
  }

  private gripGap(chain: Chain): number {
    chain.bones[0].getWorldPosition(chain.root);
    return chain.root.distanceTo(chain.target) - chain.upperLength - chain.lowerLength + 0.0002;
  }

  private landingLimit(chain: Chain, foot: Vector3, next: Vector3): number {
    const x = chain.target.x + next.x - foot.x - chain.root.x;
    const z = chain.target.z + next.z - foot.z - chain.root.z;
    const length = chain.upperLength + chain.lowerLength - 0.006;
    return chain.target.y + next.y - foot.y + Math.sqrt(Math.max(0, length * length - x * x - z * z))
      - (chain.root.y - this.hipPosition.y);
  }

  private hipCeiling(chain: Chain, kneeClearance: number): number {
    chain.bones[0].getWorldPosition(chain.root);
    const length = chain.upperLength + chain.lowerLength - kneeClearance;
    const horizontal = Math.hypot(chain.root.x - chain.target.x, chain.root.z - chain.target.z);
    const height = Math.sqrt(MathUtils.clamp(length * length - horizontal * horizontal, 0, length * length));
    return chain.target.y + height - (chain.root.y - this.hipPosition.y);
  }
}
