import { MathUtils, Vector3 } from 'three';
import { bracketPair } from '../engine/brackets';
import { upperBound } from '../engine/chart';
import type { Chart, Foot } from '../engine/chart';
import { footContacts } from '../engine/footContacts';
import type { FootContact, StaggeredBracket } from '../engine/footContacts';
import { E5_PADS, PAD_POSITIONS, landingOutline } from '../scene/layout';
import type { PadVertex, Preview } from '../scene/layout';

interface Placement {
  point: Vector3;
  stance: Vector3;
  yaw?: number;
}

interface Step extends Placement {
  land: number;
  release: number;
  rest: Placement;
  settleAt: number;
  pivot?: boolean;
  settling?: boolean;
  staggered?: StaggeredBracket;
  detour?: Vector3;
}

export interface FootSample {
  point: Vector3;
  stance: Vector3;
  travelYaw: number;
  thighSwing: number;
  support: number;
  impact: number;
  resting: number;
  yaw?: number;
  bracket: number;
}

const smooth = (t: number): number => t * t * (3 - 2 * t);
const turn = (a: number, b: number, mix: number): number => a + Math.atan2(Math.sin(b - a), Math.cos(b - a)) * mix;
const stepLead = (distance: number): number => Math.min(0.32, 0.13 + distance * 0.31);
const lateralAdvance = (distance: number): number => distance * Math.min(1, Math.abs(distance) / 0.38) * 0.48;

function frontPassClearance(samples: readonly { x: number; z: number; arc: number }[], normal: Vector3, offset: number): number {
  let previousX = samples[0].x;
  let previousZ = samples[0].z;
  let clearance = Infinity;
  for (let phase = 1; phase < samples.length; phase++) {
    const sample = samples[phase];
    const x = sample.x + normal.x * offset * sample.arc;
    const z = sample.z + normal.z * offset * sample.arc;
    if ((previousX < 0) !== (x < 0)) {
      clearance = Math.min(clearance, -MathUtils.lerp(previousZ, z, previousX / (previousX - x)));
    }
    previousX = x;
    previousZ = z;
  }
  return clearance;
}

function departure(next: Step, previous: Step | undefined, distance: number, pivot: boolean): number {
  const lead = pivot ? 0.12 : stepLead(distance);
  let earliest = previous?.release ?? -Infinity;
  if (pivot && previous) earliest = previous.land;
  else if (previous) {
    const interval = next.land - previous.land;
    if (!previous.settling && previous.release === previous.land) earliest = previous.land + Math.min(0.034, interval * 0.16);
    else if (previous.release > previous.land && (distance > 0.001 || previous.rest.yaw !== next.yaw)) {
      // A same-foot change right at a hold tail needs a finite visual handoff.
      const travel = MathUtils.clamp(0.045 + distance * 0.12, 0.055, 0.10);
      earliest = Math.min(earliest, Math.max(previous.land + interval * 0.16, next.land - travel));
    }
  }
  return Math.min(next.land - 0.0001, Math.max(next.land - lead, earliest));
}

function settleProgress(step: Step, time: number): number {
  if (time <= step.settleAt) return 0;
  const finish = Math.min(step.release, step.settleAt + 0.09);
  return MathUtils.smoothstep(time, step.settleAt, finish);
}

function nearestOnPanel(from: Vector3, panel: readonly PadVertex[], height: number): Vector3 {
  let positive = false;
  let negative = false;
  let distance = Infinity;
  const result = new Vector3(from.x, height, from.z);
  for (const [i, [x, z]] of panel.entries()) {
    const [nextX, nextZ] = panel[(i + 1) % panel.length];
    const dx = nextX - x;
    const dz = nextZ - z;
    const side = dx * (from.z - z) - dz * (from.x - x);
    positive ||= side > 1e-9;
    negative ||= side < -1e-9;
    const t = Math.max(0, Math.min(1, ((from.x - x) * dx + (from.z - z) * dz) / (dx * dx + dz * dz)));
    const px = x + dx * t;
    const pz = z + dz * t;
    const gap = (px - from.x) ** 2 + (pz - from.z) ** 2;
    if (gap < distance) {
      distance = gap;
      result.set(px, height, pz);
    }
  }
  return positive && negative ? result : result.set(from.x, height, from.z);
}

