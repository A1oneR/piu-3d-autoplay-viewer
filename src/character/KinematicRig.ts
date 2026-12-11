import { MathUtils, Object3D, Quaternion, Vector3 } from 'three';
import type { BodyPose } from './MotionController';
import { defaultRelaxedArms } from './avatars';
import type { RelaxedArmTuning } from './avatars';
import { solveTwoBoneIK } from './TwoBoneIK';

export type Limb = readonly [Object3D, Object3D, Object3D];
export interface RigBones {
  hips: Object3D;
  spine: Object3D;
  head: Object3D;
  leftLeg: Limb;
  rightLeg: Limb;
  leftArm: Limb;
  rightArm: Limb;
}

export interface Character {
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
  palmOffset: Vector3;
  leftRailRest: Quaternion;
  rightRailRest: Quaternion;
}

const Y = new Vector3(0, 1, 0);
const X = new Vector3(1, 0, 0);
const worldTurn = new Quaternion();
const worldRotation = new Quaternion();
const parentRotation = new Quaternion();
const position = new Vector3();
const direction = new Vector3();
const bendNormal = new Vector3();
const localNormal = new Vector3();
const twistSin = new Vector3();
const parentPosition = new Vector3();

function worldQuaternion(node: Object3D, orientation: Quaternion): void {
  if (node.parent) {
    node.parent.getWorldQuaternion(parentRotation).invert();
    node.quaternion.multiplyQuaternions(parentRotation, orientation);
  } else node.quaternion.copy(orientation);
  node.updateWorldMatrix(false, true);
}

function rotateRest(node: Object3D, rest: Quaternion, yaw: number, pitch = 0): void {
  worldTurn.setFromAxisAngle(Y, yaw);
  worldRotation.setFromAxisAngle(X, pitch).premultiply(worldTurn).multiply(rest);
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

  solve(yaw: number, endOrientation?: Quaternion | 'forearm', outwardRoll = 0): void {
    const [upper, lower, end] = this.bones;
    upper.getWorldPosition(this.root);
    solveTwoBoneIK(this.root, this.target, this.upperLength, this.lowerLength, this.pole, this.result);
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
      direction.subVectors(this.result.end, this.result.joint).normalize();
      worldTurn.setFromUnitVectors(this.lowerRestDirection, direction);
      worldRotation.multiplyQuaternions(worldTurn, this.endRest);
      if (outwardRoll) {
        direction.set(Math.sin(yaw), 0, Math.cos(yaw));
        worldRotation.premultiply(worldTurn.setFromAxisAngle(direction, outwardRoll));
      }
      worldQuaternion(end, worldRotation);
    } else if (endOrientation) worldQuaternion(end, endOrientation);
    else rotateRest(end, this.endRest, yaw, this.leg ? 0 : -0.13);
  }
}

export class KinematicRig {
  private readonly hipsRest: Quaternion;
  private readonly spineRest: Quaternion;
  private readonly headRest: Quaternion;
  private readonly ll: Chain;
  private readonly rl: Chain;
  private readonly la: Chain;
  private readonly ra: Chain;
  private readonly hipPosition = new Vector3();
  private readonly forward = new Vector3();
  private readonly soleOffset = new Vector3();
  private readonly armOffset = new Vector3();

  constructor(
    private readonly bones: RigBones,
    private readonly sole: readonly [Sole, Sole],
    private readonly handGrip?: HandGripConfig,
    private readonly relaxedArms: Readonly<RelaxedArmTuning> = defaultRelaxedArms,
  ) {
    this.hipsRest = bones.hips.getWorldQuaternion(new Quaternion());
    this.spineRest = bones.spine.getWorldQuaternion(new Quaternion());
    this.headRest = bones.head.getWorldQuaternion(new Quaternion());

    // In the normalized rest pose the leg plane normal is dancer-left in world coordinates.
    const localSide = (node: Object3D, axis: Vector3) =>
      axis.clone().applyQuaternion(node.getWorldQuaternion(new Quaternion()).invert());
    this.ll = new Chain(bones.leftLeg, true, localSide(bones.leftLeg[0], new Vector3(-1, 0, 0)));
    this.rl = new Chain(bones.rightLeg, true, localSide(bones.rightLeg[0], new Vector3(-1, 0, 0)));
    this.la = new Chain(bones.leftArm, false, localSide(bones.leftArm[0], new Vector3(0, 0, -1)));
    this.ra = new Chain(bones.rightArm, false, localSide(bones.rightArm[0], new Vector3(0, 0, 1)));
  }

