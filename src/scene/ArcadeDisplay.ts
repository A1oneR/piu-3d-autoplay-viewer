import { defaultLaneWidth, screenArea } from './arcadeLayout';
import type { ArcadeStyle, DancerStudioProfile, LaneRect } from './arcadeLayout';
import {
  BoxGeometry, CanvasTexture, Group, LinearFilter, Mesh, MeshBasicMaterial, MeshStandardMaterial,
  PlaneGeometry, SRGBColorSpace,
} from 'three';
import { bpmLabel } from '../engine/timing';
import type { Chart } from '../engine/chart';
import { NoteHighway } from '../ui/NoteHighway';
import type { ArrowPalette, HighwaySettings } from '../ui/NoteHighway';
import { arcadeDistanceRange } from './layout';
import type { Preview } from './layout';
import { DancerStudioDisplay } from './DancerStudioDisplay';

const classicWidth = screenArea.width;
const hudHeight = 32;
const classicHeight = screenArea.height + 2 * hudHeight;
const centerY = 1.55;

const CABINET_DIMS: Record<ArcadeStyle, { canvasW: number; canvasH: number; screenW: number; screenH: number }> = {
  classic: {
    canvasW: classicWidth,
    canvasH: classicHeight,
    screenW: 1.42,
    screenH: 1.42 * classicHeight / classicWidth,
  },
  'dancer-studio': {
    canvasW: DancerStudioDisplay.width,
    canvasH: DancerStudioDisplay.height,
    screenW: 1.74,
    screenH: 1.74 * DancerStudioDisplay.height / DancerStudioDisplay.width,
  },
};

export class ArcadeDisplay {
  readonly object = new Group();
  private readonly playfield = document.createElement('canvas');
  private readonly field = { ...screenArea, receptorY: 28, maxArrowRadius: 16, visibleSeconds: 4.8 };
  private readonly context: CanvasRenderingContext2D;
  private texture: CanvasTexture;
  private readonly glassMaterial: MeshBasicMaterial;
  private readonly frameMesh: Mesh;
  private readonly faceMesh: Mesh;
  private readonly trimMesh: Mesh;
  private readonly glassMesh: Mesh;
  private highway?: NoteHighway;
  private readonly dancerStudio: DancerStudioDisplay;
  private chart?: Chart;
  private preview: Preview = 'piu';
  private appliedStyle: ArcadeStyle;
  private lastStyle?: ArcadeStyle;
  private lastTime = NaN;
  private lastLights = -1;
  private lastPalette?: ArrowPalette;
  private lastScrollMode?: HighwaySettings['scrollMode'];
  private lastScrollRate = NaN;
  private lastLayout?: LaneRect;
  private lastProfile?: DancerStudioProfile;

  constructor(private readonly settings: HighwaySettings, private readonly screen: HTMLCanvasElement, onDirty?: () => void) {
    this.dancerStudio = new DancerStudioDisplay(() => {
      this.lastTime = NaN;
      onDirty?.();
    });
    this.object.name = 'Arcade score display';
    this.object.position.z = -arcadeDistanceRange.initial;
    const style = this.appliedStyle = settings.arcadeStyle;
    const dims = CABINET_DIMS[style];
    // The multiview panel is also the cabinet texture, including both HUD bars.
    screen.width = dims.canvasW;
    screen.height = dims.canvasH;
    this.context = screen.getContext('2d')!;
    this.texture = this.createTexture();
    const frame = new MeshStandardMaterial({ color: 0x262b42, metalness: 0.63, roughness: 0.38 });
    const face = new MeshStandardMaterial({ color: 0x0b101e, roughness: 0.57 });
    const trim = new MeshBasicMaterial({ color: 0x6e7bf2, toneMapped: false });
    const addBox = (w: number, h: number, d: number, y: number, z: number, material: MeshStandardMaterial | MeshBasicMaterial) => {
      const mesh = new Mesh(new BoxGeometry(w, h, d), material);
      mesh.position.set(0, y, z);
      mesh.castShadow = true;
      this.object.add(mesh);
      return mesh;
    };
    addBox(0.68, 0.085, 0.48, 0.0425, -0.11, frame);
    addBox(0.27, 1.12, 0.21, 0.6, -0.13, frame);
    this.frameMesh = addBox(dims.screenW + 0.14, dims.screenH + 0.13, 0.115, centerY, -0.072, frame);
    this.faceMesh = addBox(dims.screenW + 0.062, dims.screenH + 0.064, 0.034, centerY, -0.009, face);
    this.trimMesh = addBox(dims.screenW * 0.56, 0.012, 0.011, centerY - dims.screenH / 2 - 0.028, 0.015, trim);
    this.glassMaterial = new MeshBasicMaterial({ map: this.texture, toneMapped: false });
    this.glassMesh = new Mesh(new PlaneGeometry(dims.screenW, dims.screenH), this.glassMaterial);
    this.glassMesh.position.set(0, centerY, 0.012);
    this.object.add(this.glassMesh);
  }