function spaceLanding(point: Vector3, center: Vector3, panel: readonly PadVertex[], support: Vector3, foot: Foot): void {
  const gap = Math.hypot(point.x - support.x, point.z - support.z);
  const clearance = 0.24;
  if (gap >= clearance) return;
  const away = center.clone().sub(support).setY(0);
  if (away.lengthSq() < 0.04 ** 2) away.set(foot === 'L' ? -1 : 1, 0, 0);
  const aim = support.clone().addScaledVector(away.normalize(), clearance);
  const candidate = nearestOnPanel(aim, panel, point.y);
  if (Math.hypot(candidate.x - support.x, candidate.z - support.z) <= gap) return;
  const strength = 1 - MathUtils.smoothstep(gap, 0.14, clearance);
  point.lerp(candidate, Math.min(strength, 0.17 / point.distanceTo(candidate)));
}

function supportAt(time: number, idle: Vector3, pads: readonly Vector3[], previous?: Step, next?: FootContact): Vector3 {
  if (previous?.land === time) return previous.point;
  const support = previous?.rest.point ?? idle;
  if (!next || next.settling || next.time - time >= 0.32 || (previous && previous.release > time)) return support;
  const aim = next.pair ? pads[next.pair[0]].clone().lerp(pads[next.pair[1]], 0.5) : pads[next.pads[0]];
  const lead = stepLead(support.distanceTo(aim));
  return support.clone().lerp(aim, 0.86 * MathUtils.smoothstep(time, next.time - lead, next.time));
}

function contactSteps(chart: Chart, preview: Preview, idle: Record<Foot, Vector3>, centerScale: number): Record<Foot, Step[]> {
  const pads = (preview === 'piu' ? PAD_POSITIONS : E5_PADS)[chart.mode];
  const landings = pads.map((_, index) => landingOutline(preview, chart.mode, index, 0.054, centerScale));
  const edges = pads.map((_, index) => landingOutline(preview, chart.mode, index, 0.026, centerScale));
  const place = (foot: Foot, from: Vector3, pad: number, pair?: [number, number], support?: Vector3): Placement => {
    if (!pair) {
      const point = nearestOnPanel(from, landings[pad], pads[pad].y);
      if (support) spaceLanding(point, pads[pad], landings[pad], support, foot);
      // Estimate the stance from both the contact and the intended key, even on adjacent edges.
      const stance = preview === 'e5' ? point.clone().lerp(pads[pad], 0.66) : point;
      return { point, stance };
    }
    const a = pads[pair[0]];
    const b = pads[pair[1]];
    const toeFirst = a.z === b.z ? (foot === 'L' ? a.x < b.x : a.x > b.x) : a.z < b.z;
    const toe = toeFirst ? a : b;
    const heel = toeFirst ? b : a;
    const point = nearestOnPanel(b, edges[pair[0]], a.y).lerp(nearestOnPanel(a, edges[pair[1]], b.y), 0.5);
    const stance = preview === 'e5' ? a.clone().lerp(b, 0.5).lerp(point, 0.34) : point;
    return { point, stance, yaw: Math.atan2(heel.x - toe.x, heel.z - toe.z) };
  };
  const feet = ['L', 'R'] as const;
  const contacts = (foot: Foot) => footContacts(chart.notes.filter(note => note.foot === foot), preview);
  const events = { L: contacts('L'), R: contacts('R') };
  const queue = feet.flatMap(foot => events[foot].map(event => ({ foot, event }))).sort((a, b) => a.event.time - b.event.time);
  const processed = { L: 0, R: 0 };
  const steps: Record<Foot, Step[]> = { L: [], R: [] };
  for (const { foot, event } of queue) {
    processed[foot]++;
    const { time, release, pivot, held, settling } = event;
    const previous = steps[foot].at(-1);
    const other = foot === 'L' ? 'R' : 'L';
    const next = events[foot][processed[foot]];
    const support = preview === 'e5' && !event.pair && !pivot && !settling
      ? supportAt(time, idle[other], pads, steps[other].at(-1), events[other][processed[other]]) : undefined;
    const contact = place(foot, previous?.rest.point ?? idle[foot], event.pads[0], event.pair, support);
    if (event.staggered) {
      // Rock toward the key being struck while keeping the shoe aligned over both pads.
      const pressure = pads[event.pads[0]].clone().sub(contact.point).normalize().multiplyScalar(0.016);
      contact.point.add(pressure);
      if (contact.stance !== contact.point) contact.stance.addScaledVector(pressure, 0.4);
    }
    const repeatedPair = event.pair && next?.pair?.[0] === event.pair[0] && next.pair[1] === event.pair[1]
      && next.pivot && next.time - time <= 0.18;
    const keepPair = event.pair && (repeatedPair || release - time <= 0.11);
    const rest = held.length && !keepPair ? place(foot, contact.point, held[0], bracketPair(held, preview)) : contact;
    if (rest.yaw === undefined) rest.yaw = settling ? previous?.rest.yaw : contact.yaw;
    if (settling && previous) {
      const mix = settleProgress(previous, time);
      const point = previous.point.clone().lerp(previous.rest.point, mix);
      const stance = previous.stance.clone().lerp(previous.rest.stance, mix);
      const yaw = mix === 0 ? previous.yaw : mix === 1 ? previous.rest.yaw
        : turn(previous.yaw ?? 0, previous.rest.yaw ?? 0, mix);
      if (point.equals(rest.point) && yaw === rest.yaw) continue;
      steps[foot].push({ point, stance, yaw, land: time, release, rest, settleAt: time, settling });
    } else {
      const settleAt = release > time && !contact.point.equals(rest.point)
        ? Math.min(time + 0.05, (time + release) / 2) : Infinity;
      steps[foot].push({ ...contact, land: time, release, rest, settleAt, pivot, staggered: event.staggered });
    }
  }
  return steps;
}

