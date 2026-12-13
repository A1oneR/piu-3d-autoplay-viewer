import { MathUtils, Plane, Vector3 } from 'three';
import { upperBound } from '../engine/chart';
import { footContacts } from '../engine/footContacts';
import type { Chart, Note } from '../engine/chart';
import { E5_PADS, PAD_POSITIONS } from '../scene/layout';
import type { Preview } from '../scene/layout';
import type { BodyPose, MotionController } from './MotionController';

type Frame = { time: number; angle: number; offset: number; points: Vector3[][] };

// Only a change in the avoidance offset needs a step. A stationary
// offset is a valid planted position, even when the corridor is narrow.
interface RestStep {
  start: number;
  end: number;
  offset: Vector3;
}

class ClearanceStep {
  readonly point = new Vector3();
  private readonly rests: RestStep[] = [];
  private readonly previous = new Vector3();
  private readonly base = new Vector3();
  private travel = 0;

  // On a repeat with a long gap, step aside once and plant on safe ground
  // instead of tracking the moving divider in mid-air until the next note.
  plan(notes: Note[], other: Note[], preview: Preview, pads: readonly Vector3[], corridorAt: (time: number) => Plane): void {
    const contacts = footContacts(notes, preview);
    const anchor = new Vector3();
    for (let i = 1; i < contacts.length; i++) {
      const prev = contacts[i - 1], next = contacts[i];
      const start = prev.release, end = next.time;
      if (prev.pads.length !== 1 || next.pads.length !== 1 || prev.pads[0] !== next.pads[0]
        || prev.pivot || next.pivot || prev.settling || next.settling || prev.pair || next.pair
        || end - start < 0.65 || end - start > 1.6) continue;
      const side = notes[0].player === 1 ? 1 : -1;
      const pad = pads[prev.pads[0]];
      anchor.copy(pad);
      for (let t = start; t < end; t += 1 / 60) {
        const plane = corridorAt(t);
        const push = Math.max(0, 0.15 - side * plane.distanceToPoint(anchor));
        anchor.addScaledVector(plane.normal, side * push);
      }
      // Leave room for this dancer's other shoe on its next contact.
      if (anchor.distanceTo(pad) < 0.045) continue;
      for (let j = upperBound(other, start, n => n.time); j < other.length && other[j].time < end; j++) {
        const support = pads[other[j].pad];
        if (anchor.distanceTo(support) >= 0.19) continue;
        const normal = corridorAt(other[j].time).normal;
        const tangent = new Vector3(normal.z, 0, -normal.x);
        const along = tangent.dot(anchor) - tangent.dot(support);
        const across = normal.dot(anchor) - normal.dot(support);
        const target = Math.sqrt(Math.max(0, 0.19 ** 2 - across ** 2));
        anchor.addScaledVector(tangent, (along < 0 ? -target : target) - along);
      }
      const distance = anchor.distanceTo(pad);
      if (distance > 0.045 && distance < 0.40) {
        this.rests.push({ start, end, offset: anchor.clone().sub(pad) });
      }
    }
  }

  move(point: Vector3, time: number, plane: Plane, side: number, free: number): void {
    const rest = this.rests[upperBound(this.rests, time, step => step.start) - 1];
    if (rest && time < rest.end) {
      const elapsed = Math.min(time - rest.start, rest.end - time);
      point.addScaledVector(rest.offset, MathUtils.smoothstep(elapsed, 0, 0.31));
    }
    point.addScaledVector(plane.normal, free * side * Math.max(0, 0.15 - side * plane.distanceToPoint(point)));
  }

  // Use the same five chart-time samples even when paused, seeking or looping.
  sample(plane: Plane, side: number, time: number, index: number, free: number): void {
    this.base.copy(this.point);
    this.move(this.point, time, plane, side, free);
    this.point.sub(this.base);
    if (index > -2) {
      const distance = this.previous.distanceTo(this.point);
      this.travel += distance * (index === 0 || index === 1 ? 1 : 0.32);
    } else this.travel = 0;
    this.previous.copy(this.point);
  }

  lift(foot: Vector3, floor: number, free: number, height: number): void {
    const arc = Math.min(0.065, height * 0.62) * Math.sqrt(free) * (1 - Math.exp(-this.travel / 0.035));
    foot.y = Math.max(foot.y, floor + arc);
  }
}

const windowSamples = Array.from({ length: 13 }, (_, i) => ({
  index: i - 6, offset: (i - 6) * 0.055, weight: 1 + Math.cos((i - 6) * Math.PI / 7),
}));
const totalWeight = windowSamples.reduce((sum, sample) => sum + sample.weight, 0);

