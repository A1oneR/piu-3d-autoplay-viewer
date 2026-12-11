import { Vector3 } from 'three';

const EPSILON = 1e-5;
const direction = new Vector3();
const bend = new Vector3();
const fallback = new Vector3();

export interface ChainSolution {
  joint: Vector3;
  end: Vector3;
}

export function solveTwoBoneIK(
  root: Vector3, target: Vector3, upper: number, lower: number, pole: Vector3, result: ChainSolution,
): void {
  direction.subVectors(target, root);
  const requested = direction.length();
  if (requested < EPSILON) direction.set(0, -1, 0);
  else direction.multiplyScalar(1 / requested);
  const distance = Math.min(upper + lower - EPSILON, Math.max(Math.abs(upper - lower) + EPSILON, requested));

  // Remove the component parallel to the chain so the joint always bends toward the pole.
  bend.copy(pole).addScaledVector(direction, -pole.dot(direction));
  if (bend.lengthSq() < EPSILON ** 2) {
    fallback.set(0, 0, -1);
    if (Math.abs(direction.z) > 0.9) fallback.set(0, 1, 0);
    bend.copy(fallback).addScaledVector(direction, -fallback.dot(direction));
  }
  bend.normalize();

  const along = (upper * upper - lower * lower + distance * distance) / (2 * distance);
  const height = Math.sqrt(Math.max(0, upper * upper - along * along));
  result.joint.copy(root).addScaledVector(direction, along).addScaledVector(bend, height);
  result.end.copy(root).addScaledVector(direction, distance);
}