export class FootMotionPlanner {
  private readonly steps: Record<Foot, Step[]>;
  private readonly idle: Record<Foot, Vector3>;

  constructor(chart: Chart, private readonly preview: Preview = 'piu', centerScale = 1) {
    const pads = (preview === 'piu' ? PAD_POSITIONS : E5_PADS)[chart.mode];
    this.idle = { L: pads[chart.mode === 'single' ? 0 : 4], R: pads[chart.mode === 'single' ? 4 : 5] };
    if (preview === 'e5') {
      // Start between the rear and front keys, leaving the initial bracket clear.
      this.idle.L = this.idle.L.clone().setZ(0);
      this.idle.R = this.idle.R.clone().setZ(0);
    }
    this.steps = contactSteps(chart, preview, this.idle, centerScale);
    if (preview === 'e5') this.planDetours();
  }

  private planDetours(): void {
    const offsets: Array<[Step, Vector3]> = [];
    const opposite: FootSample = { point: new Vector3(), stance: new Vector3(), travelYaw: 0, thighSwing: 0, support: 1, impact: 0, resting: 0, bracket: 0 };
    for (const foot of ['L', 'R'] as const) {
      const other = foot === 'L' ? 'R' : 'L';
      for (const [i, step] of this.steps[foot].entries()) {
        if (step.pivot || step.settling) continue;
        const previous = this.steps[foot][i - 1];
        const from = previous?.rest.point ?? this.idle[foot];
        const dx = step.point.x - from.x;
        const dz = step.point.z - from.z;
        const distance = Math.hypot(dx, dz);
        if (distance < 0.08) continue;
        const depart = departure(step, previous, distance, false);
        const exit = this.planDiagonalExit(foot, previous, step, depart, opposite);
        if (exit) {
          offsets.push([step, exit]);
          continue;
        }
        const normal = new Vector3(-dz / distance, 0, dx / distance);
        const frontPass = this.planFrontPass(from, step, depart, foot, normal, opposite);
        if (frontPass !== undefined) {
          if (frontPass) offsets.push([step, normal.multiplyScalar(frontPass)]);
          continue;
        }
        let nearest = 0.21;
        let offset = 0;
        for (const phase of [0.35, 0.65]) {
          this.sample(other, MathUtils.lerp(depart, step.land, phase), 0, opposite);
          const x = MathUtils.lerp(from.x, step.point.x, smooth(phase)) - opposite.point.x;
          const z = MathUtils.lerp(from.z, step.point.z, smooth(phase)) - opposite.point.z;
          const gap = Math.hypot(x, z);
          if (gap >= nearest) continue;
          nearest = gap;
          const side = Math.sign(x * normal.x + z * normal.z) || (foot === 'L' ? -1 : 1);
          offset = side * Math.min(0.13, (0.21 - gap) * 1.15);
        }
        if (offset) offsets.push([step, normal.multiplyScalar(offset)]);
      }
    }
    // Estimate all crossings from the same paths before applying the sideways offsets.
    for (const [step, offset] of offsets) step.detour = offset;
  }

