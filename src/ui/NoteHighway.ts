import type { ArcadeLayouts, ArcadeStyle, DancerStudioProfile } from '../scene/arcadeLayout';
import type { Preview } from '../scene/layout';
import { drawPanelArrow, LANE_COLORS, playerColor, PLAYER_COLORS } from '../scene/PanelArrow';
import { beatAt } from '../engine/timing';
import type { ScrollMode } from '../engine/timing';
import { upperBound } from '../engine/chart';
import type { Chart, Foot, Note } from '../engine/chart';
import { footContacts } from '../engine/footContacts';

export const FOOT_COLORS: Record<Foot, string> = { L: '#62e7d6', R: '#ff8ca9' };
export type ArrowPalette = 'keys' | 'feet';

export interface HighwaySettings {
  palette: ArrowPalette;
  scrollMode: ScrollMode;
  scrollRate: number;
  arcadeScrollRate: number;
  arcadeStyle: ArcadeStyle;
  arcadeLayouts: ArcadeLayouts;
  dancerStudioProfile: DancerStudioProfile;
}

interface HighwaySurface {
  width: number;
  height: number;
  receptorY: number;
  maxArrowRadius: number;
  visibleSeconds: number;
}

type Hold = Extract<Note, { type: 'hold' }>;
type Hit = { note: Note; x: number; top: number; bottom: number; radius: number; body?: boolean };
type Lane = { holds: Hold[]; latestEnd: number[] };
type BracketCue = { time: number; end: number; a: number; b: number; aTime: number; bTime: number; foot: Foot; sustained: boolean; player?: 1 | 2 };

export class NoteHighway {
  focusPlayer = false;
  private wheelPixels = 0;
  private pixelsPerUnit = 0;
  private hits?: Hit[];
  private readonly context: CanvasRenderingContext2D;
  private lanes: Lane[] = [];
  private brackets: BracketCue[] = [];
  private bracketEnds: number[] = [];
  constructor(private readonly canvas: HTMLCanvasElement, private chart: Chart,
    private readonly settings: HighwaySettings, private readonly surface?: HighwaySurface,
    private readonly multiview?: 'feet') {
    this.context = canvas.getContext('2d')!;
    this.setChart(chart);
  }

  bindWheel(): void {
    this.canvas.addEventListener('wheel', event => {
      if (event.ctrlKey || event.metaKey || !event.deltaY) return;
      event.preventDefault();
      const unit = event.deltaMode === WheelEvent.DOM_DELTA_PAGE ? this.canvas.clientHeight
        : event.deltaMode === WheelEvent.DOM_DELTA_LINE ? 12 : 0.4;
      this.wheelPixels += event.deltaY * unit;
    }, { passive: false });
  }

  // Merge trackpad events so seeking restarts audio at most once per frame.
  consumeWheel(clock: { time: number; startTime: number; duration: number }): number | undefined {
    const delta = this.wheelPixels;
    this.wheelPixels = 0;
    if (!delta || !this.pixelsPerUnit) return;
    const { time, startTime, duration } = clock;
    const units = delta / this.pixelsPerUnit;
    if (this.settings.scrollMode !== 'bpm') return time + units;
    // Invert the same beat projection used for drawing, including tempo changes and stops.
    const target = beatAt(this.chart, time) + units;
    if (target <= beatAt(this.chart, startTime)) return startTime;
    if (target >= beatAt(this.chart, duration)) return duration;
    let low = startTime, high = duration;
    for (let i = 0; i < 32; i++) {
      const mid = (low + high) / 2;
      if (beatAt(this.chart, mid) < target) low = mid;
      else high = mid;
    }
    return (low + high) / 2;
  }

  bindQuickEdit(button: HTMLButtonElement, edit: (index: number, foot: Foot) => void): void {
    button.addEventListener('click', () => {
      this.hits = this.hits ? undefined : [];
      button.setAttribute('aria-pressed', String(!!this.hits));
      button.blur();
    });
    this.canvas.addEventListener('contextmenu', event => {
      if (this.hits) event.preventDefault();
    });
    // Pick from the last painted frame before the chart can scroll under the pointer.
    this.canvas.addEventListener('pointerdown', event => {
      if (!this.hits || (event.button !== 0 && event.button !== 2)) return;
      event.preventDefault();
      let selected: Note | undefined;
      let distance = Infinity;
      for (const { note, x, top, bottom, radius, body } of this.hits) {
        if (Math.abs(event.offsetX - x) > radius || event.offsetY < top || event.offsetY > bottom) continue;
        // Prefer arrow heads over hold bodies, then the closest row in dense runs.
        const d = body ? Infinity : Math.abs(event.offsetY - (top + bottom) / 2);
        if (d <= distance) {
          selected = note;
          distance = d;
        }
      }
      if (selected) edit(this.chart.notes.indexOf(selected), event.button === 0 ? 'L' : 'R');
    });
  }