// Plan in chart time rather than integrating a collision response during playback.
// This gives a seek, a slow-motion pass and an A/B replay the same side of a turn.
export class RoutinePath {
  private readonly frames: Frame[] = [];
  private readonly normal = new Vector3();

  private readonly steps = [1, 2].map(() => [new ClearanceStep(), new ClearanceStep()]);
  private readonly floor: number;
  private readonly corridor = new Plane();
  private readonly center = new Vector3();
  private readonly target = new Vector3();

  constructor(chart: Chart, preview: Preview, private readonly controllers: readonly MotionController[]) {
    const pads = (preview === 'piu' ? PAD_POSITIONS : E5_PADS).double;
    this.floor = pads[0].y;
    const held = new Set<Note>();
    const last = [pads[2], pads[7]];
    let angle = Math.PI;
    this.frames.push({ time: chart.notes[0].time - 0.65, angle, offset: 0, points: [[last[0]], [last[1]]] });
    for (let i = 0; i < chart.notes.length;) {
      const time = chart.notes[i].time;
      const prev = this.frames.at(-1)!;
      const until = Math.max(prev.time, ...Array.from(held, n => n.type === 'hold' ? n.endTime : prev.time));
      if (until > prev.time && until < time) this.frames.push({ ...prev, time: until });
      const points: Vector3[][] = [[], []];
      for (const note of held) {
        // The releasing shoe is still planted when the next row arrives.
        if (note.type === 'hold' && note.endTime >= time) points[note.player! - 1].push(pads[note.pad]);
        else held.delete(note);
      }
      while (chart.notes[i]?.time === time) {
        const note = chart.notes[i++];
        points[note.player! - 1].push(pads[note.pad]);
        if (note.type === 'hold') held.add(note);
      }
      // A row often describes just one foot. Reserve the other shoe's
      // planned position too when both stances can share a clear corridor.
      const stance = this.controllers.map(controller => {
        const feet = [new Vector3(), new Vector3()];
        controller.stanceAt(time, this.target, feet[0], feet[1]);
        return feet;
      });
      const full = points.map((row, i) => row.concat(stance[i]));
      for (const [player, row] of points.entries()) {
        if (row.length) last[player] = row[0];
        else row.push(last[player]);
      }
      // Find a corridor separating all live contacts, favouring the current
      // direction until a change in the players' relative positions demands a pass.
      let best = -Infinity;
      let frame = this.frames.at(-1)!;
      for (let k = -36; k < 36; k++) {
        const delta = k * Math.PI / 36;
        const n = this.normal.set(Math.cos(angle + delta), 0, Math.sin(angle + delta));
        const wideLo = Math.min(...full[0].map(p => p.dot(n)));
        const wideHi = Math.max(...full[1].map(p => p.dot(n)));
        const reserve = wideLo - wideHi >= 0.32;
        const lo = reserve ? wideLo : Math.min(...points[0].map(p => p.dot(n)));
        const hi = reserve ? wideHi : Math.max(...points[1].map(p => p.dot(n)));
        const gap = lo - hi;
        const score = Math.min(0.44, gap) - delta ** 2 * 0.12 - Math.max(0, 0.32 - gap) * 8
          + (reserve ? 0.25 : 0);
        if (score <= best) continue;
        best = score;
        frame = { time, angle: angle + delta, offset: (lo + hi) / 2, points: reserve ? full : points };
      }
      angle = frame.angle;
      this.frames.push(frame);
    }
    // Smooth the pass from both directions while keeping the plane between
    // the actual contacts. Repeated front/back runs can share a single corridor.
    for (let pass = 0; pass < 8; pass++) {
      for (let i = 1; i + 1 < this.frames.length; i++) {
        const f = this.frames[i], prev = this.frames[i-1], next = this.frames[i+1];
        const t = (f.time - prev.time) / (next.time - prev.time);
        const desired = MathUtils.lerp(prev.angle, next.angle, t);
        for (const mix of [1, 0.5, 0.25, 0]) {
          const turn = MathUtils.lerp(f.angle, desired, mix);
          const n = this.normal.set(Math.cos(turn), 0, Math.sin(turn));
          const lo = Math.min(...f.points[0].map(p => p.dot(n)));
          const hi = Math.max(...f.points[1].map(p => p.dot(n)));
          if (lo - hi < 0.32 && mix > 0) continue;
          f.angle = turn;
          f.offset = lo - hi < 0.32 ? (lo + hi) / 2
            : MathUtils.clamp(MathUtils.lerp(prev.offset, next.offset, t), hi + 0.16, lo - 0.16);
          break;
        }
      }
    }
    for (const [index, steps] of this.steps.entries()) {
      for (const [leg, step] of steps.entries()) {
        const notes = chart.notes.filter(n => n.player === index + 1 && n.foot === (leg ? 'R' : 'L'));
        const other = chart.notes.filter(n => n.player === index + 1 && n.foot !== (leg ? 'R' : 'L'));
        step.plan(notes, other, preview, pads, t => this.corridorAt(t));
      }
    }
  }