  private planDiagonalExit(foot: Foot, previous: Step | undefined, step: Step, depart: number, opposite: FootSample): Vector3 | undefined {
    if (!previous || step.land - depart < 0.16) return;
    const other = foot === 'L' ? 'R' : 'L';
    const inside = foot === 'L' ? 1 : -1;
    const from = previous.rest.point;
    const dx = step.point.x - from.x;
    const dz = step.point.z - from.z;
    if (dx * inside > -0.16 || Math.abs(dz) < 0.16) return;

    this.sample(other, previous.land, 0, opposite);
    const startDepth = previous.rest.stance.z - opposite.stance.z;
    const side = Math.sign(startDepth);
    if ((previous.rest.stance.x - opposite.stance.x) * inside < 0.16 || Math.abs(startDepth) < 0.12) return;
    this.sample(other, step.land, 0, opposite);
    if ((step.stance.x - opposite.stance.x) * inside > -0.12 || (step.stance.z - opposite.stance.z) * side > -0.12) return;

    const advance = lateralAdvance(dx);
    const referenceLift = 0.10;
    const stride = Math.min(1.15, Math.hypot(dx, dz) * 2.7);
    const samples = Array.from({ length: 11 }, (_, index) => {
      const phase = (index + 1) / 12;
      this.sample(other, MathUtils.lerp(depart, step.land, phase), referenceLift, opposite);
      const mix = smooth(phase);
      const x = MathUtils.lerp(from.x, step.point.x, mix) + advance * mix * (1 - mix) - opposite.point.x;
      const z = MathUtils.lerp(from.z, step.point.z, mix) - opposite.point.z;
      const liftArc = Math.sin(phase * Math.PI);
      const y = MathUtils.lerp(from.y, step.point.y, mix) + referenceLift * stride * liftArc ** 1.5 - opposite.point.y;
      return { x, y, z, arc: liftArc ** 2 };
    });
    if (!samples.some(({ x, z }) => x * inside > 0.09 && z * side < -0.045)) return;

    // Clear the support leg on the original depth side before moving across to the new panel.
    // The offset vanishes at both ends of the swing, leaving the two contacts intact.
    const outward = -inside * Math.min(0.09, Math.abs(dx) * 0.35);
    const around = side * Math.min(0.20, Math.abs(dz) * 0.67);
    const clearance = Math.min(0.08, Math.abs(dz) * 0.30);
    if (samples.some(({ x, y, z, arc }) => Math.hypot(x + outward * arc, y + clearance * arc, z + around * arc) < 0.115)) return;
    return new Vector3(outward, clearance, around);
  }

  private planFrontPass(from: Vector3, step: Step, depart: number, foot: Foot, normal: Vector3, opposite: FootSample): number | undefined {
    const other = foot === 'L' ? 'R' : 'L';
    const direction = foot === 'L' ? 1 : -1;
    if ((step.point.x - from.x) * direction < 0.08) return;
    this.sample(other, depart, 0, opposite);
    if ((from.x - opposite.point.x) * direction >= -0.035) return;
    this.sample(other, step.land, 0, opposite);
    if ((step.point.x - opposite.point.x) * direction <= 0.055 || step.point.z > opposite.point.z - 0.065) return;

    // When landing in front of the support foot, cross on its screen side.
    // Sample the opposite foot's travel too: it may still be arriving on the support panel.
    const advance = lateralAdvance(step.point.x - from.x);
    const samples = Array.from({ length: 17 }, (_, index) => {
      const phase = index / 16;
      const mix = smooth(phase);
      this.sample(other, MathUtils.lerp(depart, step.land, phase), 0, opposite);
      return {
        x: MathUtils.lerp(from.x, step.point.x, mix) + advance * mix * (1 - mix) - opposite.point.x,
        z: MathUtils.lerp(from.z, step.point.z, mix) - opposite.point.z,
        arc: Math.sin(phase * Math.PI) ** 2,
      };
    });
    const front = -Math.sign(normal.z);
    const desiredGap = 0.13;
    let bestOffset = 0;
    let bestGap = frontPassClearance(samples, normal, 0);
    if (bestGap >= desiredGap) return 0;
    for (const distance of [0.04, 0.08, 0.12, 0.16, 0.20, 0.24]) {
      const offset = front * distance;
      const gap = frontPassClearance(samples, normal, offset);
      if (gap >= desiredGap) return MathUtils.lerp(bestOffset, offset, (desiredGap - bestGap) / (gap - bestGap));
      if (gap > bestGap) {
        bestGap = gap;
        bestOffset = offset;
      }
    }
    return bestOffset;
  }