  setChart(chart: Chart, preview: Preview = 'piu'): void {
    if (this.hits) this.hits.length = 0;
    this.chart = chart;
    this.lanes = Array.from({ length: chart.mode === 'single' ? 5 : 10 }, () => ({ holds: [], latestEnd: [] }));
    for (const note of chart.notes) {
      if (note.type !== 'hold') continue;
      const lane = this.lanes[note.pad];
      lane.holds.push(note);
      lane.latestEnd.push(Math.max(note.endTime, lane.latestEnd.at(-1) ?? -Infinity));
    }
    this.brackets = [];
    const parts = chart.routine ? [1, 2].map(p => chart.notes.filter(n => n.player === p))
      : chart.coop && chart.mode === 'double'
      ? [chart.notes.filter(n => n.pad < 5), chart.notes.filter(n => n.pad >= 5)] : [chart.notes];
    for (const part of parts) for (const foot of ['L', 'R'] as const) {
      let previous: BracketCue | undefined;
      for (const event of footContacts(part.filter(note => note.foot === foot), preview)) {
        if (previous && (previous.a !== event.pair?.[0] || previous.b !== event.pair?.[1]
          || (event.staggered && event.time === event.staggered.firstTime))) {
          previous.end = Math.min(previous.end, event.time);
        }
        if (!event.pair || event.pairEnd === undefined) continue;
        const [a, b] = event.pair;
        const roll = event.staggered;
        if (roll && event.time === roll.secondTime) continue;
        const sustained = event.held.includes(a) && event.held.includes(b);
        if (sustained && previous?.sustained && previous.a === a && previous.b === b && event.time <= previous.end) {
          previous.end = Math.max(previous.end, event.pairEnd);
        } else {
          const aTime = roll && roll.firstPad !== a ? roll.secondTime : event.time;
          const bTime = roll && roll.firstPad !== b ? roll.secondTime : event.time;
          previous = { time: event.time, end: event.pairEnd, a, b, aTime, bTime, foot, sustained, player: part[0]?.player };
          this.brackets.push(previous);
        }
      }
    }
    this.brackets.sort((a, b) => a.time - b.time);
    let end = -Infinity;
    this.bracketEnds = this.brackets.map(bracket => end = Math.max(end, bracket.end));
  }

  render(time: number, active: readonly boolean[]): void {
    if (this.hits) this.hits.length = 0;
    const width = this.surface?.width ?? this.canvas.clientWidth;
    const height = this.surface?.height ?? this.canvas.clientHeight;
    if (!width || !height) return;
    const dpr = this.surface ? 1 : Math.min(2, window.devicePixelRatio || 1);
    const pixelWidth = Math.round(width * dpr);
    const pixelHeight = Math.round(height * dpr);
    if (this.canvas.width !== pixelWidth || this.canvas.height !== pixelHeight) {
      this.canvas.width = pixelWidth;
      this.canvas.height = pixelHeight;
    }
    const ctx = this.context;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);
    const lanes = this.lanes.length;
    const lane = (width - 16) / lanes;
    const size = Math.min(this.surface?.maxArrowRadius ?? 16, lane * 0.34);
    const keyColors = !this.focusPlayer && !this.multiview && this.settings.palette === 'keys';
    const coop = this.chart.coop;
    const laneColor = (pad: number) => LANE_COLORS[pad % 5];
    const noteColor = (note: Note) => coop ? (note.player ? PLAYER_COLORS[note.player - 1] : playerColor(note.pad))
      : keyColors ? laneColor(note.pad) : FOOT_COLORS[note.foot];
    const light = this.canvas.dataset.theme === 'light';
    const accents = light ? { L: '#007c70', R: '#ba245a' } : FOOT_COLORS;
    const receptor = this.surface?.receptorY ?? (this.multiview ? size + 14 : 44);
    const center = (pad: number) => 8 + (pad + 0.5) * lane;
    const scrollDistance = height - receptor;
    const scale = this.surface
      ? scrollDistance / this.surface.visibleSeconds * this.settings.arcadeScrollRate
      : Math.min(scrollDistance / 2.15, 145) * this.settings.scrollRate;
    // At 140 BPM both modes match the demo. Project both endpoints so a
    // future tempo change never makes notes jump when crossing the receptor.
    const follow = this.settings.scrollMode === 'bpm';
    const positionAt = follow ? (t: number) => beatAt(this.chart, t) : (t: number) => t;
    const pixels = follow ? scale * 60 / 140 : scale;
    this.pixelsPerUnit = pixels;
    const origin = positionAt(time);
    const visible = scrollDistance / pixels;
    const y = (t: number) => receptor + (positionAt(t) - origin) * pixels;

    for (let i = 0; i < lanes; i++) {
      ctx.fillStyle = active[i] ? (keyColors ? laneColor(i) : '#9973ee') + (light ? '44' : '1c')
        : light ? (i % 2 === 0 ? '#4756950f' : '#47569503') : (i % 2 === 0 ? '#c1b4ff0a' : '#c1b4ff04');
      ctx.fillRect(center(i) - lane / 2, 0, lane, height);
      ctx.fillStyle = light ? '#46539029' : '#b5a6ed17';
      ctx.fillRect(center(i) - lane / 2, 0, 1, height);
    }
    if (lanes === 10 && (!this.surface || coop)) {
      ctx.fillStyle = light ? '#50408377' : '#b19ae16b';
      ctx.fillRect(center(5) - lane / 2, 0, 1, height);
    }

