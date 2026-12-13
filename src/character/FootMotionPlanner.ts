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
  pair?: readonly [number, number];
  fixedYaw?: number;
  land: number;
  release: number;
  rest: Placement;
  settleAt: number;
  pivot?: boolean;
  settling?: boolean;
  staggered?: StaggeredBracket;
  panel?: readonly PadVertex[];
  detour?: Vector3;
  reversedExit?: boolean;
  swingStart?: number;
}

export interface FootSample {
  fixedYaw?: number;
  yawWeight?: number;
  point: Vector3;
  stance: Vector3;
  travelYaw: number;
  thighSwing: number;
  support: number;
  free?: number;
  impact: number;
  resting: number;
  yaw?: number;
  bracket: number;
}

function blankSample(): FootSample {
  return { point: new Vector3(), stance: new Vector3(), travelYaw: 0, thighSwing: 0, support: 1, impact: 0, resting: 0, bracket: 0 };
}

const smooth = (t: number): number => t * t * (3 - 2 * t);
const turn = (a: number, b: number, mix: number): number => a + Math.atan2(Math.sin(b - a), Math.cos(b - a)) * mix;
const stepLead = (distance: number): number => Math.min(0.32, 0.13 + distance * 0.31);
const lateralAdvance = (distance: number): number => distance * Math.min(1, Math.abs(distance) / 0.38) * 0.48;

export function supportingYaw(width: number, depth: number): number {
  return Math.atan2(-depth, 0.22 + Math.max(0, width) * 0.6);
}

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

// Reserve a side of the centre panel before a diagonal crosses it.
// Offsets from each deck's centre are ±1 for front, ±2 for rear.
function diagonalSupport(foot: Foot, event: FootContact, before: FootContact | undefined,
  after: FootContact | undefined, preview: Preview, prior?: FootContact): number | undefined {
  const center = event.pads[0];
  if (center % 5 !== 2 || !before || !after) return;
  if ([before, event, after].some(c => c.pads.length !== 1 || c.pair || c.pivot || c.settling || c.release !== c.time)) return;
  if (before.time >= event.time || after.time <= event.time
    || event.time - before.time > 0.32 || after.time - event.time > 0.32) return;
  const side = foot === 'R' ? 1 : -1;
  const from = (before.pads[0] - center) * side;
  const to = (after.pads[0] - center) * side;
  if (from === -1 && to === 2) return center + side;
  if (preview !== 'e5') return;
  if (from === -2 && to === 1) return center + 2 * side;
  // Unwind a full cross by keeping the centre foot behind the passing foot.
  if (from === 1 && to === -2 && prior?.pads[0] === center - 2 * side) return center + 2 * side;
}

function shiftContact(step: Placement, target: Vector3): void {
  // E5 stance blends 34% contact and 66% pad centre. PIU shares the contact vector.
  if (step.stance !== step.point) step.stance.addScaledVector(target.clone().sub(step.point), 0.34);
  step.point.copy(target);
}