  private corridorAt(time: number): Plane {
    const i = upperBound(this.frames, time, f => f.time);
    const start = this.frames[Math.max(0, i - 1)];
    const end = this.frames[i] ?? start;
    const phase = start === end ? 0 : MathUtils.smoothstep(time, Math.max(start.time, end.time - 0.55), end.time);
    const angle = MathUtils.lerp(start.angle, end.angle, phase);
    this.normal.set(Math.cos(angle), 0, Math.sin(angle));
    return this.corridor.set(this.normal, -MathUtils.lerp(start.offset, end.offset, phase));
  }

  apply(time: number, a: BodyPose, b: BodyPose): void {
    a.boundary!.copy(this.corridorAt(time));
    b.boundary!.copy(a.boundary!).negate();
    for (const [index, pose] of [a, b].entries()) {
      const plane = pose.boundary!;
      const [left, right] = this.steps[index];
      // Keep the swing compact while passing the other dancer. Retain full
      // lift for a crossover above one's own supporting foot.
      const space = MathUtils.smoothstep(pose.leftFoot.distanceTo(pose.rightFoot), 0.16, 0.32);
      for (const foot of [pose.leftFoot, pose.rightFoot]) {
        const close = 1 - MathUtils.smoothstep(plane.distanceToPoint(foot), 0.22, 0.48);
        foot.y -= (foot.y - this.floor) * 0.46 * close * space;
        const controller = this.controllers[index];
        if (foot === pose.leftFoot) left.move(foot, time, plane, 1, controller.clearanceLeft);
        else right.move(foot, time, plane, 1, controller.clearanceRight);
      }
      // Average the safe route in chart time, so the torso starts moving
      // before a pass and keeps its momentum through a rapid hold release.
      // The feet still obey the instantaneous boundary and original timing.
      const side = index === 0 ? 1 : -1;
      const controller = this.controllers[index];
      const center = this.center.set(0, 0, 0);
      for (const { index: sample, offset, weight } of windowSamples) {
        const t = time + offset;
        const corridor = this.corridorAt(t);
        const target = controller.stanceAt(t, this.target, left.point, right.point);
        if (Math.abs(sample) <= 2) {
          left.sample(corridor, side, t, sample, controller.aheadClearanceLeft);
          right.sample(corridor, side, t, sample, controller.aheadClearanceRight);
        }
        const distance = side * corridor.distanceToPoint(target);
        target.addScaledVector(corridor.normal, side * Math.max(0, 0.38 - distance));
        center.addScaledVector(target, weight);
      }
      left.lift(pose.leftFoot, this.floor, controller.clearanceLeft, controller.tuning.lift);
      right.lift(pose.rightFoot, this.floor, controller.clearanceRight, controller.tuning.lift);
      const hip = pose.hip;
      hip.x = MathUtils.lerp(hip.x, center.x / totalWeight, 0.88);
      hip.z = MathUtils.lerp(hip.z, center.z / totalWeight, 0.88);
      pose.waistRoll *= 0.45;
      pose.chestRoll *= 0.45;
      pose.armSway *= 0.55;
    }
    // Preserve shoulder clearance about the pair's shared center. Reprojecting
    // each hip onto the foot plane would reintroduce every abrupt plane shift.
    const separation = this.center.subVectors(a.hip, b.hip).setY(0);
    const gap = separation.length();
    if (gap < 0.70) {
      if (gap < 1e-6) separation.copy(a.boundary!.normal);
      separation.setLength((0.70 - gap) / 2);
      a.hip.add(separation);
      b.hip.sub(separation);
    }
    // Hands follow the torso corridor, not the faster shoe-level divider.
    const midpoint = this.target.lerpVectors(a.hip, b.hip, 0.5);
    a.armBoundary ??= new Plane();
    b.armBoundary ??= new Plane();
    a.armBoundary.setFromNormalAndCoplanarPoint(separation.normalize(), midpoint);
    b.armBoundary.copy(a.armBoundary).negate();
  }
}
