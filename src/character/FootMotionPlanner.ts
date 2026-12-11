import { Vector3 } from 'three';
import { bracketPair } from '../engine/brackets';
import { upperBound } from '../engine/chart';
import type { Chart, Foot, Note } from '../engine/chart';
import { footContacts } from '../engine/footContacts';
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
}

export interface FootSample {
  point: Vector3;
  stance: Vector3;
  travelYaw: number;
  support: number;
  impact: number;
  yaw?: number;
  bracket: number;
}

const smooth = (t: number): number => t * t * (3 - 2 * t);
const turn = (a: number, b: number, mix: number): number => a + Math.atan2(Math.sin(b - a), Math.cos(b - a)) * mix;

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

function contactSteps(notes: Note[], chart: Chart, foot: Foot, preview: Preview, idle: Vector3, centerScale: number): Step[] {
  const pads = (preview === 'piu' ? PAD_POSITIONS : E5_PADS)[chart.mode];
  const landings = pads.map((_, index) => landingOutline(preview, chart.mode, index, 0.054, centerScale));
  const edges = pads.map((_, index) => landingOutline(preview, chart.mode, index, 0.026, centerScale));
  const place = (from: Vector3, pad: number, pair?: [number, number]): Placement => {
    if (!pair) {
      const point = nearestOnPanel(from, landings[pad], pads[pad].y);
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
  const steps: Step[] = [];
  for (const event of footContacts(notes, preview)) {
    const { time, release, pivot, held, settling } = event;
    const previous = steps.at(-1);
    const contact = place(previous?.rest.point ?? idle, event.pads[0], event.pair);
    const rest = held.length ? place(contact.point, held[0], bracketPair(held, preview)) : contact;
    if (settling && previous) {
      // One panel of a held bracket released. Keep the other panel supported while unwinding.
      if (previous.rest.point.equals(rest.point) && previous.rest.yaw === rest.yaw) continue;
      steps.push({ ...previous.rest, land: time, release, rest, settleAt: time, settling });
    } else {
      const settleAt = release > time && !contact.point.equals(rest.point)
        ? Math.min(time + 0.05, (time + release) / 2) : Infinity;
      steps.push({ ...contact, land: time, release, rest, settleAt, pivot });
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
    const plan = (foot: Foot) => contactSteps(chart.notes.filter(note => note.foot === foot), chart, foot, preview, this.idle[foot], centerScale);
    this.steps = { L: plan('L'), R: plan('R') };
  }

  sample(foot: Foot, time: number, lift: number, out: FootSample): void {
    const steps = this.steps[foot];
    const index = upperBound(steps, time, step => step.land);
    const prev = steps[index - 1];
    const next = steps[index];
    out.point.copy(prev?.point ?? this.idle[foot]);
    out.stance.copy(prev?.stance ?? this.idle[foot]);
    out.travelYaw = 0;
    const defaultYaw = this.preview === 'e5' ? 0 : undefined;
    out.yaw = prev?.yaw ?? defaultYaw;
    out.bracket = Number(prev?.yaw !== undefined);
    if (prev && time > prev.settleAt) {
      const settleEnd = Math.min(prev.release, prev.settleAt + 0.09);
      const mix = smooth(Math.min(1, (time - prev.settleAt) / (settleEnd - prev.settleAt)));
      out.point.lerp(prev.rest.point, mix);
      out.stance.lerp(prev.rest.stance, mix);
      if (out.yaw !== undefined) out.yaw = turn(out.yaw, prev.rest.yaw ?? 0, mix);
      out.bracket += (Number(prev.rest.yaw !== undefined) - out.bracket) * mix;
      if (mix === 1) out.yaw = prev.rest.yaw ?? defaultYaw;
    }
    out.support = 1;
    const since = time - (prev && !prev.settling ? prev.land : -Infinity);
    out.impact = since <= 0.20 ? Math.sin(Math.PI * Math.min(1, since / 0.2) ** 0.65) : 0;
    const pivot = Boolean(next?.pivot && prev && time < prev.release);
    if (!next || (prev && time < prev.release && !pivot)) return;

    const distance = out.point.distanceTo(next.point);
    const interval = prev ? next.land - prev.land : Infinity;
    const followsTap = prev && !prev.settling && prev.release === prev.land;
    const repeatLift = followsTap ? (interval <= 0.68 ? 0.38 : distance < 0.025 ? 0.25 : 0) : 0;
    const lead = pivot ? 0.12 : Math.min(0.32, 0.13 + distance * 0.31);
    const release = pivot ? prev!.land : followsTap ? prev.land + Math.min(0.034, interval * 0.24) : prev?.release ?? -Infinity;
    const depart = Math.min(next.land - 0.0001, Math.max(next.land - lead, release));
    if (time < depart) return;

    const phase = (time - depart) / (next.land - depart);
    const mix = smooth(phase);
    const verticalArc = Math.sin(phase * Math.PI);
    if (this.preview === 'e5' && !pivot) {
      const travelX = next.stance.x - out.stance.x;
      const travelZ = next.stance.z - out.stance.z;
      out.travelYaw = -Math.atan2(travelX, 0.24 + Math.abs(travelZ)) * verticalArc;
    }
    out.stance.lerp(next.stance, mix);
    out.point.lerp(next.point, mix);
    if (out.yaw !== undefined || next.yaw !== undefined) out.yaw = turn(out.yaw ?? 0, next.yaw ?? 0, mix);
    out.bracket += (Number(next.yaw !== undefined) - out.bracket) * mix;
    if (pivot) return;
    const stride = Math.max(repeatLift, Math.min(1.15, distance * 2.7));
    out.point.y += lift * stride * verticalArc ** 1.5;
    out.support = 1 - verticalArc * Math.min(0.88, stride);
  }
}