function contactSteps(chart: Chart, preview: Preview, idle: Record<Foot, Vector3>, centerScale: number, coop: boolean): Record<Foot, Step[]> {
  const pads = (preview === 'piu' ? PAD_POSITIONS : E5_PADS)[chart.mode];
  const landings = pads.map((_, index) => landingOutline(preview, chart.mode, index, 0.054, centerScale));
  const edges = pads.map((_, index) => landingOutline(preview, chart.mode, index, 0.026, centerScale));
  const place = (foot: Foot, from: Vector3, pad: number, pair?: [number, number], support?: Vector3, anchored = false): Placement => {
    if (!pair) {
      const point = nearestOnPanel(from, landings[pad], pads[pad].y);
      // Keep long support holds centred while the partner passes nearby.
      // A stable inset on shorter steps reduces the reach at wide landings.
      if (chart.routine) point.copy(pads[pad]).lerp(pads[pad < 5 ? 2 : 7], anchored ? 0 : 0.18);
      else if (coop && point.distanceToSquared(from) > 0.0001) point.lerp(pads[pad], 0.86);
      if (support && !chart.routine) spaceLanding(point, pads[pad], landings[pad], support, foot);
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
  const reserved = new Map<Step, Vector3>();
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
    const anchored = release - time >= 0.65;
    const contact = place(foot, previous?.rest.point ?? idle[foot], event.pads[0], event.pair, support, anchored);
    const pad = event.pads[0];
    const prior = events[foot][processed[foot] - 2];
    const before = events[other][processed[other] - 1];
    const after = events[other][processed[other]];
    const tap = !event.pair && !pivot && !settling && release === time;
    const repeated = preview === 'e5' && tap && [before, after].some(c =>
      c && !c.pair && c.pads[0] === pad && Math.abs(c.time - time) < 0.18);
    if (repeated) {
      // The small diamond needs the wider contact area also used for brackets.
      const aim = pads[pad].clone();
      aim.x += foot === 'L' ? -0.11 : 0.11;
      contact.point.copy(nearestOnPanel(aim, edges[pad], aim.y));
      contact.stance.copy(contact.point);
    } else if (preview === 'e5' && event.pair && !pivot && !held.length) {
      // Offset along the seam so both pads stay under the same shoe.
      const [a, b] = event.pair;
      const shared = [before, after].some(c => {
        if (!c || c.pivot || c.held.length || Math.abs(c.time - time) >= 0.22) return false;
        return c.pair ? c.pair[0] === a && c.pair[1] === b : c.pads[0] === a || c.pads[0] === b;
      });
      if (shared) {
        const tangent = new Vector3(pads[b].z - pads[a].z, 0, pads[a].x - pads[b].x).normalize();
        if (tangent.x < 0 || (tangent.x === 0 && tangent.z < 0)) tangent.negate();
        const offset = (foot === 'L' ? -1 : 1) * 0.10 * Math.min(1, centerScale);
        contact.point.addScaledVector(tangent, offset);
        contact.stance.addScaledVector(tangent, offset);
      }
    } else if (preview === 'e5' && tap && before && prior && time - prior.time < 0.42
      && diagonalSupport(other, before, prior, event, preview) !== undefined) {
      // A fast crossing needs depth, not a long sideways reach past the other shin.
      const aim = pads[pad].clone().setX(pads[before.pads[0]].x + (foot === 'L' ? 0.08 : -0.08));
      shiftContact(contact, nearestOnPanel(aim, landings[pad], contact.point.y));
    }
    if (event.staggered) {
      // Rock toward the key being struck while keeping the shoe aligned over both pads.
      const pressure = pads[event.pads[0]].clone().sub(contact.point).normalize().multiplyScalar(0.016);
      contact.point.add(pressure);
      if (contact.stance !== contact.point) contact.stance.addScaledVector(pressure, 0.4);
    }
    const repeatedPair = event.pair && next?.pair?.[0] === event.pair[0] && next.pair[1] === event.pair[1]
      && next.pivot && next.time - time <= 0.18;
    const keepPair = event.pair && (repeatedPair || release - time <= 0.11);
    const rest = held.length && !keepPair ? place(foot, contact.point, held[0], bracketPair(held, preview), undefined, anchored) : contact;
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
      const panel = !repeated && tap ? landings[pad] : undefined;
      const step = { ...contact, panel, pair: event.pair, land: time, release, rest, settleAt, pivot, staggered: event.staggered };
      steps[foot].push(step);
      const corner = diagonalSupport(foot, event, before, after, preview, prior);
      if (panel && corner !== undefined) reserved.set(step, nearestOnPanel(pads[corner], panel, contact.point.y));
    }
  }
  // Apply after ordinary contacts are placed so later holds keep their original anchor.
  for (const [step, target] of reserved) {
    shiftContact(step, target);
    step.panel = undefined; // Keep the clearance during the general spacing pass.
  }
  return steps;
}

export class FootMotionPlanner {
  private readonly steps: Record<Foot, Step[]>;
  private readonly idle: Record<Foot, Vector3>;