  sample(foot: Foot, time: number, lift: number, out: FootSample): void {
    const steps = this.steps[foot];
    const index = upperBound(steps, time, step => step.land);
    const prev = steps[index - 1];
    const next = steps[index];
    const after = time - (prev?.release ?? -Infinity);
    const before = (next?.land ?? Infinity) - time;
    out.resting = MathUtils.smoothstep(after, 0.23, 0.90) * MathUtils.smoothstep(before, 0.25, 0.62);
    out.point.copy(prev?.point ?? this.idle[foot]);
    out.stance.copy(prev?.stance ?? this.idle[foot]);
    out.travelYaw = 0;
    out.thighSwing = 0;
    out.yaw = prev?.yaw;
    out.bracket = Number(prev?.yaw !== undefined);
    if (prev && time > prev.settleAt) {
      const mix = settleProgress(prev, time);
      out.point.lerp(prev.rest.point, mix);
      out.stance.lerp(prev.rest.stance, mix);
      if (out.yaw !== undefined && (prev.rest.yaw !== undefined || this.preview === 'piu')) {
        out.yaw = turn(out.yaw, prev.rest.yaw ?? 0, mix);
      }
      out.bracket += (Number(prev.rest.yaw !== undefined) - out.bracket) * mix;
      if (mix === 1) out.yaw = prev.rest.yaw;
    }
    out.support = 1;
    const since = time - (prev && !prev.settling ? prev.land : -Infinity);
    out.impact = since <= 0.20 ? Math.sin(Math.PI * Math.min(1, since / 0.2) ** 0.65) : 0;
    if (!next || next.settling) return;
    const pivot = Boolean(prev && (next.pivot && next.land < prev.release
      || next.staggered && next.staggered === prev.staggered));

    const distance = (prev?.rest.point ?? this.idle[foot]).distanceTo(next.point);
    const interval = prev ? next.land - prev.land : Infinity;
    const followsTap = prev && !prev.settling && prev.release === prev.land;
    const repeatLift = followsTap ? (interval <= 0.68 ? 0.38 : distance < 0.025 ? 0.25 : 0) : 0;
    const depart = departure(next, prev, distance, pivot);
    if (time < depart) return;

    const phase = (time - depart) / (next.land - depart);
    const mix = smooth(phase);
    const verticalArc = Math.sin(phase * Math.PI);
    let lateralLead = 0;
    if (this.preview === 'e5' && !pivot) {
      const travelX = next.stance.x - out.stance.x;
      const travelZ = next.stance.z - out.stance.z;
      out.travelYaw = -Math.atan2(travelX, 0.24 + Math.abs(travelZ)) * verticalArc;
      const lateral = next.point.x - out.point.x;
      const swing = MathUtils.clamp(lateral / 0.38, -1, 1);
      out.thighSwing = swing * verticalArc;
      lateralLead = lateralAdvance(lateral) * mix * (1 - mix);
    }
    out.stance.lerp(next.stance, mix);
    out.point.lerp(next.point, mix);
    out.point.x += lateralLead;
    if (!pivot && next.detour) {
      const ease = verticalArc ** 2;
      out.point.addScaledVector(next.detour, ease);
      out.stance.addScaledVector(next.detour, ease * 0.55);
    }
    if (this.preview === 'e5') {
      out.yaw = out.yaw !== undefined && next.yaw !== undefined ? turn(out.yaw, next.yaw, mix) : out.yaw ?? next.yaw;
    } else if (out.yaw !== undefined || next.yaw !== undefined) {
      out.yaw = turn(out.yaw ?? 0, next.yaw ?? 0, mix);
    }
    out.bracket += (Number(next.yaw !== undefined) - out.bracket) * mix;
    if (pivot) return;
    const stride = Math.max(repeatLift, Math.min(1.15, distance * 2.7));
    out.point.y += lift * stride * verticalArc ** 1.5;
    out.support = 1 - verticalArc * Math.min(0.88, stride);
  }
}
