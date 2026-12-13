import { BoxGeometry, CapsuleGeometry, Group, Mesh, MeshStandardMaterial, SphereGeometry } from 'three';
import type { Material } from 'three';
import { KinematicRig } from './KinematicRig';
import type { Character, Limb } from './KinematicRig';
import type { BodyPose } from './MotionController';
import { attachBrightness } from './modelBrightness';
import { defaultRelaxedArms } from './avatars';
import type { ModelTuning } from './avatars';

const shell = new MeshStandardMaterial({ color: 0xb8bfd7, roughness: 0.4, metalness: 0.32 });
const suit = new MeshStandardMaterial({ color: 0x222238, roughness: 0.65, metalness: 0.2 });
const joint = new MeshStandardMaterial({ color: 0x111425, roughness: 0.45, metalness: 0.48 });
const glass = new MeshStandardMaterial({ color: 0x202d55, roughness: 0.23, metalness: 0.65, emissive: 0x342474, emissiveIntensity: 0.38 });
const luminous = (color: number) => new MeshStandardMaterial({ color, emissive: color, emissiveIntensity: 0.68, roughness: 0.43 });
const left = luminous(0x59e3d5);
const right = luminous(0xff829a);
const pearl = luminous(0xad8cff);
const playerShells = [0xff4654, 0x428aff].map(color =>
  new MeshStandardMaterial({ color, roughness: 0.4, metalness: 0.32 }));
const sole = { height: 0.078, centerX: 0, centerZ: -0.052 };

function group(parent: Group, name: string, x: number, y: number, z: number): Group {
  const node = new Group();
  node.name = name;
  node.position.set(x, y, z);
  parent.add(node);
  return node;
}

function sphere(parent: Group, material: Material, x: number, y: number, z: number, w: number, h: number, d: number): Mesh {
  const mesh = new Mesh(new SphereGeometry(1, 24, 16), material);
  mesh.scale.set(w, h, d);
  mesh.position.set(x, y, z);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  parent.add(mesh);
  return mesh;
}

function box(parent: Group, material: Material, x: number, y: number, z: number, w: number, h: number, d: number): Mesh {
  const mesh = new Mesh(new BoxGeometry(w, h, d), material);
  mesh.position.set(x, y, z);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  parent.add(mesh);
  return mesh;
}

function capsule(parent: Group, material: Material, radius: number, length: number, x: number, y: number, z: number): Mesh {
  const mesh = new Mesh(new CapsuleGeometry(radius, length - radius * 2, 6, 14), material);
  mesh.position.set(x, y, z);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  parent.add(mesh);
  return mesh;
}

function leg(hips: Group, side: number, accent: Material): Limb {
  const thigh = group(hips, 'Thigh', side * 0.129, -0.025, 0);
  const shin = group(thigh, 'Shin', 0, -0.432, 0);
  const foot = group(shin, 'Foot', 0, -0.42, 0);
  sphere(thigh, joint, 0, -0.008, 0, 0.086, 0.08, 0.086);
  capsule(thigh, suit, 0.083, 0.357, 0, -0.21, 0.002).scale.z = 0.87;
  capsule(thigh, shell, 0.057, 0.25, side * 0.028, -0.197, -0.028).scale.z = 0.8;
  sphere(shin, joint, 0, 0, 0, 0.076, 0.071, 0.075);
  sphere(shin, accent, 0, -0.006, -0.055, 0.051, 0.047, 0.022);
  capsule(shin, suit, 0.068, 0.348, 0, -0.199, 0.006);
  capsule(shin, shell, 0.05, 0.282, 0, -0.207, -0.034).scale.z = 0.68;
  box(shin, accent, 0, -0.23, -0.071, 0.024, 0.128, 0.012);
  sphere(foot, joint, 0, -0.008, -0.016, 0.065, 0.054, 0.076);
  sphere(foot, shell, 0, -0.035, -0.064, 0.071, 0.042, 0.115);
  box(foot, suit, sole.centerX, 0.014 - sole.height, sole.centerZ, 0.138, 0.028, 0.218);
  box(foot, accent, 0, -0.055, -0.132, 0.107, 0.013, 0.062);
  return [thigh, shin, foot];
}