  private readonly routine: boolean;
  constructor(chart: Chart, private readonly preview: Preview = 'piu', centerScale = 1, private readonly coop = false) {
    this.routine = !!chart.routine;
    const pads = (preview === 'piu' ? PAD_POSITIONS : E5_PADS)[chart.mode];
    this.idle = { L: pads[chart.mode === 'single' ? 0 : 4], R: pads[chart.mode === 'single' ? 4 : 5] };
    if (chart.routine) {
      const center = pads[chart.notes[0]?.player === 2 ? 7 : 2];
      this.idle = { L: center.clone().setX(center.x - 0.18), R: center.clone().setX(center.x + 0.18) };
    }
    if (preview === 'e5') {
      // Start between the rear and front keys, leaving the initial bracket clear.
      this.idle.L = this.idle.L.clone().setZ(0);
      this.idle.R = this.idle.R.clone().setZ(0);
    }
    this.steps = contactSteps(chart, preview, this.idle, centerScale, coop);
    this.planDetours();
    if (!chart.routine) {
      if (preview === 'piu') this.refineCrossings();
      this.spacePasses();
    }
    if (chart.mode === 'double') this.alignHorizontalBrackets();
    if (preview === 'e5') this.alignRepeatedBrackets();
  }

  // Choose one toe direction for the entire run, independent of playback
  // history. The other foot can change sides several times during a run.
  private alignRepeatedBrackets(): void {
    const left = blankSample();
    const right = blankSample();
    for (const foot of ['L', 'R'] as const) {
      const steps = this.steps[foot];
      for (let i = 0; i < steps.length; i++) {
        const first = steps[i];
        const pair = first.pair;
        if (!pair || first.yaw === undefined) continue;
        let end = i;
        while (end + 1 < steps.length) {
          const next = steps[end + 1];
          if (next.pair?.[0] !== pair[0] || next.pair[1] !== pair[1]
            || next.land - steps[end].release > 0.9 || Number.isFinite(steps[end].settleAt)) break;
          end++;
        }
        // A staggered heel-toe roll is a single bracket, not two strikes.
        if (end === i || (first.staggered && first.staggered === steps[end].staggered)) continue;

        // Bound the angle against both extremes of the anticipated stance.
        let low = Infinity;
        let high = -Infinity;
        const duration = steps[end].land - first.land;
        const count = MathUtils.clamp(Math.ceil(duration / 0.05), 1, 20 * (end - i));
        for (let k = 0; k <= count; k++) {
          const time = first.land + duration * k / count;
          this.sample('L', time, 0, left);
          this.sample('R', time, 0, right);
          const width = right.stance.x - left.stance.x;
          const depth = right.stance.z - left.stance.z;
          const heading = supportingYaw(width, depth);
          low = Math.min(low, heading);
          high = Math.max(high, heading);
        }
        const outward = foot === 'L' ? 1 : -1;
        const middle = (low + high) / 2 + outward * 0.14;
        const axis = first.yaw + Math.round((middle - first.yaw) / Math.PI) * Math.PI;
        const range = Math.max(0, 1.04 - (high - low) / 2);
        const yaw = MathUtils.clamp(axis, middle - range, middle + range);
        for (let j = i; j <= end; j++) steps[j].fixedYaw = yaw;
        i = end;
      }
    }
  }

