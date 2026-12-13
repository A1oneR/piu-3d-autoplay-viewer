import { defaultLaneWidth, screenArea } from './arcadeLayout';
import type { LaneRect } from './arcadeLayout';
import { BoxGeometry, CanvasTexture, Group, LinearFilter, Mesh, MeshBasicMaterial, MeshStandardMaterial, PlaneGeometry, SRGBColorSpace } from 'three';
import { bpmLabel } from '../engine/timing';
import type { Chart } from '../engine/chart';
import { NoteHighway } from '../ui/NoteHighway';
import type { ArrowPalette, HighwaySettings } from '../ui/NoteHighway';
import { arcadeDistanceRange } from './layout';
import type { Preview } from './layout';

const width = screenArea.width;
const hudHeight = 32;
const height = screenArea.height + 2 * hudHeight;
const screenWidth = 1.42;
const screenHeight = screenWidth * height / width;

export class ArcadeDisplay {
  readonly object = new Group();
  private readonly playfield = document.createElement('canvas');
  private readonly field = { ...screenArea, receptorY: 28, maxArrowRadius: 16, visibleSeconds: 4.8 };
  private readonly context: CanvasRenderingContext2D;
  private readonly texture: CanvasTexture;
  private highway?: NoteHighway;
  private chart?: Chart;
  private preview: Preview = 'piu';
  private lastTime = NaN;
  private lastLights = -1;
  private lastPalette?: ArrowPalette;
  private lastScrollMode?: HighwaySettings['scrollMode'];
  private lastScrollRate = NaN;
  private lastLayout?: LaneRect;

  constructor(private readonly settings: HighwaySettings, screen: HTMLCanvasElement) {
    this.object.name = 'Arcade score display';
    this.object.position.z = -arcadeDistanceRange.initial;
    // The multiview panel is also the cabinet texture, including both HUD bars.
    screen.width = width;
    screen.height = height;
    this.context = screen.getContext('2d')!;
    this.texture = new CanvasTexture(screen);
    this.texture.colorSpace = SRGBColorSpace;
    this.texture.generateMipmaps = false;
    this.texture.minFilter = LinearFilter;
    const frame = new MeshStandardMaterial({ color: 0x262b42, metalness: 0.63, roughness: 0.38 });
    const face = new MeshStandardMaterial({ color: 0x0b101e, roughness: 0.57 });
    const trim = new MeshBasicMaterial({ color: 0x6e7bf2, toneMapped: false });
    const box = (w: number, h: number, d: number, y: number, z: number, material: MeshStandardMaterial | MeshBasicMaterial) => {
      const mesh = new Mesh(new BoxGeometry(w, h, d), material);
      mesh.position.set(0, y, z);
      mesh.castShadow = true;
      this.object.add(mesh);
    };
    const centerY = 1.55;
    box(0.68, 0.085, 0.48, 0.0425, -0.11, frame);
    box(0.27, 1.12, 0.21, 0.6, -0.13, frame);
    box(screenWidth + 0.14, screenHeight + 0.13, 0.115, centerY, -0.072, frame);
    box(screenWidth + 0.062, screenHeight + 0.064, 0.034, centerY, -0.009, face);
    box(screenWidth * 0.56, 0.012, 0.011, centerY - screenHeight / 2 - 0.028, 0.015, trim);
    const glass = new Mesh(new PlaneGeometry(screenWidth, screenHeight),
      new MeshBasicMaterial({ map: this.texture, toneMapped: false }));
    glass.position.set(0, centerY, 0.012);
    this.object.add(glass);
  }

  setChart(chart: Chart, preview: Preview): void {
    this.chart = chart;
    this.preview = preview;
    this.highway ??= new NoteHighway(this.playfield, chart, this.settings, this.field);
    this.highway.setChart(chart, preview);
    this.lastTime = NaN;
  }

  render(time: number, active: readonly boolean[], combo: number): void {
    if (!this.highway || !this.chart) return;
    const flags = active.reduce((value, hit, index) => value | (Number(hit) << index), 0);
    const { palette, arcadeScrollRate, scrollMode } = this.settings;
    const layout = this.settings.arcadeLayouts[this.chart.mode];
    if (this.lastTime === time && this.lastLights === flags && this.lastPalette === palette
      && this.lastScrollMode === scrollMode && this.lastScrollRate === arcadeScrollRate && this.lastLayout === layout) return;
    this.lastTime = time;
    this.lastLights = flags;
    this.lastPalette = palette;
    this.lastScrollMode = scrollMode;
    this.lastScrollRate = arcadeScrollRate;
    this.lastLayout = layout;
    this.field.width = layout.width;
    this.field.height = layout.height;
    // Reflow the lanes instead of stretching the arrow sprites.
    this.field.maxArrowRadius = Math.min(32, 16 * layout.width / defaultLaneWidth[this.chart.mode]);
    this.field.receptorY = Math.max(28, Math.ceil(this.field.maxArrowRadius * 1.3));
    this.highway.render(time, active);
    const ctx = this.context;
    const { width: fieldWidth, height: fieldHeight } = this.field;
    const fieldX = layout.x;
    const fieldY = hudHeight + layout.y;
    ctx.fillStyle = '#131622';
    ctx.fillRect(0, 0, width, height);
    ctx.fillStyle = '#0b101c';
    ctx.fillRect(fieldX, fieldY, fieldWidth, fieldHeight);
    ctx.drawImage(this.playfield, fieldX, fieldY);
    ctx.fillStyle = '#222a4c';
    ctx.fillRect(0, 0, width, hudHeight);
    ctx.fillRect(0, height - hudHeight, width, hudHeight);
    ctx.textBaseline = 'middle';
    ctx.font = 'bold 19px "Segoe UI", "Microsoft YaHei", sans-serif';
    ctx.fillStyle = '#f3f5fa';
    ctx.textAlign = 'left';
    ctx.fillText(this.chart.title, 20, hudHeight / 2, 457);
    ctx.textAlign = 'right';
    ctx.fillStyle = '#9faeec';
    ctx.font = 'bold 14px Consolas, monospace';
    ctx.fillText(`${this.chart.coop ? 'CO-OP' : this.chart.mode === 'double' ? 'DOUBLE' : 'SINGLE'}  ·  AUTO`, 620, hudHeight / 2);
    ctx.textAlign = 'left';
    ctx.fillStyle = '#b0bfeb';
    ctx.fillText(`${bpmLabel(this.chart, time)}  ·  ${this.preview === 'e5' ? 'E5' : 'PIU'}`, 20, height - hudHeight / 2);
    ctx.textAlign = 'right';
    ctx.fillStyle = '#80f1da';
    ctx.font = 'bold 20px Consolas, monospace';
    ctx.fillText(`${combo} COMBO`, 620, height - hudHeight / 2);
    this.texture.needsUpdate = true;
  }
}
