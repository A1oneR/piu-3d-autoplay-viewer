import { Group, LoadingManager, Mesh, Quaternion, SkinnedMesh, Vector3 } from 'three';
import type { Object3D } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { VRMLoaderPlugin, VRMUtils } from '@pixiv/three-vrm';
import type { VRM, VRMHumanBoneName } from '@pixiv/three-vrm';
import { KinematicRig } from './KinematicRig';
import type { Character, HandGripConfig, Limb, Sole } from './KinematicRig';
import { attachBrightness } from './modelBrightness';
import { defaultRelaxedArms } from './avatars';
import type { ModelTuning } from './avatars';
import type { BodyPose } from './MotionController';

const LEG_LENGTH = 0.885;
const AXIS_X = new Vector3(1, 0, 0);
const AXIS_Y = new Vector3(0, 1, 0);

interface FingerSet {
  sign: -1 | 1;
  fingers: ReadonlyArray<readonly [Object3D | null, Object3D | null, Object3D | null]>;
  thumb: readonly [Object3D | null, Object3D | null, Object3D | null];
}

function requireBone(vrm: VRM, name: VRMHumanBoneName): Object3D {
  const bone = vrm.humanoid.getNormalizedBoneNode(name);
  if (!bone) throw new Error(`VRM 缺少必需的人形骨骼 ${name}。`);
  return bone;
}

function chainLength([a, b, c]: Limb): number {
  const root = a.getWorldPosition(new Vector3());
  const joint = b.getWorldPosition(new Vector3());
  return root.distanceTo(joint) + joint.distanceTo(c.getWorldPosition(new Vector3()));
}

function measureSoles(vrm: VRM, legs: readonly [Limb, Limb]): [Sole, Sole] {
  const footRoots = [vrm.humanoid.getRawBoneNode('leftFoot'), vrm.humanoid.getRawBoneNode('rightFoot')];
  const shoeVertices: [Vector3[], Vector3[]] = [[], []];
  const vertex = new Vector3();
  const ankles = legs.map(leg => leg[2].getWorldPosition(new Vector3()));
  vrm.scene.traverse(node => {
    if (!(node instanceof SkinnedMesh)) return;
    const indices = node.geometry.getAttribute('skinIndex');
    const weights = node.geometry.getAttribute('skinWeight');
    if (!indices || !weights) return;
    const footOwners = node.skeleton.bones.map(bone => {
      for (let parent: Object3D | null = bone; parent; parent = parent.parent) {
        if (parent === footRoots[0]) return 0;
        if (parent === footRoots[1]) return 1;
      }
      return -1;
    });
    if (!footOwners.some(owner => owner >= 0)) return;
    const component = ['getX', 'getY', 'getZ', 'getW'] as const;
    for (let i = 0; i < indices.count; i++) {
      let left = 0;
      let right = 0;
      for (const get of component) {
        const owner = footOwners[indices[get](i)];
        if (owner === 0) left += weights[get](i);
        if (owner === 1) right += weights[get](i);
      }
      if (Math.max(left, right) < 0.45) continue;
      const side = left > right ? 0 : 1;
      shoeVertices[side].push(node.getVertexPosition(i, vertex).applyMatrix4(node.matrixWorld).sub(ankles[side]).clone());
    }
  });
  const estimate = (vertices: Vector3[]): Sole => {
    const floor = vertices.reduce((low, v) => Math.min(low, v.y), Infinity);
    if (!(floor < 0 && floor > -0.32)) return { height: 0.065, centerX: 0, centerZ: -0.05 };
    const min = new Vector3(Infinity, Infinity, Infinity);
    const max = new Vector3(-Infinity, -Infinity, -Infinity);
    for (const point of vertices) if (point.y <= floor + 0.035) {
      min.min(point);
      max.max(point);
    }
    return { height: -floor, centerX: (min.x + max.x) / 2, centerZ: (min.z + max.z) / 2 };
  };
  return [estimate(shoeVertices[0]), estimate(shoeVertices[1])];
}

export class VrmCharacterAdapter implements Character {
  readonly object = new Group();
  private readonly rig: KinematicRig;
  private readonly narrowShoulders: boolean;
  private readonly fingerSets: readonly [FingerSet, FingerSet];