  // Evaluate the approach and departure together. Keep the nearest contact
  // unless the other shoe needs the same space during a pass.
  private spacePasses(): void {
    // The rail keeps PIU shoes facing forward, so allow more toe clearance.
    const depthScale = this.preview === 'piu' ? 0.85 : 0.90;
    const moving = blankSample();
    const support = blankSample();
    for (const foot of ['L', 'R'] as const) {
      const other = foot === 'L' ? 'R' : 'L';
      const steps = this.steps[foot];
      for (const [index, step] of steps.entries()) {
        const panel = step.panel;
        if (!panel) continue;
        const prev = steps[index - 1];
        const next = steps[index + 1];
        const start = step.swingStart ?? departure(step, prev, step.point.distanceTo(prev?.rest.point ?? this.idle[foot]), false);
        const end = Math.min(step.land + 0.32, next?.land ?? Infinity);
        const leave = next ? next.swingStart ?? departure(next, step, next.point.distanceTo(step.point), false) : Infinity;
        const samples = Math.max(1, Math.ceil((end - start) / 0.016));
        const path: { x: number; z: number; weight: number }[] = [];
        let risk = false;
        for (let k = 0; k <= samples; k++) {
          const t = MathUtils.lerp(start, end, k / samples);
          this.sample(foot, t, 0, moving);
          this.sample(other, t, 0, support);
          const x = moving.point.x - support.point.x;
          const z = (moving.point.z - support.point.z) * depthScale;
          const weight = t < step.land ? MathUtils.smoothstep(t, start, step.land)
            : next && t > leave ? 1 - MathUtils.smoothstep(t, leave, next.land) : 1;
          if (weight > 0.15 && x * x + z * z < 0.22 ** 2) risk = true;
          path.push({ x, z, weight });
        }
        if (!risk) continue;

        // Approximate how a shift of this contact propagates along the eased swing.
        const score = (point: Vector3) => {
          const dx = point.x - step.point.x;
          const dz = (point.z - step.point.z) * depthScale;
          let worst = 0;
          let total = 0;
          for (const { x, z, weight } of path) {
            const gap = Math.sqrt((x + dx * weight) ** 2 + (z + dz * weight) ** 2);
            const loss = Math.max(0, 0.25 - gap);
            worst = Math.max(worst, loss);
            total += loss * loss;
          }
          return worst * worst + total / samples + (dx * dx + dz * dz) * 0.09;
        };
        let best = step.point;
        let cost = score(best);
        for (const radius of [0.05, 0.10, 0.15]) for (let k = 0; k < 12; k++) {
          const angle = k * Math.PI / 6;
          const aim = step.point.clone().add(new Vector3(radius * Math.cos(angle), 0, radius * Math.sin(angle)));
          const candidate = nearestOnPanel(aim, panel, step.point.y);
          const value = score(candidate);
          if (value < cost) {
            best = candidate;
            cost = value;
          }
        }
        shiftContact(step, best);
      }
    }
  }

  // Check both paths together after the initial independent arcs. Avoid winding the
  // feet around one another: a depth swap should pass through an open stance.
  private refineCrossings(): void {
    const moving = blankSample();
    const other = blankSample();
    // Route longer strides first so the short transfers adapt to the wider swing.
    const swings = (['L', 'R'] as const).flatMap(foot => this.steps[foot].map((step, i) => ({
      foot, i, step, distance: this.steps[foot][i - 1]?.rest.point.distanceTo(step.point) ?? 0,
    })));
    swings.sort((a, b) => b.distance - a.distance || a.step.land - b.step.land);
    for (const { foot, i, step, distance } of swings) {
      const prev = this.steps[foot][i - 1];
      if (!prev || step.reversedExit || step.pivot || step.settling || distance < 0.08) continue;
      const start = step.swingStart ?? departure(step, prev, distance, false);
      if (step.land - start < 0.13 && distance < 0.5) continue;
      const path: { delta: Vector3; arc: number }[] = [];
      for (let k = 0; k <= 16; ++k) {
        const t = MathUtils.lerp(start, step.land, k / 16);
        this.sample(foot, t, 0.11, moving);
        this.sample(foot === 'L' ? 'R' : 'L', t, 0.11, other);
        path.push({ delta: moving.point.clone().sub(other.point), arc: Math.sin(Math.PI * k / 16) ** 2 });
      }
      const original = step.detour ?? new Vector3();
      const side = foot === 'L' ? -1 : 1;
      const score = (offset: Vector3) => {
        let worst = 0;
        let before = 0;
        for (const { delta, arc } of path) {
          const x = (delta.x + (offset.x - original.x) * arc) * side;
          const y = delta.y + (offset.y - original.y) * arc;
          const z = delta.z + (offset.z - original.z) * arc;
          const gap = Math.hypot(x, y * 0.55, z);
          worst = Math.max(worst, 0.16 - gap);
          if (x < 0.07 && z * before < 0) worst = Math.max(worst, 0.16 - x);
          before = z;
        }
        return worst + 0.15 * offset.lengthSq();
      };
      let best = score(original);
      if (best < 0.045) continue;
      for (const x of [0, 0.12, 0.24, -0.12, 0.38]) for (const z of [0, 0.14, -0.14, 0.26, -0.26]) {
        const arc = new Vector3(side * x, 0.04, z);
        const cost = score(arc);
        if (cost < Math.min(0.10, best - 0.005)) {
          step.detour = arc;
          best = cost;
        }
      }
    }
  }