  private createTexture(): CanvasTexture {
    const texture = new CanvasTexture(this.screen);
    texture.colorSpace = SRGBColorSpace;
    texture.generateMipmaps = false;
    texture.minFilter = LinearFilter;
    return texture;
  }

  private applyCabinetStyle(style: ArcadeStyle): void {
    if (this.appliedStyle === style) return;
    this.appliedStyle = style;
    const dims = CABINET_DIMS[style];

    this.screen.width = dims.canvasW;
    this.screen.height = dims.canvasH;
    this.texture.dispose();
    this.texture = this.createTexture();
    this.glassMaterial.map = this.texture;
    this.glassMaterial.needsUpdate = true;

    this.frameMesh.geometry.dispose();
    this.frameMesh.geometry = new BoxGeometry(dims.screenW + 0.14, dims.screenH + 0.13, 0.115);
    this.faceMesh.geometry.dispose();
    this.faceMesh.geometry = new BoxGeometry(dims.screenW + 0.062, dims.screenH + 0.064, 0.034);
    this.trimMesh.geometry.dispose();
    this.trimMesh.geometry = new BoxGeometry(dims.screenW * 0.56, 0.012, 0.011);
    this.trimMesh.position.set(0, centerY - dims.screenH / 2 - 0.028, 0.015);
    this.glassMesh.geometry.dispose();
    this.glassMesh.geometry = new PlaneGeometry(dims.screenW, dims.screenH);
  }

  setChart(chart: Chart, preview: Preview): void {
    this.chart = chart;
    this.preview = preview;
    this.highway ??= new NoteHighway(this.playfield, chart, this.settings, this.field);
    this.highway.setChart(chart, preview);
    this.dancerStudio.setChart(chart, preview);
    this.lastTime = NaN;
  }

  render(time: number, active: readonly boolean[], combo: number): void {
    if (!this.highway || !this.chart) return;
    const flags = active.reduce((value, hit, index) => value | (Number(hit) << index), 0);
    const { palette, arcadeScrollRate, scrollMode, arcadeStyle, dancerStudioProfile } = this.settings;
    const layout = this.settings.arcadeLayouts[this.chart.mode];
    if (this.lastStyle === arcadeStyle && this.lastTime === time && this.lastLights === flags && this.lastPalette === palette
      && this.lastScrollMode === scrollMode && this.lastScrollRate === arcadeScrollRate && this.lastLayout === layout
      && this.lastProfile === dancerStudioProfile) return;
    this.lastStyle = arcadeStyle;
    this.lastTime = time;
    this.lastLights = flags;
    this.lastPalette = palette;
    this.lastScrollMode = scrollMode;
    this.lastScrollRate = arcadeScrollRate;
    this.lastLayout = layout;
    this.lastProfile = dancerStudioProfile;

    this.applyCabinetStyle(arcadeStyle);

    if (arcadeStyle === 'dancer-studio') {
      this.dancerStudio.render(this.context, time, active, this.settings);
      this.texture.needsUpdate = true;
      return;
    }

    this.field.width = layout.width;
    this.field.height = layout.height;
    // Reflow the lanes instead of stretching the arrow sprites.
    this.field.maxArrowRadius = Math.min(32, 16 * layout.width / defaultLaneWidth[this.chart.mode]);
    this.field.receptorY = Math.max(28, Math.ceil(this.field.maxArrowRadius * 1.3));
    this.highway.render(time, active);
    const ctx = this.context;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    const { width: fieldWidth, height: fieldHeight } = this.field;
    const fieldX = layout.x;
    const fieldY = hudHeight + layout.y;
    ctx.fillStyle = '#131622';
    ctx.fillRect(0, 0, classicWidth, classicHeight);
    ctx.fillStyle = '#0b101c';
    ctx.fillRect(fieldX, fieldY, fieldWidth, fieldHeight);
    ctx.drawImage(this.playfield, fieldX, fieldY);
    ctx.fillStyle = '#222a4c';
    ctx.fillRect(0, 0, classicWidth, hudHeight);
    ctx.fillRect(0, classicHeight - hudHeight, classicWidth, hudHeight);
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
    ctx.fillText(`${bpmLabel(this.chart, time)}  ·  ${this.preview === 'e5' ? 'E5' : 'PIU'}`, 20, classicHeight - hudHeight / 2);
    ctx.textAlign = 'right';
    ctx.fillStyle = '#80f1da';
    ctx.font = 'bold 20px Consolas, monospace';
    ctx.fillText(`${combo} COMBO`, 620, classicHeight - hudHeight / 2);
    this.texture.needsUpdate = true;
  }
}
