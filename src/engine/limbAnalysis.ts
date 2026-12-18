import { isE5Bracket, isE5OuterBracket, isPiuBracket } from './brackets';
import type { Preview } from '../scene/layout';
import type { Chart, Foot, Note } from './chart';

const piuBrackets = new Set<number>();
const e5Brackets = new Set<number>();
const e5OuterBrackets = new Set<number>();
for (let a = 0; a < 10; a++) {
  for (let b = a + 1; b < 10; b++) {
    const pair = (1 << a) | (1 << b);
    if (isPiuBracket(a, b)) piuBrackets.add(pair);
    if (isE5Bracket(a, b)) e5Brackets.add(pair);
    if (isE5OuterBracket(a, b)) e5OuterBrackets.add(pair);
  }
}

const count = new Uint8Array(1 << 10);
for (let mask = 1; mask < count.length; mask++) count[mask] = count[mask >> 1] + (mask & 1);
type Partition = [left: number, right: number];

function buildPartitions(brackets: Set<number>): Partition[][] {
  return Array.from({ length: count.length }, (_, occupied) => {
    const output: Partition[] = [];
    if (count[occupied] > 4) return output;
    for (let right = occupied;; right = (right - 1) & occupied) {
      const left = occupied ^ right;
      if ((count[left] < 2 || brackets.has(left)) && (count[right] < 2 || brackets.has(right))) output.push([left, right]);
      if (!right) return output;
    }
  });
}

const partitions = { piu: buildPartitions(piuBrackets), e5: buildPartitions(e5Brackets) };

interface Events {
  starts: number[];
  ends: number[];
}

interface Row {
  time: number;
  notes: number[];
  press: number;
  heads: number;
  tails: number;
  held: number;
}

export interface LimbObservations {
  points: Float32Array;
  notePoints: Int32Array;
  rows: Row[];
}

function makeRows(notes: Note[]): Row[] {
  const events = new Map<number, Events>();
  function eventsAt(time: number): Events {
    const row = events.get(time);
    if (row) return row;
    const created = { starts: [], ends: [] };
    events.set(time, created);
    return created;
  }
  for (const [index, note] of notes.entries()) {
    eventsAt(note.time).starts.push(index);
    if (note.type === 'hold') eventsAt(note.endTime).ends.push(note.pad);
  }

  const contacts = new Uint32Array(10);
  let active = 0;
  const rows: Row[] = [];
  const ordered = [...events].sort(([a], [b]) => a - b);
  const zero = ordered[0]?.[0] ?? 0;
  for (const [time, { starts, ends }] of ordered) {
    let tails = 0;
    for (const pad of ends) {
      if (--contacts[pad] === 0) {
        const bit = 1 << pad;
        active &= ~bit;
        tails |= bit;
      }
    }
    const held = active;
    let press = 0;
    let heads = 0;
    for (const index of starts) {
      const note = notes[index];
      const bit = 1 << note.pad;
      press |= bit;
      if (note.type !== 'hold') continue;
      heads |= bit;
      active |= bit;
      contacts[note.pad]++;
    }
    tails &= ~press;
    if (press || tails) rows.push({ time: Math.round((time - zero) * 1e8) / 1e8, notes: starts, press, heads, tails, held });
  }
  return rows;
}

// Keep the v4 training layout: one observation per downpress, with eight neighbours on either side.
export function observeLimbs(chart: Chart): LimbObservations {
  const rows = makeRows(chart.notes);
  const lanes = chart.mode === 'single' ? 5 : 10;
  const width = 10 + lanes;
  const valueCount = rows.reduce((total, row) => total + count[row.press], 0);
  const points = new Float32Array(valueCount * width);
  const notePoints = new Int32Array(chart.notes.length);
  const lastUse = new Float64Array(lanes).fill(NaN);
  const nextPress = new Array<Row | undefined>(rows.length);
  let next: Row | undefined;
  for (let i = rows.length - 1; i >= 0; i--) {
    nextPress[i] = next;
    if (rows[i].press) next = rows[i];
  }
  const repeats = (a: Row, b?: Row) => Boolean(b && a.press === b.press && a.tails === b.tails);
  let previousPress: Row | undefined;
  let pointIndex = 0;
  const codes = new Uint8Array(lanes);
  const lanePoints = new Int32Array(lanes);
  for (const [i, row] of rows.entries()) {
    const previous = rows[i - 1];
    const { press, heads, tails, held, time } = row;
    const holdsOrTails = tails | (held & ~press);
    const occupied = press | holdsOrTails;
    const bracketable = count[occupied] === 2 ? piuBrackets.has(occupied)
      : count[occupied] > 2 && partitions.piu[occupied].length > 0;
    for (let lane = 0; lane < lanes; lane++) {
      const bit = 1 << lane;
      codes[lane] = heads & bit ? 2 : press & bit ? 1 : tails & bit ? 3 : held & bit ? 4 : 0;
    }
    for (let lane = 0; lane < lanes; lane++) {
      const bit = 1 << lane;
      if (press & bit) {
        const at = pointIndex * width;
        points.set([
          lane, codes[lane], Number(holdsOrTails !== 0), Number(previous?.press === 0 && previous.tails === bit),
          Number.isNaN(lastUse[lane]) ? -1 : time - lastUse[lane], previousPress ? time - previousPress.time : -1,
          count[press], Number(bracketable), Number(repeats(row, previousPress)), Number(repeats(row, nextPress[i])),
        ], at);
        points.set(codes, at + 10);
        lanePoints[lane] = pointIndex++;
      }
      if ((press | tails) & bit) lastUse[lane] = time;
    }
    for (const index of row.notes) notePoints[index] = lanePoints[chart.notes[index].pad];
    if (press) previousPress = row;
  }
  return { points, notePoints, rows };
}