  private alignHorizontalBrackets(): void {
    // Horizontal pairs include both deck seams and the E5 front/rear pairs.
    // Choose once at touchdown so a moving support leg cannot flip a planted shoe.
    const support = blankSample();
    for (const foot of ['L', 'R'] as const) {
      const other = foot === 'L' ? 'R' : 'L';
      for (const step of this.steps[foot]) {
        if (step.yaw === undefined || Math.abs(Math.cos(step.yaw)) > 1e-6) continue;
        this.sample(other, step.land, 0, support);
        const depth = (step.point.z - support.point.z) * (foot === 'L' ? 1 : -1);
        // A slight diagonal still spans the seam and reduces the turn between opposite brackets.
        const direction = Math.abs(depth) < 0.04 ? Math.sign(step.yaw) : Math.sign(depth);
        const angle = this.preview === 'e5' && Math.abs(step.point.x) > 0.04 ? Math.PI / 2
          : MathUtils.lerp(0.78, 1.16, MathUtils.smoothstep(Math.abs(depth), 0.30, 0.68));
        const yaw = direction * angle;
        if (step.rest.yaw === step.yaw) step.rest.yaw = yaw;
        step.yaw = yaw;
      }
    }
  }

  private planDetours(): void {
    const offsets: Array<[Step, Vector3, number?]> = [];
    const transferSupports = new Set<Step>();
    const opposite = blankSample();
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
        const reversed = this.planReversedExit(foot, from, step, depart, opposite);
        if (reversed) {
          step.reversedExit = true;
          offsets.push([step, reversed]);
          continue;
        }
        const transfer = this.planStaggeredExit(foot, previous, step, depart, opposite);
        if (transfer) {
          offsets.push([step, transfer.offset, transfer.start]);
          transferSupports.add(transfer.support);
          continue;
        }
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
        // A hold cannot slide away after landing. Leave toe room on approach.
        const clearance = this.preview === 'e5' && step.release > step.land && step.yaw === undefined ? 0.24 : 0.21;
        let nearest = clearance;
        let offset = 0;
        for (const phase of [0.35, 0.65]) {
          this.sample(other, MathUtils.lerp(depart, step.land, phase), 0, opposite);
          const x = MathUtils.lerp(from.x, step.point.x, smooth(phase)) - opposite.point.x;
          const z = MathUtils.lerp(from.z, step.point.z, smooth(phase)) - opposite.point.z;
          const gap = Math.hypot(x, z);
          if (gap >= nearest) continue;
          nearest = gap;
          const side = Math.sign(x * normal.x + z * normal.z) || (foot === 'L' ? -1 : 1);
          offset = side * Math.min(0.13, (clearance - gap) * 1.15);
        }
        if (offset) offsets.push([step, normal.multiplyScalar(offset)]);
      }
    }
    // Estimate all crossings from the same paths before applying the sideways offsets.
    for (const [step, offset, start] of offsets) {
      // A large front pass on the incoming support can occupy the space reserved for the exiting foot.
      if (transferSupports.has(step) && !offset.y && offset.length() > 0.18) continue;
      step.detour = offset;
      step.swingStart = start;
    }
  }

  // The last swing out of a cross can start after the feet have already swapped depth.
  // Keep the exiting leg on its entry side until it has cleared the supporting shin.
  private planReversedExit(foot: Foot, from: Vector3, step: Step, depart: number, opposite: FootSample): Vector3 | undefined {
    const other = foot === 'L' ? 'R' : 'L';
    const outside = foot === 'L' ? -1 : 1;
    if ((step.point.x - from.x) * outside < 0.20 || step.land - depart < 0.15) return;
    this.sample(other, depart, 0, opposite);
    if ((from.x - opposite.point.x) * outside > -0.18) return;
    const aligned = Math.abs(from.z - opposite.point.z) < 0.065 && (from.x - opposite.point.x) * outside < -0.34;
    this.sample(other, step.land, 0, opposite);
    if ((step.point.x - opposite.point.x) * outside < -0.03) return;
    const endDepth = step.point.z - opposite.point.z;

    // Without a rail, reserve the wide sweep for exits with a clear depth change.
    if (Math.abs(endDepth) < (this.preview === 'e5' ? 0.18 : 0.10)) return;
    const moving = blankSample();
    for (let i = 0; i <= 8; i++) {
      const t = depart - i * 0.02;
      this.sample(other, t, 0, opposite);
      this.sample(foot, t, 0, moving);
      if ((moving.point.x - opposite.point.x) * outside > 0) break;
      const depth = (moving.point.z - opposite.point.z) * Math.sign(endDepth);
      if (aligned && depth > 0.08 && (moving.point.x - opposite.point.x) * outside < -0.28) {
        return new Vector3(outside * 0.12, 0.04, Math.sign(endDepth) * 0.14);
      }
      if (depth < -0.12 && (moving.point.x - opposite.point.x) * outside < -0.18) {
        return new Vector3(outside * 0.12, 0.04, -Math.sign(endDepth) * 0.38);
      }
    }
  }

  private planStaggeredExit(foot: Foot, previous: Step | undefined, step: Step, depart: number,
    opposite: FootSample): { offset: Vector3; start: number; support: Step } | undefined {
    if (!previous || previous.release !== previous.land || previous.settling || step.yaw !== undefined) return;
    const other = foot === 'L' ? 'R' : 'L';
    const inside = foot === 'L' ? 1 : -1;
    const from = previous.rest.point;
    const dx = step.point.x - from.x;
    const dz = step.point.z - from.z;
    if (dx * inside > -0.13 || Math.abs(dz) < 0.13) return;

    const steps = this.steps[other];
    const supportIndex = upperBound(steps, depart, contact => contact.land);
    const support = steps[supportIndex];
    if (!support || support.yaw !== undefined || support.settling || support.pivot || support.land > step.land - 0.07) return;
    const width = (from.x - support.point.x) * inside;
    const landingWidth = (step.point.x - support.point.x) * inside;
    if (width < 0.24 || landingWidth < 0.08 || landingWidth > 0.18) return;
    const earlierSupport = steps[supportIndex - 2];
    const lastSupport = steps[supportIndex - 1];
    // Use the wider route for close transfers when the incoming foot is already changing sides.
    if (width < 0.29 && (!earlierSupport || !lastSupport || Math.abs(lastSupport.point.x - earlierSupport.rest.point.x) < 0.06)) return;

    this.sample(other, previous.land, 0, opposite);
    const startDepth = from.z - opposite.point.z;
    const arrivalDepth = step.point.z - support.point.z;
    // The feet swap depth while the arriving support foot stays on the crossed side.
    if ((from.x - opposite.point.x) * inside > 0.22 || Math.abs(startDepth) < 0.09
      || arrivalDepth * Math.sign(startDepth) > -0.19) return;

    // Start the arc earlier so there is time to pass around the outside before landing.
    const tapRecovery = previous.land + Math.min(0.034, (step.land - previous.land) * 0.16);
    const outward = -inside * Math.min(0.24, width * 0.82);
    const closeClearance = 0.04 * (1 - MathUtils.smoothstep(width, 0.27, 0.29));
    const around = Math.sign(startDepth) * (Math.min(0.30, Math.abs(arrivalDepth) + 0.06) + closeClearance);
    return { start: Math.max(tapRecovery, depart - 0.045), offset: new Vector3(outward, 0.16, around), support };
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
    const startWidth = (previous.rest.stance.x - opposite.stance.x) * inside;
    this.sample(other, depart, 0, opposite);
    // The other foot may have moved inward since this foot last landed.
    const departureWidth = (from.x - opposite.point.x) * inside;
    if (Math.abs(startDepth) < 0.12) return;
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
    const wideCross = startWidth >= 0.16 && samples.some(({ x, z }) => x * inside > 0.09 && z * side < -0.045);
    // On overlapping swings the support can move inward after departure, even from an uncrossed pose.
    const crossingClearance = startWidth >= 0.16 ? 0.13 : 0.09;
    const closePass = samples.some(({ x, z }) => x * inside > 0 && z * side < 0 && Math.hypot(x, z) < crossingClearance);
    if (!wideCross && !closePass) return;

    // Clear the support leg on the original depth side before moving across to the new panel.
    // The offset vanishes at both ends of the swing, leaving the two contacts intact.
    const lateralRoom = MathUtils.smoothstep(departureWidth, 0.10, 0.14);
    // The knees bend toward the screen, so a wide exit toward the rear needs more room on the screen side.
    const exitsToRear = wideCross && side < 0 && dz > 0;
    const outwardLimit = exitsToRear ? 0.04 : wideCross ? 0.09 : 0.045 * lateralRoom;
    const outward = -inside * Math.min(outwardLimit, Math.abs(dx) * 0.35);
    const depthLimit = exitsToRear ? 0.24 : wideCross ? 0.20 : 0.135;
    const around = side * Math.min(depthLimit, Math.abs(dz) * (exitsToRear ? 0.92 : 0.67));
    const clearance = exitsToRear ? 0.12 : wideCross ? Math.min(0.08, Math.abs(dz) * 0.30) : MathUtils.lerp(0.12, 0.09, lateralRoom);
    const fits = (offset: Vector3): boolean => samples.every(({ x, y, z, arc }) =>
      Math.hypot(x + offset.x * arc, y + offset.y * arc, z + offset.z * arc) >= 0.11);
    const offset = new Vector3(outward, clearance, around);
    if (fits(offset)) return offset;

    // If the lateral sweep is too close to the other ankle, lift and circle in depth instead.
    offset.set(0, 0.12, side * Math.min(0.12, Math.abs(dz) * 0.67));
    return fits(offset) ? offset : undefined;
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

  // A tapered window counts footfalls, not individual arrows
  // in a bracket. Sampling in chart time also works on seeks and slow playback.
  sparseRelaxation(time: number): number {
    let density = 0;
    let sustained = 0;
    const radius = 1.25;
    let nearestTime = -Infinity;
    let strongest = 0;
    let second = 0;
    for (const foot of ['L', 'R'] as const) {
      const steps = this.steps[foot];
      const start = Math.max(0, upperBound(steps, time - radius, step => step.land) - 1);
      for (let i = start; i < steps.length && steps[i].land < time + radius; i++) {
        const step = steps[i];
        if (step.release > step.land) {
          // A planted foot supplies support even without a second hit. Bridge
          // staggered releases and hand off to the normal idle pose after release.
          const settled = MathUtils.smoothstep(Math.min(time, step.release) - step.land, 0.15, 0.7);
          const fade = MathUtils.smoothstep(time - step.release, 0.5, 0.90);
          sustained = Math.max(sustained, settled * (1 - fade));
        }
        if (step.settling || step.land <= time - radius) continue;
        const weight = 1 - MathUtils.smoothstep(Math.abs(step.land - time), 0, radius);
        density += weight / radius;
        // An isolated hit or jump already has its own idle transition.
        if (step.land === nearestTime) continue;
        if (weight > strongest) {
          second = strongest;
          strongest = weight;
          nearestTime = step.land;
        } else second = Math.max(second, weight);
      }
    }
    const run = MathUtils.smoothstep(second, 0, 0.18);
    return Math.max(run, sustained) * (1 - MathUtils.smoothstep(density, 1.3, 4));
  }

  sample(foot: Foot, time: number, lift: number, out: FootSample): void {
    const steps = this.steps[foot];
    const index = upperBound(steps, time, step => step.land);
    const prev = steps[index - 1];
    const next = steps[index];
    const after = time - (prev?.release ?? -Infinity);
    const before = (next?.land ?? Infinity) - time;
    // A clearance step can only lift between a release and the next contact.
    if (this.coop) out.free = MathUtils.smoothstep(Math.min(after, before), 0, 0.085);
    out.resting = MathUtils.smoothstep(after, 0.23, 0.90) * MathUtils.smoothstep(before, 0.25, 0.62);
    out.point.copy(prev?.point ?? this.idle[foot]);
    out.stance.copy(prev?.stance ?? this.idle[foot]);
    out.travelYaw = 0;
    out.thighSwing = 0;
    out.yaw = prev?.yaw;
    out.fixedYaw = prev?.fixedYaw;
    out.yawWeight = Number(out.fixedYaw !== undefined);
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
      if (out.fixedYaw !== undefined) out.yawWeight = 1 - mix;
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
    let depart = next.swingStart ?? departure(next, prev, distance, pivot);
    // Give a cross-deck transfer more flight time when the chart permits.
    if (this.routine && prev && !pivot && !next.swingStart && distance > 0.68) {
      const lead = Math.min(0.41, 0.32 + (distance - 0.68) * 0.24);
      depart = Math.min(depart, Math.max(prev.release, prev.land + 0.035, next.land - lead));
    }
    // A longer cooperative stride must not steal time from an active hold.
    if (this.coop && prev && !pivot && prev.release > prev.land && next.land > prev.release) {
      depart = Math.max(depart, prev.release);
    }
    if (time < depart) return;

    const phase = (time - depart) / (next.land - depart);
    const mix = smooth(phase);
    const verticalArc = Math.sin(phase * Math.PI);
    let lateralLead = 0;
    if (!pivot) {
      const travelX = next.stance.x - out.stance.x;
      const travelZ = next.stance.z - out.stance.z;
      out.travelYaw = -Math.atan2(travelX, 0.24 + Math.abs(travelZ)) * verticalArc;
      const lateral = next.point.x - out.point.x;
      const swing = MathUtils.clamp(lateral / 0.38, -1, 1);
      out.thighSwing = swing * verticalArc;
      lateralLead = lateralAdvance(lateral) * mix * (1 - mix);
      if (this.routine) lateralLead *= 1 - MathUtils.smoothstep(distance, 0.55, 0.95);
    }
    out.stance.lerp(next.stance, mix);
    out.point.lerp(next.point, mix);
    out.point.x += lateralLead;
    if (!pivot && next.detour) {
      const ease = verticalArc ** 2;
      out.point.addScaledVector(next.detour, ease);
      // Gain depth first, then pass the supporting shin. Both offsets fade at contact.
      if (next.reversedExit && Math.abs(next.detour.z) > 0.2) {
        const skew = (phase - 0.5) * ease;
        out.point.x += (foot === 'L' ? -1 : 1) * skew * 1.05;
        out.point.z -= next.detour.z * skew * 0.8;
      }

      out.stance.addScaledVector(next.detour, ease * 0.55);
    }
    if (this.preview === 'e5') {
      if (next.fixedYaw !== undefined) {
        out.fixedYaw = out.fixedYaw === undefined || !out.yawWeight ? next.fixedYaw : turn(out.fixedYaw, next.fixedYaw, mix);
        // Finish turning before contact, leaving the ankle time to settle
        // even on short swings with angular speed limiting.
        out.yawWeight = MathUtils.lerp(out.yawWeight, 1, MathUtils.smoothstep(phase, 0, 0.75));
      } else out.yawWeight *= 1 - mix;
      out.yaw = out.yaw !== undefined && next.yaw !== undefined ? turn(out.yaw, next.yaw, mix) : out.yaw ?? next.yaw;
    } else if (out.yaw !== undefined || next.yaw !== undefined) {
      out.yaw = turn(out.yaw ?? 0, next.yaw ?? 0, mix);
    }
    out.bracket += (Number(next.yaw !== undefined) - out.bracket) * mix;
    if (pivot) return;
    const shortStep = this.routine && distance > 0.01 ? 0.38 : 0;
    const stride = Math.max(shortStep, repeatLift, Math.min(1.15, distance * 2.7));
    out.point.y += lift * stride * verticalArc ** (this.routine ? 1.2 : 1.5);
    out.support = 1 - verticalArc * Math.min(0.88, stride);
  }
}
