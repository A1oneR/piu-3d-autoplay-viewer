import { upperBound } from '../engine/chart';
import type { Chart, Note } from '../engine/chart';
import { beatAt, bpmLabel } from '../engine/timing';
import type { HighwaySettings } from '../ui/NoteHighway';
import { screenArea } from './arcadeLayout';
import type { Preview } from './layout';
import { PLAYER_COLORS, playerColor } from './PanelArrow';

type Hold = Extract<Note, { type: 'hold' }>;
type Lane = { holds: Hold[]; latestEnd: number[]; hitTimes: number[] };
type ComboEvent = { time: number; combo: number; isTick: boolean };

// Base key colors from Dancer Studio's default_1 arrow theme:
// pad % 5: 0 (↙), 1 (↖), 2 (◆/回), 3 (↗), 4 (↘)
const DS_KEY_STYLES = [
  { top: '#b8f4ff', mid: '#11c0f6', bot: '#0056c8', glow: '#2ad4ff' }, // 0: ↙ blue
  { top: '#ffc4dc', mid: '#f72994', bot: '#b2074d', glow: '#ff4ca8' }, // 1: ↖ rose
  { top: '#fff6b3', mid: '#f7c306', bot: '#c96500', glow: '#ffd83d' }, // 2: ◆ gold
  { top: '#ffc4dc', mid: '#f72994', bot: '#b2074d', glow: '#ff4ca8' }, // 3: ↗ rose
  { top: '#b8f4ff', mid: '#11c0f6', bot: '#0056c8', glow: '#2ad4ff' }, // 4: ↘ blue
] as const;

const DS_ANGLES = [-135, -45, 0, 45, 135];
const SPRITE_SIZE = 128;

interface ColorSpec {
  top: string;
  mid: string;
  bot: string;
  glow: string;
}

function makeColorSpec(hex: string): ColorSpec {
  const n = Number.parseInt(hex.slice(1), 16);
  const r = (n >> 16) & 255;
  const g = (n >> 8) & 255;
  const b = n & 255;
  const mix = (tr: number, tg: number, tb: number, t: number) =>
    `rgb(${Math.round(r + (tr - r) * t)}, ${Math.round(g + (tg - g) * t)}, ${Math.round(b + (tb - b) * t)})`;
  return { top: mix(255, 255, 255, 0.58), mid: hex, bot: mix(8, 10, 26, 0.45), glow: hex };
}

const SPECIAL_COLOR_SPECS: Record<string, ColorSpec> = {
  [PLAYER_COLORS[0]]: makeColorSpec(PLAYER_COLORS[0]),
  [PLAYER_COLORS[1]]: makeColorSpec(PLAYER_COLORS[1]),
};

function traceArrowPath(ctx: CanvasRenderingContext2D, key: number, r: number): void {
  ctx.beginPath();
  if (key === 2) {
    // Dancer Studio center pad: rounded square ring (回-style bevel).
    ctx.roundRect(-r * 0.84, -r * 0.84, r * 1.68, r * 1.68, r * 0.30);
    return;
  }
  // Plump rounded PIU/Dancer Studio arrow silhouette pointing UP in local space.
  ctx.moveTo(0, -r * 0.94);
  ctx.lineTo(r * 0.92, -r * 0.02);
  ctx.quadraticCurveTo(r * 1.00, r * 0.08, r * 0.86, r * 0.14);
  ctx.lineTo(r * 0.43, r * 0.14);
  ctx.lineTo(r * 0.43, r * 0.72);
  ctx.quadraticCurveTo(r * 0.43, r * 0.86, r * 0.28, r * 0.86);
  ctx.lineTo(-r * 0.28, r * 0.86);
  ctx.quadraticCurveTo(-r * 0.43, r * 0.86, -r * 0.43, r * 0.72);
  ctx.lineTo(-r * 0.43, r * 0.14);
  ctx.lineTo(-r * 0.86, r * 0.14);
  ctx.quadraticCurveTo(-r * 1.00, r * 0.08, -r * 0.92, -r * 0.02);
  ctx.closePath();
}

function drawCenterHole(ctx: CanvasRenderingContext2D, r: number, strokeStyle: string, fillInner?: string): void {
  ctx.beginPath();
  ctx.roundRect(-r * 0.34, -r * 0.34, r * 0.68, r * 0.68, r * 0.13);
  if (fillInner) {
    ctx.fillStyle = fillInner;
    ctx.fill();
  }
  ctx.strokeStyle = strokeStyle;
  ctx.lineWidth = Math.max(1.5, r * 0.11);
  ctx.stroke();
}