interface Path {
  parent?: Path;
  leftHeld: number;
  rightHeld: number;
  right: number;
  unresolved: number;
  cost: number;
}

function better(a: Path, b: Path): boolean {
  if (a.unresolved !== b.unresolved) return a.unresolved < b.unresolved;
  return a.cost < b.cost - 1e-12;
}

export function decodeLimbs(chart: Chart, observation: LimbObservations, logits: Float64Array,
  preview: Preview, locks: readonly (Foot | null)[], piuFeet?: string): Foot[] {
  const { rows, notePoints } = observation;
  let states = new Map<number, Path>([[0, { leftHeld: 0, rightHeld: 0, right: 0, unresolved: 0, cost: 0 }]]);
  for (const row of rows) {
    const { held, press, heads } = row;
    let fixedL = 0;
    let fixedR = 0;
    let likelyR = 0;
    for (const index of row.notes) {
      const bit = 1 << chart.notes[index].pad;
      if (locks[index] === 'L') fixedL |= bit;
      if (locks[index] === 'R') fixedR |= bit;
      if (logits[notePoints[index]] >= 0) likelyR |= bit;
    }
    const choices = partitions[preview][press | held].filter(([left, right]) => !(fixedL & right) && !(fixedR & left));
    const costFor = (right: number) => row.notes.reduce((cost, index) => {
      // A row's constant likelihood term cancels out across partitions.
      const logit = Math.max(-13.8155, Math.min(13.8155, logits[notePoints[index]]));
      return cost + ((right >> chart.notes[index].pad) & 1 ? -logit : 0);
    }, 0);
    const costs = choices.map(([, right]) => costFor(right));
    const next = new Map<number, Path>();
    const add = (parent: Path, left: number, right: number, unresolved: boolean, cost: number) => {
      const heldAfter = held | heads;
      // SM/E5 rows do not label jumps. Give possible E5 brackets a prior without overriding strong opposite-foot evidence.
      const bracketBonus = !piuFeet && preview === 'e5' && !unresolved
        ? 2.7 * (Number(Boolean(left & press) && e5OuterBrackets.has(left)) + Number(Boolean(right & press) && e5OuterBrackets.has(right))) : 0;
      const candidate: Path = {
        parent, leftHeld: left & heldAfter, rightHeld: right & heldAfter, right,
        unresolved: parent.unresolved + Number(unresolved),
        cost: parent.cost + cost - bracketBonus,
      };
      const key = candidate.leftHeld | (candidate.rightHeld << 10);
      const other = next.get(key);
      if (!other || better(candidate, other)) next.set(key, candidate);
    };
    for (const state of states.values()) {
      const leftHeld = state.leftHeld & held;
      const rightHeld = state.rightHeld & held;
      let resolved = false;
      for (const [i, [left, right]] of choices.entries()) {
        if ((left & leftHeld) !== leftHeld || (right & rightHeld) !== rightHeld) continue;
        add(state, left, right, false, costs[i]);
        resolved = true;
      }
      if (!resolved) {
        // Keep chart data and explicit choices even when two feet cannot cover this row.
        const right = (rightHeld | (press & likelyR & ~leftHeld & ~fixedL) | (fixedR & ~leftHeld)) & (press | held);
        add(state, (press | held) & ~right, right, true, costFor(right));
      }
    }
    states = next;
  }
  let best: Path | undefined;
  for (const state of states.values()) if (!best || better(state, best)) best = state;
  const feet = chart.notes.map(note => note.foot);
  for (let i = rows.length - 1; i >= 0 && best; i--, best = best.parent) {
    // Only an isolated tap with neither foot occupied can change sides without
    // altering the decoded path of a hold or a bracket. Coordinates are in panel order.
    const row = rows[i];
    const freeTap = piuFeet && !row.held && !row.heads && row.notes.length === 1;
    for (const index of row.notes) {
      const foot = freeTap ? piuFeet[notePoints[index]] : undefined;
      feet[index] = locks[index] ?? (foot === 'L' || foot === 'R' ? foot
        : best.right & (1 << chart.notes[index].pad) ? 'R' : 'L');
    }
  }
  return feet;
}