    const beat = follow ? 1 : 60 / this.chart.bpm;
    const grid = beat * Math.max(1, Math.ceil(18 / (beat * pixels)));
    const first = Math.ceil(origin / grid) * grid;
    // The small offset also keeps the loop finite for extremely large timestamps.
    for (let i = 0; i < 48 && i * grid <= visible; i++) {
      const at = receptor + (first + i * grid - origin) * pixels;
      ctx.fillStyle = light ? '#4653902e' : '#d2c0ff15';
      ctx.fillRect(8, at, width - 16, 1);
    }

    // At high BPM the pad flash can span several notes. Retire the arrow
    // on the hit frame so the flash never hides the next foot assignment.
    const from = follow ? time : time - 0.104;
    const to = origin + visible + size * 1.4 / pixels;
    for (let pad = 0; pad < lanes; pad++) {
      const { holds, latestEnd } = this.lanes[pad];
      const stop = upperBound(holds, to, note => positionAt(note.time));
      for (let i = upperBound(latestEnd, from, end => end); i < stop; i++) {
        const note = holds[i];
        if (note.endTime < from) continue;
        const top = Math.max(receptor, y(note.time));
        const bottom = Math.min(height + size, y(note.endTime));
        if (bottom < top) continue;
        const x = center(pad);
        this.hits?.push({ note, x, top, bottom, radius: size * 0.55, body: true });
        ctx.fillStyle = noteColor(note) + '63';
        ctx.fillRect(x - size * 0.38, top, size * 0.76, bottom - top);
        ctx.fillStyle = (coop ? noteColor(note) : accents[note.foot]) + 'be';
        ctx.fillRect(x - size * 0.38, top, size * 0.11, bottom - top);
        ctx.fillRect(x - size * 0.48, bottom - 2, size * 0.96, 3);
      }
    }

    ctx.fillStyle = light ? '#6343ac99' : '#b196ff79';
    ctx.fillRect(8, receptor, width - 16, 1);
    for (let pad = 0; pad < lanes; pad++) {
      const color = keyColors ? laneColor(pad) : '#baacd4';
      drawPanelArrow(ctx, pad, center(pad), receptor, size, color, active[pad] ? 'flash' : 'socket');
    }

    const notes = this.chart.notes;
    const stop = upperBound(notes, to, note => positionAt(note.time));
    const bracketEnd = upperBound(this.brackets, to, bracket => positionAt(bracket.time));
    for (let i = upperBound(this.bracketEnds, time, end => end); i < bracketEnd; i++) {
      const bracket = this.brackets[i];
      if (bracket.end <= time || (follow && !bracket.sustained && Math.max(bracket.aTime, bracket.bTime) <= time)) continue;
      const aY = Math.max(receptor, y(bracket.aTime));
      const bY = Math.max(receptor, y(bracket.bTime));
      const drop = size * 1.15 + 2;
      const a = center(bracket.a);
      const b = center(bracket.b);
      ctx.strokeStyle = (coop && bracket.player ? PLAYER_COLORS[bracket.player - 1] : coop ? playerColor(bracket.a) : accents[bracket.foot]) + (light ? 'd9' : '8c');
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(a, aY);
      ctx.lineTo(a, aY + drop);
      ctx.lineTo(b, bY + drop);
      ctx.lineTo(b, bY);
      ctx.stroke();
    }
    for (let i = upperBound(notes, from, note => note.time); i < stop; i++) {
      const note = notes[i];
      const position = Math.max(receptor, y(note.time));
      const x = center(note.pad);
      const radius = Math.min(lane / 2, size + 4);
      this.hits?.push({ note, x, top: position - radius, bottom: position + radius, radius });
      drawPanelArrow(ctx, note.pad, x, position, size, noteColor(note), 'note');
      if (coop || keyColors) this.footMark(note.foot, x, position + size * 0.91, size, light);
    }
  }

  private footMark(foot: Foot, x: number, y: number, size: number, light: boolean): void {
    const ctx = this.context;
    ctx.fillStyle = this.chart.coop ? '#ffffff' : FOOT_COLORS[foot];
    if (size < 9 && !this.chart.coop) {
      ctx.beginPath();
      ctx.arc(x, y + 1, Math.max(1.2, size * 0.19), 0, Math.PI * 2);
      if (light) {
        ctx.strokeStyle = '#162130';
        ctx.lineWidth = 1.5;
        ctx.stroke();
      }
      ctx.fill();
      return;
    }
    const height = Math.max(9, size * 0.52);
    const width = height * 1.03;
    ctx.beginPath();
    ctx.roundRect(x - width / 2, y - height / 2, width, height, 2);
    ctx.fill();
    ctx.strokeStyle = '#0c1221';
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.fillStyle = '#162130';
    ctx.font = `bold ${height * 0.77}px Consolas, monospace`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(foot, x, y + 0.35);
  }
}