function renderArrowSprite(key: number, spec: ColorSpec, variant: 'note' | 'flash'): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = SPRITE_SIZE;
  const ctx = canvas.getContext('2d')!;
  const cx = SPRITE_SIZE / 2;
  const r = SPRITE_SIZE * 0.37;

  ctx.save();
  ctx.translate(cx, cx);
  ctx.rotate(DS_ANGLES[key] * Math.PI / 180);
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';

  traceArrowPath(ctx, key, r);
  ctx.shadowColor = spec.glow;
  ctx.shadowBlur = variant === 'flash' ? 18 : 11;
  ctx.fillStyle = spec.mid;
  ctx.fill();
  ctx.shadowBlur = 0;

  const grad = ctx.createLinearGradient(0, -r, 0, r);
  if (variant === 'flash') {
    grad.addColorStop(0, '#ffffff');
    grad.addColorStop(0.45, spec.top);
    grad.addColorStop(1, spec.mid);
  } else {
    grad.addColorStop(0, spec.top);
    grad.addColorStop(0.52, spec.mid);
    grad.addColorStop(1, spec.bot);
  }
  traceArrowPath(ctx, key, r);
  ctx.fillStyle = grad;
  ctx.fill();

  if (variant === 'note') {
    ctx.save();
    traceArrowPath(ctx, key, r * 0.94);
    ctx.clip();
    ctx.fillStyle = 'rgba(255, 255, 255, 0.16)';
    const step = 7;
    for (let y = -r; y <= r; y += step) {
      const shift = ((Math.round(y / step) & 1) === 0) ? 0 : step * 0.5;
      for (let x = -r; x <= r; x += step) {
        ctx.beginPath();
        ctx.arc(x + shift, y, 1.55, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.restore();
  }

  traceArrowPath(ctx, key, r);
  ctx.strokeStyle = variant === 'flash' ? '#ffffff' : 'rgba(255, 255, 255, 0.85)';
  ctx.lineWidth = variant === 'flash' ? 3.2 : 2.6;
  ctx.stroke();

  if (key === 2) {
    drawCenterHole(ctx, r, '#ffffff', variant === 'flash' ? 'rgba(255,255,255,0.45)' : 'rgba(20, 12, 32, 0.52)');
  }
  ctx.restore();
  return canvas;
}

function renderSocketSprite(key: number): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = SPRITE_SIZE;
  const ctx = canvas.getContext('2d')!;
  const cx = SPRITE_SIZE / 2;
  const r = SPRITE_SIZE * 0.37;

  ctx.save();
  ctx.translate(cx, cx);
  ctx.rotate(DS_ANGLES[key] * Math.PI / 180);
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';

  traceArrowPath(ctx, key, r);
  const metal = ctx.createLinearGradient(0, -r, 0, r);
  metal.addColorStop(0, '#cfd6e2');
  metal.addColorStop(0.5, '#8c94a3');
  metal.addColorStop(1, '#585f6d');
  ctx.fillStyle = metal;
  ctx.shadowColor = '#05070e';
  ctx.shadowBlur = 6;
  ctx.fill();
  ctx.shadowBlur = 0;
  ctx.strokeStyle = '#141724';
  ctx.lineWidth = 3.5;
  ctx.stroke();

  ctx.save();
  ctx.clip();
  ctx.translate(0, 2);
  traceArrowPath(ctx, key, r * 0.88);
  ctx.strokeStyle = 'rgba(255,255,255,0.48)';
  ctx.lineWidth = 3;
  ctx.stroke();
  ctx.restore();
  if (key === 2) drawCenterHole(ctx, r, '#e2e8f4', '#161b2a');
  ctx.restore();
  return canvas;
}

function renderHoldTailSprite(spec: ColorSpec): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = SPRITE_SIZE;
  canvas.height = SPRITE_SIZE;
  const ctx = canvas.getContext('2d')!;
  const w = SPRITE_SIZE * 0.72;
  const x0 = (SPRITE_SIZE - w) / 2;
  const r = w / 2;

  ctx.save();
  ctx.beginPath();
  ctx.moveTo(x0, 0);
  ctx.lineTo(x0 + w, 0);
  ctx.lineTo(x0 + w, SPRITE_SIZE - r - 12);
  ctx.arc(SPRITE_SIZE / 2, SPRITE_SIZE - r - 12, r, 0, Math.PI, false);
  ctx.closePath();

  ctx.shadowColor = spec.glow;
  ctx.shadowBlur = 10;
  const grad = ctx.createLinearGradient(0, 0, 0, SPRITE_SIZE - 12);
  grad.addColorStop(0, spec.bot);
  grad.addColorStop(0.55, spec.mid);
  grad.addColorStop(1, spec.top);
  ctx.fillStyle = grad;
  ctx.fill();
  ctx.shadowBlur = 0;

  ctx.save();
  ctx.clip();
  ctx.fillStyle = 'rgba(255, 255, 255, 0.22)';
  for (let y = 6; y < SPRITE_SIZE; y += 7) {
    const fade = Math.max(0, (y - 20) / SPRITE_SIZE);
    if (fade <= 0) continue;
    const rad = 0.8 + fade * 1.4;
    for (let x = x0 + 5; x < x0 + w - 4; x += 7) {
      ctx.beginPath();
      ctx.arc(x + ((y / 7) % 2 ? 3.5 : 0), y, rad, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  ctx.restore();

  ctx.strokeStyle = 'rgba(255,255,255,0.85)';
  ctx.lineWidth = 2.6;
  ctx.stroke();
  ctx.restore();
  return canvas;
}

function buildBackdrop(width: number, height: number): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d')!;

  const bg = ctx.createLinearGradient(0, 0, 0, height);
  bg.addColorStop(0, '#04030b');
  bg.addColorStop(0.45, '#0b071e');
  bg.addColorStop(0.80, '#10092a');
  bg.addColorStop(1, '#05040f');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, width, height);

  const cx = width * 0.5;
  ctx.save();
  ctx.globalCompositeOperation = 'screen';
  for (let i = -5; i <= 5; i++) {
    const spread = i * 86;
    const beam = ctx.createLinearGradient(cx + i * 24, 0, cx + spread * 1.5, height * 0.72);
    const tint = Math.abs(i) % 2 === 0 ? 'rgba(130, 88, 255, 0.08)' : 'rgba(56, 189, 248, 0.06)';
    beam.addColorStop(0, tint);
    beam.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = beam;
    ctx.beginPath();
    ctx.moveTo(cx + i * 20 - 12, 0);
    ctx.lineTo(cx + i * 20 + 12, 0);
    ctx.lineTo(cx + spread * 1.55 + 48, height * 0.74);
    ctx.lineTo(cx + spread * 1.55 - 48, height * 0.74);
    ctx.closePath();
    ctx.fill();
  }

  const horizonY = height * 0.64;
  ctx.strokeStyle = 'rgba(128, 90, 255, 0.14)';
  ctx.lineWidth = 2;
  for (let ring = 0; ring < 3; ring++) {
    const w = 130 + ring * 68;
    const h = 44 + ring * 20;
    ctx.beginPath();
    ctx.moveTo(cx, horizonY - h - 42);
    ctx.lineTo(cx + w, horizonY - 42);
    ctx.lineTo(cx, horizonY + h - 42);
    ctx.lineTo(cx - w, horizonY - 42);
    ctx.closePath();
    ctx.stroke();
  }

  const floorGlow = ctx.createRadialGradient(cx, height * 0.92, 20, cx, height * 0.92, width * 0.45);
  floorGlow.addColorStop(0, 'rgba(168, 85, 247, 0.16)');
  floorGlow.addColorStop(0.55, 'rgba(56, 189, 248, 0.07)');
  floorGlow.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = floorGlow;
  ctx.fillRect(0, horizonY, width, height - horizonY);

  ctx.strokeStyle = 'rgba(167, 139, 250, 0.10)';
  ctx.lineWidth = 1;
  for (let row = 0; row <= 5; row++) {
    const y = horizonY + (height - horizonY) * Math.pow(row / 5, 1.55);
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(width, y);
    ctx.stroke();
  }
  for (let col = -6; col <= 6; col++) {
    ctx.beginPath();
    ctx.moveTo(cx + col * 32, horizonY);
    ctx.lineTo(cx + col * 115, height);
    ctx.stroke();
  }
  ctx.restore();

  const vig = ctx.createRadialGradient(cx, height * 0.52, width * 0.28, cx, height * 0.52, width * 0.72);
  vig.addColorStop(0, 'rgba(0, 0, 0, 0)');
  vig.addColorStop(1, 'rgba(3, 2, 10, 0.45)');
  ctx.fillStyle = vig;
  ctx.fillRect(0, 0, width, height);

  return canvas;
}

function drawChevronStrip(
  ctx: CanvasRenderingContext2D,
  x: number, y: number, w: number, h: number,
  colorA: string, colorB: string,
  dir: 1 | -1, scrollPx: number,
): void {
  ctx.save();
  ctx.beginPath();
  ctx.rect(x, y, w, h);
  ctx.clip();
  const pitch = 16;
  const shift = ((scrollPx % pitch) + pitch) % pitch;
  const skew = 8;
  const start = x - pitch * 2 + (dir === 1 ? shift : -shift);
  for (let px = start, idx = 0; px < x + w + pitch * 2; px += pitch, idx++) {
    ctx.fillStyle = idx % 2 === 0 ? colorA : colorB;
    ctx.beginPath();
    ctx.moveTo(px, y);
    ctx.lineTo(px + pitch * 0.56, y);
    ctx.lineTo(px + pitch * 0.56 + dir * skew, y + h / 2);
    ctx.lineTo(px + pitch * 0.56, y + h);
    ctx.lineTo(px, y + h);
    ctx.lineTo(px + dir * skew, y + h / 2);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();
}

function formatTimer(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds + 0.0001));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${String(m).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
}

function outBack(t: number): number {
  const c1 = 1.70158;
  const c3 = c1 + 1;
  return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
}

function inBack(t: number): number {
  const c1 = 1.70158;
  const c3 = c1 + 1;
  return c3 * t * t * t - c1 * t * t;
}

function timeAtBeat(chart: Chart, beat: number): number {
  const points = chart.timing;
  if (!points?.length) {
    return (beat * 60) / chart.bpm;
  }
  let chosen = points.find(p => p.bpm > 0);
  for (const p of points) {
    if (p.bpm > 0 && p.beat <= beat + 1e-6) chosen = p;
  }
  if (!chosen) return (beat * 60) / chart.bpm;
  return chosen.time + ((beat - chosen.beat) * 60) / chosen.bpm;
}

function buildComboEvents(notes: readonly Note[], chart: Chart): ComboEvent[] {
  const raw: { time: number; count: number; isTick: boolean }[] = [];
  for (const note of notes) {
    raw.push({ time: note.time, count: 1, isTick: false });
    if (note.type === 'hold' && note.endTime > note.time + 0.02) {
      const startBeat = beatAt(chart, note.time);
      const endBeat = beatAt(chart, note.endTime);
      let prevTime = note.time;
      for (let k = 1; k <= 256; k++) {
        const tickBeat = startBeat + k * 0.25;
        if (tickBeat > endBeat + 1e-4) break;
        const tickTime = Math.min(note.endTime, timeAtBeat(chart, tickBeat));
        if (tickTime - prevTime < 0.039 || tickTime <= note.time + 0.03) continue;
        raw.push({ time: tickTime, count: 1, isTick: true });
        prevTime = tickTime;
      }
    }
  }
  raw.sort((a, b) => a.time - b.time);

  const events: ComboEvent[] = [];
  let running = 0;
  for (const item of raw) {
    running += item.count;
    const prev = events.at(-1);
    if (prev && Math.abs(item.time - prev.time) <= 1e-4) {
      prev.combo = running;
      prev.isTick = prev.isTick && item.isTick;
    } else {
      events.push({ time: item.time, combo: running, isTick: item.isTick });
    }
  }
  return events;
}

export class DancerStudioDisplay {
  static readonly width = 960;
  static readonly height = 540;

  private chart?: Chart;
  private preview: Preview = 'piu';
  private lanes: Lane[] = [];
  private allComboEvents: ComboEvent[] = [];
  private p1ComboEvents: ComboEvent[] = [];
  private p2ComboEvents: ComboEvent[] = [];
  private chartEnd = 0;

  private backdrop?: HTMLCanvasElement;
  private readonly socketSprites: HTMLCanvasElement[] = [];
  private readonly arrowSprites = new Map<string, HTMLCanvasElement>();
  private readonly tailSprites = new Map<string, HTMLCanvasElement>();
  private readonly avatars: Record<1 | 2, { src?: string; img?: HTMLImageElement }> = { 1: {}, 2: {} };

  constructor(private readonly onAssetReady?: () => void) {}

  setChart(chart: Chart, preview: Preview): void {
    this.chart = chart;
    this.preview = preview;
    const laneCount = chart.mode === 'single' ? 5 : 10;
    this.lanes = Array.from({ length: laneCount }, () => ({ holds: [], latestEnd: [], hitTimes: [] }));
    const p1Notes: Note[] = [];
    const p2Notes: Note[] = [];
    let endMax = 0;

    for (const note of chart.notes) {
      const lane = this.lanes[note.pad];
      if (!lane) continue;
      if (!lane.hitTimes.length || lane.hitTimes[lane.hitTimes.length - 1] !== note.time) {
        lane.hitTimes.push(note.time);
      }
      const owner = note.player ?? (note.pad < 5 ? 1 : 2);
      if (owner === 1) p1Notes.push(note);
      else p2Notes.push(note);

      if (note.type === 'hold') {
        lane.holds.push(note);
        lane.latestEnd.push(Math.max(note.endTime, lane.latestEnd.at(-1) ?? -Infinity));
        endMax = Math.max(endMax, note.endTime);
      } else {
        endMax = Math.max(endMax, note.time);
      }
    }
    this.allComboEvents = buildComboEvents(chart.notes, chart);
    this.p1ComboEvents = buildComboEvents(p1Notes, chart);
    this.p2ComboEvents = buildComboEvents(p2Notes, chart);
    this.chartEnd = endMax + 1.5;
  }

  private resolveAvatar(player: 1 | 2, src?: string): HTMLImageElement | undefined {
    const slot = this.avatars[player];
    if (slot.src !== src) {
      slot.src = src;
      if (src) {
        const img = new Image();
        img.onload = () => {
          if (slot.img === img) this.onAssetReady?.();
        };
        img.onerror = () => {
          if (slot.img === img) slot.img = undefined;
        };
        img.src = src;
        slot.img = img;
      } else {
        slot.img = undefined;
      }
    }
    return slot.img && slot.img.complete && slot.img.naturalWidth > 0 ? slot.img : undefined;
  }

  private ensureAssets(): void {
    this.backdrop ??= buildBackdrop(DancerStudioDisplay.width, DancerStudioDisplay.height);
    if (!this.socketSprites.length) {
      for (let k = 0; k < 5; k++) {
        this.socketSprites.push(renderSocketSprite(k));
      }
    }
  }

  private arrowSprite(key: number, colorHex: string | undefined, variant: 'note' | 'flash'): HTMLCanvasElement {
    const spec = colorHex ? (SPECIAL_COLOR_SPECS[colorHex] ??= makeColorSpec(colorHex)) : DS_KEY_STYLES[key];
    const cacheKey = `${key}:${colorHex ?? 'ds'}:${variant}`;
    let sprite = this.arrowSprites.get(cacheKey);
    if (!sprite) {
      sprite = renderArrowSprite(key, spec, variant);
      this.arrowSprites.set(cacheKey, sprite);
    }
    return sprite;
  }

  private tailSprite(key: number, colorHex: string | undefined): HTMLCanvasElement {
    const spec = colorHex ? (SPECIAL_COLOR_SPECS[colorHex] ??= makeColorSpec(colorHex)) : DS_KEY_STYLES[key];
    const cacheKey = `${key}:${colorHex ?? 'ds'}`;
    let sprite = this.tailSprites.get(cacheKey);
    if (!sprite) {
      sprite = renderHoldTailSprite(spec);
      this.tailSprites.set(cacheKey, sprite);
    }
    return sprite;
  }

  render(ctx: CanvasRenderingContext2D, time: number, active: readonly boolean[], settings: HighwaySettings): void {
    const chart = this.chart;
    if (!chart) return;
    this.ensureAssets();

    const W = DancerStudioDisplay.width;
    const H = DancerStudioDisplay.height;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.drawImage(this.backdrop!, 0, 0);

    const layout = settings.arcadeLayouts[chart.mode];
    const topBarH = 82;
    const botBarH = 24;
    const usableH = H - topBarH - botBarH;
    const sidePad = 20;
    const usableW = W - sidePad * 2;
    const fieldX = sidePad + (layout.x / screenArea.width) * usableW;
    const fieldW = (layout.width / screenArea.width) * usableW;
    const fieldY = topBarH + (layout.y / screenArea.height) * usableH;
    const fieldH = (layout.height / screenArea.height) * usableH;

    const lanes = this.lanes.length;
    const lanePad = 6;
    const laneW = (fieldW - lanePad * 2) / lanes;
    const arrowSize = Math.min(72, Math.max(24, laneW * 0.86));
    const receptorY = fieldY + Math.max(26, arrowSize * 0.56);
    const centerX = (pad: number) => fieldX + lanePad + (pad + 0.5) * laneW;

    ctx.fillStyle = 'rgba(7, 5, 18, 0.50)';
    ctx.fillRect(fieldX, fieldY, fieldW, fieldH);
    for (let i = 0; i < lanes; i++) {
      const lx = centerX(i) - laneW / 2;
      ctx.fillStyle = active[i]
        ? 'rgba(130, 180, 255, 0.08)'
        : i % 2 === 0 ? 'rgba(160, 145, 255, 0.025)' : 'rgba(0, 0, 0, 0)';
      ctx.fillRect(lx, fieldY, laneW, fieldH);
      if (i > 0) {
        ctx.fillStyle = 'rgba(180, 165, 255, 0.07)';
        ctx.fillRect(lx, fieldY, 1, fieldH);
      }
    }
    if (lanes === 10) {
      ctx.fillStyle = 'rgba(195, 165, 255, 0.24)';
      ctx.fillRect(centerX(5) - laneW / 2, fieldY, 1.5, fieldH);
    }

    const scrollDistance = Math.max(60, fieldY + fieldH - receptorY);
    const visibleSeconds = 4.2;
    const scale = scrollDistance / visibleSeconds * settings.arcadeScrollRate;
    const follow = settings.scrollMode === 'bpm';
    const positionAt = follow ? (t: number) => beatAt(chart, t) : (t: number) => t;
    const pixels = follow ? scale * 60 / 140 : scale;
    const origin = positionAt(time);
    const visible = scrollDistance / pixels;
    const yAt = (t: number) => receptorY + (positionAt(t) - origin) * pixels;

    const beatStep = follow ? 1 : 60 / chart.bpm;
    const grid = beatStep * Math.max(1, Math.ceil(22 / (beatStep * pixels)));
    const firstGrid = Math.ceil(origin / grid) * grid;
    for (let i = 0; i < 48 && i * grid <= visible; i++) {
      const gy = receptorY + (firstGrid + i * grid - origin) * pixels;
      if (gy < fieldY || gy > fieldY + fieldH) continue;
      ctx.fillStyle = 'rgba(205, 185, 255, 0.09)';
      ctx.fillRect(fieldX + lanePad, gy, fieldW - lanePad * 2, 1);
    }

    // Never distinguish L/R feet in Dancer Studio mode: Co-op uses player colors, Solo uses key colors.
    const coop = Boolean(chart.coop);
    const colorForNote = (note: Note): string | undefined =>
      coop ? (note.player ? PLAYER_COLORS[note.player - 1] : playerColor(note.pad)) : undefined;
    const specFor = (pad: number, colorHex?: string): ColorSpec =>
      colorHex ? (SPECIAL_COLOR_SPECS[colorHex] ??= makeColorSpec(colorHex)) : DS_KEY_STYLES[pad % 5];

    const from = follow ? time : time - 0.09;
    const to = origin + visible + arrowSize / pixels;

    ctx.save();
    ctx.beginPath();
    ctx.rect(fieldX, fieldY, fieldW, fieldH);
    ctx.clip();

    // 1. Hold bodies & rounded halftone caps
    const holdBandW = arrowSize * 0.68;
    const stripeScroll = beatAt(chart, time) * 28;
    for (let pad = 0; pad < lanes; pad++) {
      const { holds, latestEnd } = this.lanes[pad];
      const stop = upperBound(holds, to, note => positionAt(note.time));
      for (let i = upperBound(latestEnd, from, end => end); i < stop; i++) {
        const note = holds[i];
        if (note.endTime < from) continue;
        const startY = Math.max(receptorY, yAt(note.time));
        const endY = yAt(note.endTime);
        if (endY < startY - 1) continue;

        const colorHex = colorForNote(note);
        const spec = specFor(pad, colorHex);
        const x = centerX(pad);
        const capH = Math.min(holdBandW * 0.85, Math.max(0, endY - startY));
        const bodyBottom = Math.max(startY, endY - capH * 0.45);

        if (bodyBottom > startY) {
          ctx.fillStyle = spec.bot;
          ctx.globalAlpha = 0.88;
          ctx.fillRect(x - holdBandW / 2, startY, holdBandW, bodyBottom - startY);

          const bandGrad = ctx.createLinearGradient(x - holdBandW / 2, 0, x + holdBandW / 2, 0);
          bandGrad.addColorStop(0, spec.mid);
          bandGrad.addColorStop(0.28, spec.top);
          bandGrad.addColorStop(0.5, '#ffffff');
          bandGrad.addColorStop(0.72, spec.top);
          bandGrad.addColorStop(1, spec.mid);
          ctx.globalAlpha = 0.24;
          ctx.fillStyle = bandGrad;
          ctx.fillRect(x - holdBandW / 2, startY, holdBandW, bodyBottom - startY);

          ctx.save();
          ctx.beginPath();
          ctx.rect(x - holdBandW / 2, startY, holdBandW, bodyBottom - startY);
          ctx.clip();
          ctx.globalAlpha = 0.22;
          ctx.fillStyle = '#ffffff';
          const step = 18;
          const off = ((stripeScroll % step) + step) % step;
          for (let sy = Math.floor((startY - step) / step) * step - off; sy < bodyBottom + step; sy += step) {
            ctx.beginPath();
            ctx.moveTo(x - holdBandW * 0.45, sy + 7);
            ctx.lineTo(x, sy);
            ctx.lineTo(x + holdBandW * 0.45, sy + 7);
            ctx.lineTo(x + holdBandW * 0.45, sy + 11);
            ctx.lineTo(x, sy + 4);
            ctx.lineTo(x - holdBandW * 0.45, sy + 11);
            ctx.closePath();
            ctx.fill();
          }
          ctx.restore();

          ctx.globalAlpha = 0.85;
          ctx.fillStyle = spec.top;
          ctx.fillRect(x - holdBandW / 2, startY, 2, bodyBottom - startY);
          ctx.fillRect(x + holdBandW / 2 - 2, startY, 2, bodyBottom - startY);
          ctx.globalAlpha = 1;
        }

        const tailSprite = this.tailSprite(pad % 5, colorHex);
        const tailTop = endY - arrowSize + arrowSize * 0.10;
        if (tailTop + arrowSize >= startY) {
          ctx.save();
          ctx.beginPath();
          ctx.rect(x - arrowSize, startY, arrowSize * 2, endY - startY + arrowSize * 0.25);
          ctx.clip();
          ctx.drawImage(tailSprite, x - arrowSize / 2, tailTop, arrowSize, arrowSize);
          ctx.restore();
        }
      }
    }

    // 2. Receptors + Deterministic Hit Flashes
    const nowBeat = beatAt(chart, time);
    for (let pad = 0; pad < lanes; pad++) {
      const rx = centerX(pad);
      const hitTimes = this.lanes[pad].hitTimes;
      const idx = upperBound(hitTimes, time, t => t) - 1;
      const dtHit = idx >= 0 ? time - hitTimes[idx] : Infinity;
      const isHitAnim = dtHit >= 0 && dtHit < 0.22;
      const isActive = Boolean(active[pad]);

      let recScale = 1;
      if (dtHit >= 0 && dtHit < 0.06) recScale = 1 + 0.13 * (1 - Math.pow(1 - dtHit / 0.06, 2));
      else if (dtHit >= 0.06 && dtHit < 0.18) recScale = 1 + 0.13 * (1 - (dtHit - 0.06) / 0.12);

      if (isHitAnim) {
        const p = dtHit / 0.22;
        const spec = DS_KEY_STYLES[pad % 5];
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        ctx.globalAlpha = Math.pow(1 - p, 1.4) * 0.72;
        const beamH = arrowSize * 2.15;
        const grad = ctx.createLinearGradient(0, receptorY - arrowSize * 0.4, 0, receptorY + beamH);
        grad.addColorStop(0, '#ffffff');
        grad.addColorStop(0.25, spec.glow);
        grad.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = grad;
        const bw = arrowSize * (0.28 * (1 - p * 0.55));
        ctx.fillRect(rx - bw / 2, receptorY - arrowSize * 0.35, bw, beamH);
        ctx.restore();
      }

      const drawS = arrowSize * recScale;
      if (isActive || isHitAnim) {
        const flashSprite = this.arrowSprite(pad % 5, undefined, 'flash');
        ctx.save();
        ctx.globalAlpha = isActive ? 0.92 : Math.max(0.2, 1 - dtHit / 0.22);
        ctx.drawImage(flashSprite, rx - drawS / 2, receptorY - drawS / 2, drawS, drawS);
        ctx.restore();
      } else {
        ctx.drawImage(this.socketSprites[pad % 5], rx - drawS / 2, receptorY - drawS / 2, drawS, drawS);
      }

      if (isHitAnim || isActive) {
        const spec = DS_KEY_STYLES[pad % 5];
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        if (isHitAnim) {
          const p = dtHit / 0.22;
          const ringR = arrowSize * (0.42 + p * 0.85);
          ctx.globalAlpha = (1 - p) * 0.85;
          ctx.strokeStyle = p < 0.3 ? '#ffffff' : spec.glow;
          ctx.lineWidth = Math.max(1.2, 3.2 * (1 - p));
          ctx.beginPath();
          ctx.moveTo(rx, receptorY - ringR);
          ctx.lineTo(rx + ringR, receptorY);
          ctx.lineTo(rx, receptorY + ringR);
          ctx.lineTo(rx - ringR, receptorY);
          ctx.closePath();
          ctx.stroke();

          ctx.globalAlpha = (1 - p) * 0.6;
          ctx.lineWidth = 1.5;
          const innerR = ringR * 0.68;
          ctx.beginPath();
          ctx.moveTo(rx, receptorY - innerR);
          ctx.lineTo(rx + innerR, receptorY);
          ctx.lineTo(rx, receptorY + innerR);
          ctx.lineTo(rx - innerR, receptorY);
          ctx.closePath();
          ctx.stroke();
        }
        const glowAlpha = isHitAnim ? (1 - dtHit / 0.22) * 0.75 : 0.34 + 0.18 * Math.sin(nowBeat * Math.PI * 4);
        const starR = arrowSize * 0.75;
        const flare = ctx.createRadialGradient(rx, receptorY, 0, rx, receptorY, starR);
        flare.addColorStop(0, '#ffffff');
        flare.addColorStop(0.32, spec.glow);
        flare.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.globalAlpha = glowAlpha;
        ctx.fillStyle = flare;
        ctx.beginPath();
        ctx.arc(rx, receptorY, starR, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
    }

    // 3. Scrolling Glossy Arrow Notes (no L/R foot badges or bracket lines)
    const stopNote = upperBound(chart.notes, to, note => positionAt(note.time));
    for (let i = upperBound(chart.notes, from, note => note.time); i < stopNote; i++) {
      const note = chart.notes[i];
      const y = note.type === 'hold' ? Math.max(receptorY, yAt(note.time)) : yAt(note.time);
      if (y < receptorY - arrowSize * 0.4 && note.type !== 'hold') continue;
      const x = centerX(note.pad);
      const colorHex = colorForNote(note);
      const sprite = this.arrowSprite(note.pad % 5, colorHex, 'note');
      ctx.drawImage(sprite, x - arrowSize / 2, y - arrowSize / 2, arrowSize, arrowSize);
    }

    ctx.restore();

    // 4. Center-Lane Judge & Continuous Combo Pop (including hold ticks)
    if (coop && lanes === 10) {
      this.drawComboPop(ctx, centerX(2), fieldY + fieldH * 0.44, time, this.p1ComboEvents);
      this.drawComboPop(ctx, centerX(7), fieldY + fieldH * 0.44, time, this.p2ComboEvents);
    } else {
      this.drawComboPop(ctx, fieldX + fieldW / 2, fieldY + fieldH * 0.44, time, this.allComboEvents);
    }

    // 5. Top Blood Bar HUD with Custom 1P / 2P Names & Avatars
    this.drawBloodBarHud(ctx, chart, time, fieldX + fieldW / 2, W, settings);

    // 6. Thin Bottom Info Strip
    ctx.fillStyle = 'rgba(9, 7, 22, 0.84)';
    ctx.fillRect(0, H - botBarH, W, botBarH);
    ctx.fillStyle = 'rgba(139, 92, 246, 0.35)';
    ctx.fillRect(0, H - botBarH, W, 1);
    ctx.textBaseline = 'middle';
    ctx.font = 'bold 13px "Segoe UI", "Microsoft YaHei", sans-serif';
    ctx.fillStyle = '#e5e9f7';
    ctx.textAlign = 'left';
    ctx.fillText(chart.title, 18, H - botBarH / 2, W * 0.56);
    ctx.textAlign = 'right';
    ctx.fillStyle = '#9ce9ff';
    ctx.font = 'bold 12px Consolas, monospace';
    const modeTag = chart.coop ? 'CO-OP' : chart.mode === 'double' ? 'DOUBLE' : 'SINGLE';
    ctx.fillText(`${bpmLabel(chart, time)} · ${this.preview === 'e5' ? 'E5' : 'PIU'} · ${modeTag}`, W - 18, H - botBarH / 2);
  }

  private drawComboPop(
    ctx: CanvasRenderingContext2D, x: number, y: number, time: number,
    events: readonly ComboEvent[],
  ): void {
    const idx = upperBound(events, time, e => e.time) - 1;
    if (idx < 0) return;
    const ev = events[idx];
    const dt = time - ev.time;
    if (dt < 0 || dt > 0.95) return;

    const hitCount = ev.combo;
    if (hitCount <= 0) return;

    let scale = 1;
    let alpha = 1;
    if (dt < 0.15) {
      const t = dt / 0.15;
      const start = ev.isTick ? (hitCount < 50 ? 1.15 : 1.24) : (hitCount < 50 ? 1.22 : hitCount < 100 ? 1.42 : 1.62);
      scale = start + (1 - start) * outBack(t);
      alpha = ev.isTick ? 1 : Math.min(1, 0.25 + t * 0.85);
    } else if (dt > 0.80) {
      const t = Math.min(1, (dt - 0.80) / 0.15);
      scale = Math.max(0.01, 1 - inBack(t));
      alpha = Math.max(0, 1 - t);
    }

    ctx.save();
    ctx.translate(x, y);
    ctx.scale(scale, scale);
    ctx.globalAlpha *= alpha * 0.46;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    ctx.font = 'italic 900 32px "Arial Black", "Segoe UI", sans-serif';
    const perfGrad = ctx.createLinearGradient(0, -16, 0, 14);
    perfGrad.addColorStop(0, '#e1c890');
    perfGrad.addColorStop(0.5, '#daa444');
    perfGrad.addColorStop(1, '#cf752e');
    ctx.lineJoin = 'round';
    ctx.shadowColor = '#d684374d';
    ctx.shadowBlur = 3;
    ctx.strokeStyle = '#6b2700';
    ctx.lineWidth = 3;
    ctx.strokeText('PERFECT', 0, -24);
    ctx.fillStyle = perfGrad;
    ctx.fillText('PERFECT', 0, -24);
    ctx.shadowBlur = 0;

    if (hitCount >= 2) {
      ctx.font = 'italic 900 17px "Arial Black", "Segoe UI", sans-serif';
      const comboGrad = ctx.createLinearGradient(0, -2, 0, 14);
      comboGrad.addColorStop(0, '#dfbbc9');
      comboGrad.addColorStop(0.45, '#d777a2');
      comboGrad.addColorStop(1, '#ba416e');
      ctx.shadowColor = '#ba416e4d';
      ctx.shadowBlur = 2;
      ctx.strokeStyle = '#5c0026';
      ctx.lineWidth = 2;
      ctx.strokeText('COMBO', 0, 4);
      ctx.fillStyle = comboGrad;
      ctx.fillText('COMBO', 0, 4);
      ctx.shadowBlur = 0;

      ctx.font = 'italic 900 40px "Arial Black", "Segoe UI", sans-serif';
      const numGrad = ctx.createLinearGradient(0, 18, 0, 56);
      numGrad.addColorStop(0, '#bed9e2');
      numGrad.addColorStop(0.5, '#79c7d8');
      numGrad.addColorStop(1, '#398cc4');
      ctx.shadowColor = '#398cc44d';
      ctx.shadowBlur = 3;
      ctx.strokeStyle = '#003594';
      ctx.lineWidth = 3;
      ctx.strokeText(String(hitCount), 0, 38);
      ctx.fillStyle = numGrad;
      ctx.fillText(String(hitCount), 0, 38);
    }
    ctx.restore();
  }

  private comboCountAt(events: readonly ComboEvent[], time: number): number {
    const idx = upperBound(events, time, e => e.time) - 1;
    return idx >= 0 ? events[idx].combo : 0;
  }

  private drawBloodBarHud(
    ctx: CanvasRenderingContext2D, chart: Chart, time: number,
    playfieldCenterX: number, W: number, settings: HighwaySettings,
  ): void {
    const mode: 'left' | 'right' | 'double' =
      chart.coop ? 'double' : playfieldCenterX > W * 0.52 ? 'right' : 'left';
    const profile = settings.dancerStudioProfile;
    const p1Avatar = this.resolveAvatar(1, profile.p1Avatar);
    const p2Avatar = this.resolveAvatar(2, profile.p2Avatar);
    const beat = beatAt(chart, Math.max(0, time));
    const scrollPx = beat * 36;
    const pulse = 0.5 + 0.5 * Math.sin(beat * Math.PI * 2);
    const remaining = Math.max(0, this.chartEnd - Math.max(0, time));
    const timeStr = formatTimer(remaining);

    const totalCombo = this.comboCountAt(this.allComboEvents, time);
    const p1Combo = chart.coop ? this.comboCountAt(this.p1ComboEvents, time) : totalCombo;
    const p2Combo = chart.coop ? this.comboCountAt(this.p2ComboEvents, time) : 0;
    const fmtScore = (c: number) => (c * 5000).toLocaleString('en-US');

    if (mode === 'double') {
      this.drawSlantedBarFrame(ctx, 44, 10, 412, 38, 'right', false);
      this.drawSlantedBarFrame(ctx, 504, 10, 412, 38, 'left', true);

      this.drawLifeBarFill(ctx, 64, 16, 366, 22, '#ff33ee', '#b220d9', 1, scrollPx, 0.94 + 0.04 * pulse);
      this.drawLifeBarFill(ctx, 530, 16, 366, 22, '#28f0ff', '#009ad6', -1, scrollPx, 0.94 + 0.04 * pulse);

      this.drawAvatarEmblem(ctx, 42, 34, 28, '1P', '#ff4477', beat, p1Avatar);
      this.drawAvatarEmblem(ctx, W - 42, 34, 28, '2P', '#2be8ff', beat, p2Avatar);
      this.drawCenterVisualizer(ctx, W / 2, 34, 31, beat);

      this.drawPlayerTag(ctx, 76, 60, '1P', '#ff4477', 'left');
      ctx.font = 'bold 13px "Segoe UI", "Microsoft YaHei", sans-serif';
      ctx.fillStyle = '#e2e5f5';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(profile.p1Name, 100, 60, 134);

      this.drawStageBadge(ctx, 248, 60);
      ctx.textAlign = 'right';
      ctx.font = 'bold 16px Consolas, monospace';
      this.drawOutlinedText(ctx, fmtScore(p1Combo), 438, 60, '#ffffff', '#b530b9', 120);

      this.drawClock(ctx, 524, 60, timeStr);
      ctx.textAlign = 'left';
      ctx.font = 'bold 16px Consolas, monospace';
      this.drawOutlinedText(ctx, fmtScore(p2Combo), 604, 60, '#ffffff', '#329fa6', 120);

      this.drawPlayerTag(ctx, W - 76, 60, '2P', '#2be8ff', 'right');
      ctx.font = 'bold 13px "Segoe UI", "Microsoft YaHei", sans-serif';
      ctx.fillStyle = '#e2e5f5';
      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';
      ctx.fillText(profile.p2Name, W - 100, 60, 134);
    } else if (mode === 'left') {
      this.drawSlantedBarFrame(ctx, 54, 10, 840, 38, 'left', false);
      this.drawLifeBarFill(ctx, 74, 16, 796, 22, '#ff33ee', '#b220d9', 1, scrollPx, 0.94 + 0.04 * pulse);
      this.drawAvatarEmblem(ctx, 44, 34, 29, '1P', '#ff4477', beat, p1Avatar);

      this.drawPlayerTag(ctx, 80, 60, '1P', '#ff4477', 'left');
      ctx.font = 'bold 14px "Segoe UI", "Microsoft YaHei", sans-serif';
      ctx.fillStyle = '#e2e5f5';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(profile.p1Name, 106, 60, 320);

      this.drawStageBadge(ctx, 468, 59);
      this.drawClock(ctx, 578, 59, timeStr);
      ctx.textAlign = 'right';
      ctx.font = 'bold 18px Consolas, monospace';
      this.drawOutlinedText(ctx, fmtScore(p1Combo), 868, 60, '#ffffff', '#b530b9');
    } else {
      this.drawSlantedBarFrame(ctx, 66, 10, 840, 38, 'right', true);
      this.drawLifeBarFill(ctx, 90, 16, 796, 22, '#28f0ff', '#009ad6', -1, scrollPx, 0.94 + 0.04 * pulse);
      this.drawAvatarEmblem(ctx, W - 44, 34, 29, '2P', '#2be8ff', beat, p2Avatar);

      ctx.textAlign = 'left';
      ctx.font = 'bold 18px Consolas, monospace';
      this.drawOutlinedText(ctx, fmtScore(totalCombo), 92, 60, '#ffffff', '#329fa6');
      this.drawStageBadge(ctx, 326, 59);
      this.drawClock(ctx, 434, 59, timeStr);

      this.drawPlayerTag(ctx, W - 80, 60, '2P', '#2be8ff', 'right');
      ctx.font = 'bold 14px "Segoe UI", "Microsoft YaHei", sans-serif';
      ctx.fillStyle = '#e2e5f5';
      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';
      ctx.fillText(profile.p2Name, W - 106, 60, 320);
    }
  }

  private drawPlayerTag(
    ctx: CanvasRenderingContext2D, x: number, y: number, label: '1P' | '2P', glow: string, align: 'left' | 'right',
  ): void {
    ctx.save();
    ctx.font = 'italic 900 12px Consolas, sans-serif';
    ctx.textAlign = align;
    ctx.textBaseline = 'middle';
    ctx.shadowColor = glow;
    ctx.shadowBlur = 6;
    this.drawOutlinedText(ctx, label, x, y, '#ffffff', glow === '#ff4477' ? '#7a0932' : '#005675');
    ctx.restore();
  }

  private drawSlantedBarFrame(
    ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number,
    slant: 'left' | 'right', cyanTint: boolean,
  ): void {
    const cut = 18;
    ctx.save();
    ctx.beginPath();
    if (slant === 'left') {
      ctx.moveTo(x, y);
      ctx.lineTo(x + w, y);
      ctx.lineTo(x + w - cut, y + h);
      ctx.lineTo(x + 8, y + h);
    } else {
      ctx.moveTo(x, y);
      ctx.lineTo(x + w, y);
      ctx.lineTo(x + w - 8, y + h);
      ctx.lineTo(x + cut, y + h);
    }
    ctx.closePath();
    const grad = ctx.createLinearGradient(x, y, x + w, y + h);
    grad.addColorStop(0, '#2a1647');
    grad.addColorStop(0.5, '#130c22');
    grad.addColorStop(1, cyanTint ? '#143354' : '#32144e');
    ctx.fillStyle = grad;
    ctx.fill();
    ctx.strokeStyle = cyanTint ? 'rgba(108, 224, 255, 0.55)' : 'rgba(196, 132, 255, 0.55)';
    ctx.lineWidth = 1.6;
    ctx.stroke();

    ctx.fillStyle = '#090612';
    ctx.fillRect(x + 16, y + 5, w - 36, h - 13);
    ctx.restore();
  }

  private drawLifeBarFill(
    ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number,
    colorA: string, colorB: string, dir: 1 | -1, scrollPx: number, fillRatio: number,
  ): void {
    const fillW = Math.max(0, w * Math.min(1, fillRatio));
    const fx = dir === 1 ? x : x + w - fillW;
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(fx, y, fillW, h, 4);
    ctx.clip();
    drawChevronStrip(ctx, fx, y, fillW, h, colorA, colorB, dir, scrollPx);
    const gloss = ctx.createLinearGradient(0, y, 0, y + h);
    gloss.addColorStop(0, 'rgba(255,255,255,0.42)');
    gloss.addColorStop(0.45, 'rgba(255,255,255,0.08)');
    gloss.addColorStop(1, 'rgba(0,0,0,0.28)');
    ctx.fillStyle = gloss;
    ctx.fillRect(fx, y, fillW, h);
    ctx.restore();
  }

  private drawAvatarEmblem(
    ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number,
    badge: '1P' | '2P', badgeColor: string, beat: number, avatar?: HTMLImageElement,
  ): void {
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fillStyle = '#160e1e';
    ctx.fill();
    ctx.lineWidth = 2.2;
    ctx.strokeStyle = '#0abfbb';
    ctx.stroke();

    const spin = beat * Math.PI * 0.65 * (badge === '1P' ? 1 : -1);
    ctx.beginPath();
    ctx.arc(cx, cy, r + 3, spin, spin + Math.PI * 1.15);
    ctx.strokeStyle = badgeColor;
    ctx.lineWidth = 2;
    ctx.stroke();

    const innerR = r * 0.80;
    ctx.beginPath();
    ctx.arc(cx, cy, innerR, 0, Math.PI * 2);
    if (avatar) {
      ctx.save();
      ctx.clip();
      const s = Math.min(avatar.naturalWidth, avatar.naturalHeight);
      const sx = (avatar.naturalWidth - s) / 2;
      const sy = (avatar.naturalHeight - s) / 2;
      ctx.drawImage(avatar, sx, sy, s, s, cx - innerR, cy - innerR, innerR * 2, innerR * 2);
      ctx.restore();
    } else {
      const inner = ctx.createRadialGradient(cx, cy - r * 0.2, 2, cx, cy, innerR);
      inner.addColorStop(0, '#3a2c5a');
      inner.addColorStop(1, '#1c192b');
      ctx.fillStyle = inner;
      ctx.fill();

      ctx.fillStyle = '#ffffff';
      ctx.shadowColor = badgeColor;
      ctx.shadowBlur = 7;
      ctx.font = `italic 900 ${Math.round(r * 0.54)}px Consolas, sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(badge, cx, cy + 1);
    }
    ctx.restore();
  }

  private drawCenterVisualizer(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number, beat: number): void {
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fillStyle = '#120a24';
    ctx.fill();
    ctx.strokeStyle = '#e040fb';
    ctx.lineWidth = 2.2;
    ctx.shadowColor = '#ff46fa';
    ctx.shadowBlur = 10;
    ctx.stroke();
    ctx.shadowBlur = 0;

    const bars = 24;
    const rot = -beat * Math.PI * 0.5;
    for (let i = 0; i < bars; i++) {
      const a = rot + (i / bars) * Math.PI * 2;
      const amp = 0.25 + 0.75 * Math.pow(0.5 + 0.5 * Math.sin(beat * Math.PI * 2 + i * 0.9), 2);
      const r0 = r * 0.45;
      const r1 = r * (0.64 + amp * 0.26);
      ctx.strokeStyle = i % 2 === 0 ? '#ff46fa' : '#38bdf8';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(a) * r0, cy + Math.sin(a) * r0);
      ctx.lineTo(cx + Math.cos(a) * r1, cy + Math.sin(a) * r1);
      ctx.stroke();
    }

    ctx.beginPath();
    ctx.arc(cx, cy, r * 0.36, 0, Math.PI * 2);
    ctx.fillStyle = '#0c081a';
    ctx.fill();
    ctx.strokeStyle = '#38bdf8';
    ctx.lineWidth = 1.4;
    ctx.stroke();
    ctx.restore();
  }

  private drawStageBadge(ctx: CanvasRenderingContext2D, x: number, y: number): void {
    ctx.save();
    ctx.font = 'italic 900 13px Consolas, sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    this.drawOutlinedText(ctx, 'STAGE 1', x, y, '#6ef7ff', '#005688');
    ctx.restore();
  }

  private drawClock(ctx: CanvasRenderingContext2D, x: number, y: number, text: string): void {
    ctx.save();
    ctx.font = 'bold 16px Consolas, monospace';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    this.drawOutlinedText(ctx, text, x, y, '#ffffff', '#b850d8');
    ctx.restore();
  }

  private drawOutlinedText(
    ctx: CanvasRenderingContext2D, text: string, x: number, y: number, fill: string, stroke: string, maxWidth?: number,
  ): void {
    ctx.lineJoin = 'round';
    ctx.strokeStyle = stroke;
    ctx.lineWidth = 3.5;
    ctx.strokeText(text, x, y, maxWidth);
    ctx.fillStyle = fill;
    ctx.fillText(text, x, y, maxWidth);
  }
}