  update(pose: BodyPose): void {
    const turn = pose.hasRail ? pose.yaw * 0.53 : 0;
    const leftYaw = (pose.leftFootYaw ?? 0) + turn * (1 - pose.leftBracket);
    const rightYaw = (pose.rightFootYaw ?? 0) + turn * (1 - pose.rightBracket);
    this.placeFoot(this.ll, pose.leftFoot, this.sole[0], leftYaw);
    this.placeFoot(this.rl, pose.rightFoot, this.sole[1], rightYaw);
    this.hipPosition.copy(pose.hip);
    const { hips, spine, head } = this.bones;
    hips.parent!.worldToLocal(hips.position.copy(this.hipPosition));
    rotateRest(hips, this.hipsRest, pose.yaw);

    // When spreading wide, lower the pelvis just enough to keep the ankles inside both leg arcs.
    const ceiling = Math.min(this.hipCeiling(this.ll), this.hipCeiling(this.rl), this.hipPosition.y);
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
    rotateRest(spine, this.spineRest, pose.chestYaw, lean);
    for (let iteration = 0; pose.hasRail && iteration < 4; iteration++) {
      const gap = Math.max(this.gripGap(this.la), this.gripGap(this.ra));
      if (gap <= 0.0002 || lean >= 0.65) break;
      lean = Math.min(0.65, lean + gap * 4.8);
      rotateRest(spine, this.spineRest, pose.chestYaw, lean);
    }
    rotateRest(head, this.headRest, pose.chestYaw * 0.67, -0.055);
    this.forward.set(0, 0, -1).applyAxisAngle(Y, pose.yaw * 0.68);
    this.ll.pole.copy(this.forward);
    this.rl.pole.copy(this.forward);
    this.ll.solve(leftYaw);
    this.rl.solve(rightYaw);
    if (pose.hasRail) {
      this.la.pole.set(-0.75, -0.72, 0.12);
      this.ra.pole.set(0.75, -0.72, 0.12);
      this.la.solve(0, this.handGrip?.leftRailRest);
      this.ra.solve(0, this.handGrip?.rightRailRest);
    } else {
      this.hangArm(this.la, -1, pose.chestYaw, pose.armSwing);
      this.hangArm(this.ra, 1, pose.chestYaw, pose.armSwing);
    }
  }

  private hangArm(chain: Chain, side: number, yaw: number, swing: number): void {
    const reach = (chain.upperLength + chain.lowerLength) * 0.974;
    const { abduction, wristTilt } = this.relaxedArms;
    const angle = MathUtils.degToRad(abduction);
    chain.bones[0].getWorldPosition(chain.root);
    this.armOffset.set(side * reach * Math.sin(angle), -reach * Math.cos(angle), -0.025 + side * swing).applyAxisAngle(Y, yaw);
    chain.target.copy(chain.root).add(this.armOffset);
    chain.pole.set(side * (0.68 + (abduction - defaultRelaxedArms.abduction) * 0.045), 0, 1).applyAxisAngle(Y, yaw);
    chain.solve(yaw, 'forearm', side * MathUtils.degToRad(wristTilt));
  }

  private placeFoot(chain: Chain, point: Vector3, sole: Sole, yaw: number): void {
    this.soleOffset.set(-sole.centerX, sole.height, -sole.centerZ).applyAxisAngle(Y, yaw);
    chain.target.copy(point).add(this.soleOffset);
  }

  private gripGap(chain: Chain): number {
    chain.bones[0].getWorldPosition(chain.root);
    return chain.root.distanceTo(chain.target) - chain.upperLength - chain.lowerLength + 0.0002;
  }

  private hipCeiling(chain: Chain): number {
    chain.bones[0].getWorldPosition(chain.root);
    const length = chain.upperLength + chain.lowerLength - 0.008;
    const horizontal = Math.hypot(chain.root.x - chain.target.x, chain.root.z - chain.target.z);
    const height = Math.sqrt(MathUtils.clamp(length * length - horizontal * horizontal, 0, length * length));
    return chain.target.y + height - (chain.root.y - this.hipPosition.y);
  }
}