function arm(chest: Group, side: number, accent: Material): Limb {
  const upper = group(chest, 'UpperArm', side * 0.225, 0.152, 0);
  const fore = group(upper, 'Forearm', side * 0.335, 0, 0);
  const hand = group(fore, 'Hand', side * 0.322, 0, 0);
  sphere(upper, shell, 0, 0, 0, 0.079, 0.084, 0.083);
  const bicep = capsule(upper, suit, 0.059, 0.29, side * 0.163, 0, 0);
  bicep.rotation.z = Math.PI / 2;
  sphere(fore, joint, 0, 0, 0, 0.055, 0.058, 0.055);
  const sleeve = capsule(fore, shell, 0.048, 0.244, side * 0.151, 0, 0);
  sleeve.rotation.z = Math.PI / 2;
  sphere(fore, accent, side * 0.253, 0, 0, 0.049, 0.05, 0.049);
  sphere(hand, suit, 0, -0.009, 0.019, 0.055, 0.042, 0.05);
  return [upper, fore, hand];
}

export class ProceduralCharacter implements Character {
  readonly object = new Group();
  private readonly rig: KinematicRig;

  private readonly shells: Material[];

  constructor(readonly tuning: ModelTuning = { ...defaultRelaxedArms, brightness: 100 }) {
    const hips = group(this.object, 'Hips', 0, 1.01, 0);
    const spine = group(hips, 'Spine', 0, 0.085, 0);
    const chest = group(spine, 'Chest', 0, 0.15, 0);
    const head = group(chest, 'Head', 0, 0.293, 0);
    sphere(hips, suit, 0, 0.007, 0.004, 0.189, 0.114, 0.13);
    sphere(hips, shell, 0, 0.044, -0.078, 0.127, 0.061, 0.054);
    sphere(spine, suit, 0, 0.125, 0, 0.145, 0.199, 0.11);
    sphere(chest, shell, 0, 0.071, 0, 0.208, 0.154, 0.124);
    sphere(chest, suit, 0, 0.075, -0.09, 0.147, 0.096, 0.046);
    box(chest, pearl, 0, 0.09, -0.138, 0.119, 0.012, 0.012);
    box(chest, pearl, 0, 0.085, 0.116, 0.119, 0.014, 0.008);
    capsule(chest, joint, 0.057, 0.151, 0, 0.222, 0);
    sphere(head, shell, 0, 0.068, 0, 0.122, 0.144, 0.112);
    sphere(head, glass, 0, 0.063, -0.064, 0.112, 0.076, 0.058);
    box(head, pearl, 0, 0.067, -0.122, 0.103, 0.012, 0.009);
    for (const sign of [-1, 1]) {
      sphere(head, suit, sign * 0.104, 0.059, 0.002, 0.025, 0.052, 0.05);
      sphere(head, pearl, sign * 0.123, 0.059, 0.002, 0.012, 0.028, 0.027);
    }
    const leftLeg = leg(hips, -1, left);
    const rightLeg = leg(hips, 1, right);
    const leftArm = arm(chest, -1, left);
    const rightArm = arm(chest, 1, right);
    // Keep geometry shared, but never share brightness uniforms between dancers.
    const materials = new Map<Material, Material>();
    const local = (source: Material): Material => {
      let mat = materials.get(source);
      if (!mat) {
        mat = source.clone();
        attachBrightness(mat, tuning);
        materials.set(source, mat);
      }
      return mat;
    };
    this.shells = [shell, ...playerShells].map(local);
    this.object.traverse(node => {
      if (node instanceof Mesh) node.material = local(node.material);
    });
    this.object.updateWorldMatrix(true, true);
    this.rig = new KinematicRig({ hips, spine, chest, head, leftLeg, rightLeg, leftArm, rightArm }, [sole, sole], undefined, tuning);
  }

  update(pose: BodyPose, delta?: number): void {
    this.rig.update(pose, delta);
  }

  setPlayer(index?: 0 | 1): void {
    this.object.traverse(node => {
      if (node instanceof Mesh && this.shells.includes(node.material)) {
        node.material = this.shells[index === undefined ? 0 : index + 1];
      }
    });
  }
}