  private constructor(private readonly vrm: VRM, readonly tuning: ModelTuning = { ...defaultRelaxedArms, brightness: 100 }) {
    VRMUtils.rotateVRM0(vrm);
    this.object.rotation.y = Math.PI;
    this.object.add(vrm.scene);
    const get = (name: VRMHumanBoneName) => requireBone(vrm, name);
    const opt = (name: VRMHumanBoneName) => vrm.humanoid.getNormalizedBoneNode(name);
    const leftLeg = [get('leftUpperLeg'), get('leftLowerLeg'), get('leftFoot')] as const;
    const rightLeg = [get('rightUpperLeg'), get('rightLowerLeg'), get('rightFoot')] as const;
    const leftArm = [get('leftUpperArm'), get('leftLowerArm'), get('leftHand')] as const;
    const rightArm = [get('rightUpperArm'), get('rightLowerArm'), get('rightHand')] as const;
    const typicalLength = (chainLength(leftLeg) + chainLength(rightLeg)) / 2;
    if (!Number.isFinite(typicalLength) || typicalLength < 0.001) throw new Error('无法从 VRM 骨骼测量腿长。');
    this.object.scale.setScalar(LEG_LENGTH / typicalLength);
    this.object.updateMatrixWorld(true);
    const materials = new Set(vrm.materials);
    vrm.scene.traverse(node => {
      if (node instanceof Mesh) {
        for (const mat of Array.isArray(node.material) ? node.material : [node.material]) materials.add(mat);
      }
      if (node instanceof SkinnedMesh) {
        node.castShadow = true;
        node.receiveShadow = true;
        node.frustumCulled = false;
      }
    });
    for (const mat of materials) attachBrightness(mat, tuning);
    const middleKnuckle = opt('leftMiddleProximal');
    const palmLength = middleKnuckle
      ? leftArm[2].getWorldPosition(new Vector3()).distanceTo(middleKnuckle.getWorldPosition(new Vector3()))
      : 0.068;
    const leftHandRest = leftArm[2].getWorldQuaternion(new Quaternion());
    const rightHandRest = rightArm[2].getWorldQuaternion(new Quaternion());
    const pitchForward = new Quaternion().setFromAxisAngle(AXIS_X, 0.32);
    // Compare in calibrated world units, after leg-length normalization.
    this.narrowShoulders = leftArm[0].getWorldPosition(new Vector3())
      .distanceTo(rightArm[0].getWorldPosition(new Vector3())) < 0.23;
    const handGrip: HandGripConfig = {
      narrowShoulders: this.narrowShoulders,
      palmOffset: new Vector3(0, 0.022, -(palmLength * 0.62 - 0.015)),
      leftRailRest: pitchForward.clone().multiply(new Quaternion().setFromAxisAngle(AXIS_Y, Math.PI / 2)).multiply(leftHandRest),
      rightRailRest: pitchForward.clone().multiply(new Quaternion().setFromAxisAngle(AXIS_Y, -Math.PI / 2)).multiply(rightHandRest),
    };
    const buildFingerSet = (prefix: 'left' | 'right', sign: -1 | 1): FingerSet => ({
      sign,
      fingers: (['Index', 'Middle', 'Ring', 'Little'] as const).map(f => [
        opt(`${prefix}${f}Proximal`),
        opt(`${prefix}${f}Intermediate`),
        opt(`${prefix}${f}Distal`),
      ] as const),
      thumb: [
        opt(`${prefix}ThumbMetacarpal`),
        opt(`${prefix}ThumbProximal`),
        opt(`${prefix}ThumbDistal`),
      ] as const,
    });
    this.fingerSets = [buildFingerSet('left', -1), buildFingerSet('right', 1)];
    this.rig = new KinematicRig(
      { hips: get('hips'), spine: get('spine'), chest: opt('chest') ?? opt('upperChest') ?? undefined,
        head: get('head'), leftLeg, rightLeg, leftArm, rightArm },
      measureSoles(vrm, [leftLeg, rightLeg]),
      handGrip,
      tuning,
    );
    vrm.springBoneManager?.reset();
  }

  static async fromFile(file: Blob, tuning?: ModelTuning): Promise<VrmCharacterAdapter> {
    return this.fromBuffer(await file.arrayBuffer(), tuning);
  }

  static async fromBuffer(data: ArrayBuffer, tuning?: ModelTuning): Promise<VrmCharacterAdapter> {
    const manager = new LoadingManager();
    manager.setURLModifier(url => {
      if (/^(blob|data):/.test(url)) return url;
      throw new Error('VRM 必须将引用的纹理和缓冲区嵌入文件。');
    });
    const loader = new GLTFLoader(manager);
    loader.register(parser => new VRMLoaderPlugin(parser));
    const gltf = await loader.parseAsync(data, '');
    const vrm = gltf.userData.vrm as VRM | undefined;
    if (!vrm) {
      VRMUtils.deepDispose(gltf.scene);
      throw new Error('文件没有可用的 VRM 0.x / 1.0 人形扩展。');
    }
    try {
      return new VrmCharacterAdapter(vrm, tuning);
    } catch (error) {
      VRMUtils.deepDispose(vrm.scene);
      throw error;
    }
  }

  update(pose: BodyPose, delta: number): void {
    this.rig.update(pose, delta);
    this.applyFingerPose(pose.hasRail);
    this.vrm.update(delta);
  }

  private applyFingerPose(hasRail: boolean): void {
    for (const { sign, fingers, thumb } of this.fingerSets) {
      if (hasRail) {
        fingers.forEach(([prox, inter, dist], idx) => {
          const extra = idx * 0.04;
          prox?.rotation.set(0, 0, sign * (0.92 + extra));
          inter?.rotation.set(0, 0, sign * (1.18 + extra));
          dist?.rotation.set(0, 0, sign * (0.88 + extra));
        });
        thumb[0]?.rotation.set(0.18, sign * 0.25, sign * 0.35);
        thumb[1]?.rotation.set(0.10, 0, sign * 0.42);
        thumb[2]?.rotation.set(0.05, 0, sign * 0.48);
      } else {
        // Curl the narrow VRoid hands toward the palm, not out past the cuff.
        const inward = this.narrowShoulders && this.vrm.meta.metaVersion === '0';
        const curl = inward ? -sign : sign;
        fingers.forEach(([prox, inter, dist], idx) => {
          const extra = idx * 0.03;
          prox?.rotation.set(0, 0, curl * (0.18 + extra));
          inter?.rotation.set(0, 0, curl * (0.24 + extra));
          dist?.rotation.set(0, 0, curl * (0.14 + extra));
        });
        thumb[0]?.rotation.set(0.06, curl * (inward ? 0.27 : 0.08), curl * 0.12);
        thumb[1]?.rotation.set(0.04, 0, curl * 0.14);
        thumb[2]?.rotation.set(0.02, 0, curl * 0.14);
      }
    }
  }

  dispose(): void {
    this.object.removeFromParent();
    VRMUtils.deepDispose(this.vrm.scene);
  }
}
