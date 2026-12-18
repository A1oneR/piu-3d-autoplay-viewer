import { t } from '../ui/i18n';
import {
  ACESFilmicToneMapping, AmbientLight, BoxGeometry, CanvasTexture, CircleGeometry, Color, CylinderGeometry,
  DirectionalLight, ExtrudeGeometry, Fog, GridHelper, Group, HemisphereLight, MathUtils, Mesh, MeshBasicMaterial,
  BufferGeometry, LineBasicMaterial, LineSegments, CurvePath, LineCurve3, QuadraticBezierCurve3, TubeGeometry,
  MeshStandardMaterial, PCFShadowMap, PerspectiveCamera, PlaneGeometry, PointLight, Scene,
  Shape, SRGBColorSpace, Vector3, WebGLRenderer,
} from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import {
  BAR_GRIPS, BAR_RADIUS, RAIL_HALF_WIDTH, DECK_CENTERS, DECK_SPACING, PIU_MIDDLE_DEPTH, PIU_CENTER_DEPTH, PIU_GAP,
  PIU_CORNER_DEPTH, PIU_SURFACE_DEPTH,
  E5_DECK_CENTERS, E5_DECK_WIDTH, E5_PAD_TOP,
  E5_PADS, PAD_PITCH, PAD_POSITIONS, PAD_TOP, PIU_PANEL_WIDTH, arcadeDistanceRange, e5PanelOutline,
} from './layout';
import type { Mode, Preview, StageStyle } from './layout';
import { Room } from './Room';
import type { ViewerPreferences } from '../storage/viewerStorage';
import type { Chart } from '../engine/chart';
import type { HighwaySettings } from '../ui/NoteHighway';
import { ArcadeDisplay } from './ArcadeDisplay';
import { drawPanelArrow, LANE_COLORS } from './PanelArrow';

const metal = new MeshStandardMaterial({ color: 0x36364c, metalness: 0.69, roughness: 0.39 });
const rubber = new MeshStandardMaterial({ color: 0x18182a, metalness: 0.28, roughness: 0.78 });
const rail = new MeshStandardMaterial({ color: 0xe31327, metalness: 0.31, roughness: 0.29 });
const railHardware = new MeshStandardMaterial({ color: 0x7c829f, metalness: 0.77, roughness: 0.32 });

const e5Trim = new MeshStandardMaterial({ color: 0x2edbbd, emissive: 0x23bcac, emissiveIntensity: 1.3, metalness: 0.42 });
function arrowTexture(color: string, pad: number): CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 128;
  const context = canvas.getContext('2d')!;
  context.strokeStyle = color;
  context.lineWidth = 3;
  context.globalAlpha = 0.4;
  context.strokeRect(9, 9, 110, 110);
  context.globalAlpha = 1;
  drawPanelArrow(context, pad, 64, 64, 30, color, 'note');
  const texture = new CanvasTexture(canvas);
  texture.anisotropy = 8;
  texture.colorSpace = SRGBColorSpace;
  return texture;
}
const arrowTextures = LANE_COLORS.map(arrowTexture);

function box(parent: Group, material: MeshStandardMaterial, w: number, h: number, d: number, x: number, y: number, z: number): Mesh {
  const mesh = new Mesh(new BoxGeometry(w, h, d), material);
  mesh.position.set(x, y, z);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  parent.add(mesh);
  return mesh;
}

function tube(parent: Group, a: Vector3, b: Vector3, radius: number, material: MeshStandardMaterial): void {
  const delta = b.clone().sub(a);
  const mesh = new Mesh(new CylinderGeometry(radius, radius, delta.length(), 20), material);
  mesh.position.copy(a).lerp(b, 0.5);
  mesh.quaternion.setFromUnitVectors(new Vector3(0, 1, 0), delta.normalize());
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  parent.add(mesh);
}

type Deck = { object: Group; lamps: MeshStandardMaterial[] };

function addPadGlyph(deck: Group, point: Vector3, pad: number, size: number) {
  const glyph = new Mesh(new PlaneGeometry(size, size), new MeshBasicMaterial({
    map: arrowTextures[pad % 5], toneMapped: false, transparent: true,
    depthWrite: false, opacity: 0.91, polygonOffset: true, polygonOffsetFactor: -3,
  }));
  glyph.rotation.x = -Math.PI / 2;
  glyph.position.copy(point);
  glyph.position.y += 0.001;
  deck.add(glyph);
  return glyph;
}

function piuDeck(mode: Mode): Deck {
  const object = new Group();
  object.name = `PIU ${mode}`;
  const silver = new MeshStandardMaterial({ color: 0xbec6d0, metalness: 0.36, roughness: 0.38 });
  const steel = new MeshStandardMaterial({ color: 0x858d9c, metalness: 0.55, roughness: 0.34 });
  const depth = PIU_SURFACE_DEPTH;
  const rear = 0.235;
  const middle = PIU_MIDDLE_DEPTH - PIU_GAP;
  const fillerEnd = (depth - PIU_GAP) / 2;
  const fillerStart = PIU_CENTER_DEPTH / 2 + PIU_GAP;
  for (const x of DECK_CENTERS[mode]) {
    box(object, rubber, DECK_SPACING - 0.008, PAD_TOP - 0.046, depth + rear + 0.03, x, (PAD_TOP - 0.046) / 2, rear / 2);
    box(object, steel, DECK_SPACING - 0.012, 0.035, depth + rear + 0.025, x, PAD_TOP - 0.029, rear / 2);
    box(object, silver, PAD_PITCH * 3, 0.016, rear, x, PAD_TOP - 0.009, (depth + rear) / 2);
    for (const sign of [-1, 1]) {
      box(object, silver, PIU_PANEL_WIDTH, 0.024, middle, x + sign * PAD_PITCH, PAD_TOP - 0.012, 0);
      box(object, silver, PIU_PANEL_WIDTH, 0.024, fillerEnd - fillerStart, x, PAD_TOP - 0.012,
        sign * (fillerStart + fillerEnd) / 2);
    }
  }
  const lamps = PAD_POSITIONS[mode].map((point, i) => {
    const center = i % 5 === 2;
    const material = new MeshStandardMaterial({
      color: 0x111628, emissive: LANE_COLORS[i % 5], emissiveIntensity: 0.045, metalness: 0.27, roughness: 0.44,
    });
    box(object, material, PIU_PANEL_WIDTH, 0.024, center ? PIU_CENTER_DEPTH : PIU_CORNER_DEPTH, point.x, PAD_TOP - 0.012, point.z);
    addPadGlyph(object, point, i, 0.25);
    return material;
  });

  for (const [index, grips] of BAR_GRIPS[mode].entries()) {
    const bar = new Group();
    bar.name = `PIU ${index + 1}P rail`;
    const x = DECK_CENTERS[mode][index];
    const { y, z } = grips[0];
    const path = new CurvePath<Vector3>();
    const points: Vector3[] = [];
    for (const sign of [-1, 1]) {
      const outer = mode === 'single' || sign === (index === 0 ? -1 : 1);
      const side = x + sign * RAIL_HALF_WIDTH;
      const base = new Vector3(side, PAD_TOP, z);
      const upright = [base];
      if (outer) upright.push(new Vector3(side, y - 0.68, z),
        new Vector3(side - sign * 0.181, y - 0.345, z), new Vector3(side, y - 0.218, z));
      upright.push(new Vector3(side, y, z));
      points.push(...(sign < 0 ? upright : upright.reverse()));
      box(bar, railHardware, 0.094, 0.014, 0.092, side, PAD_TOP + 0.007, z);
      tube(bar, base, base.clone().setY(PAD_TOP + 0.035), BAR_RADIUS * 1.45, railHardware);
    }
    // Trim each straight segment to a tangent rounded corner.
    let from = points[0];
    for (let i = 1; i < points.length - 1; i++) {
      const corner = points[i];
      const inset = corner.y === y ? 0.05 : 0.06;
      const start = corner.clone().lerp(points[i - 1], inset / corner.distanceTo(points[i - 1]));
      const end = corner.clone().lerp(points[i + 1], inset / corner.distanceTo(points[i + 1]));
      path.add(new LineCurve3(from, start));
      path.add(new QuadraticBezierCurve3(start, corner, end));
      from = end;
    }
    path.add(new LineCurve3(from, points[points.length - 1]));
    const frame = new Mesh(new TubeGeometry(path, 128, BAR_RADIUS, 14, false), rail);
    frame.castShadow = true;
    bar.add(frame);
    tube(bar, grips[0], grips[1], BAR_RADIUS * 1.14, rubber);
    object.add(bar);
  }
  return { object, lamps };
}

function e5Deck(mode: Mode): Deck & { setCenterScale(scale: number): void } {
  const object = new Group();
  object.name = `E5 ${mode}`;
  for (const x of E5_DECK_CENTERS[mode]) {
    box(object, rubber, E5_DECK_WIDTH, 0.064, E5_DECK_WIDTH, x, 0.032, 0);
    box(object, metal, 0.919, 0.031, 0.919, x, 0.071, 0);
    for (const edge of [-1, 1]) {
      box(object, e5Trim, 0.873, 0.008, 0.012, x, 0.058, edge * 0.469);
      box(object, e5Trim, 0.012, 0.008, 0.873, x + edge * 0.469, 0.058, 0);
    }
  }

  const palette = [0x787dff, 0x45c8ee, 0x6debd0, 0x45c8ee, 0x787dff];
  const panels = E5_PADS[mode].map((point, i) => {
    const color = palette[i % 5];
    const middle = i % 5 === 2;
    const material = new MeshStandardMaterial({ color: new Color(color).multiplyScalar(0.21), emissive: color,
      emissiveIntensity: 0.12, metalness: 0.32, roughness: 0.4 });
    const deckX = E5_DECK_CENTERS[mode][Math.floor(i / 5)];
    const tile = new Mesh(new BufferGeometry(), material);
    tile.position.set(deckX, E5_PAD_TOP - 0.019, 0);
    tile.rotation.x = -Math.PI / 2;
    tile.receiveShadow = true;
    object.add(tile);
    const glyph = addPadGlyph(object, point, i, middle ? 0.162 : 0.245);
    return { tile, glyph, material };
  });
  const lines = new LineSegments(new BufferGeometry(), new LineBasicMaterial({ color: 0x28263e }));
  object.add(lines);
  let currentScale = 0;
  const setCenterScale = (scale: number) => {
    if (currentScale === scale) return;
    currentScale = scale;
    const seams: Vector3[] = [];
    for (const [i, { tile, glyph }] of panels.entries()) {
      const vertices = e5PanelOutline(i, 0, scale);
      const outline = new Shape();
      for (const [index, [x, z]] of vertices.entries()) {
        if (index === 0) outline.moveTo(x, -z);
        else outline.lineTo(x, -z);
        const [nextX, nextZ] = vertices[(index + 1) % vertices.length];
        seams.push(new Vector3(tile.position.x + x, E5_PAD_TOP + 0.0007, z),
          new Vector3(tile.position.x + nextX, E5_PAD_TOP + 0.0007, nextZ));
      }
      outline.closePath();
      tile.geometry.dispose();
      tile.geometry = new ExtrudeGeometry(outline, { depth: 0.019, bevelEnabled: false });
      if (i % 5 === 2) glyph.scale.setScalar(scale);
    }
    lines.geometry.dispose();
    lines.geometry = new BufferGeometry().setFromPoints(seams);
  };
  setCenterScale(1);
  return { object, lamps: panels.map(panel => panel.material), setCenterScale };
}

export class Stage {
  readonly scene = new Scene();
  readonly renderer: WebGLRenderer;
  private readonly camera = new PerspectiveCamera(35, 1, 0.05, 50);
  private readonly angles = [30, 29, 34].map(fov => new PerspectiveCamera(fov, 1, 0.05, 50));
  private readonly multiView = document.getElementById('multi-view')!;
  private readonly cells = this.multiView.querySelectorAll<HTMLElement>('.angle');
  private readonly controls: OrbitControls;
  private readonly display: ArcadeDisplay;
  private readonly decks = {
    piu: { single: piuDeck('single'), double: piuDeck('double') },
    e5: { single: e5Deck('single'), double: e5Deck('double') },
  };
  private mode: Mode = 'single';
  private coop = false;
  private preview: Preview = 'piu';
  private measuredWidth = 0;
  private measuredHeight = 0;
  private readonly keyLight = new DirectionalLight(0xebdeff, 3.1);
  private readonly edge = new PointLight(0x9566ff, 50, 11, 2);
  private readonly fill = new PointLight(0x59cadf, 12, 9, 2);
  private readonly sky = new HemisphereLight(0xbac2fb, 0x2b1938, 1.05);
  private readonly darkStage = new Group();
  private readonly rooms = new Map<StageStyle, Room>();
  private room?: Room;
  cameraMoving = false;
  private quality?: ViewerPreferences['quality'];
  private lastShadow = -Infinity;
  private multiActive = false;
  private resolutionScale = 1;
  private sampleStart = 0;
  private sampleFrames = 0;
  private fastWindows = 0;

  constructor(private readonly container: HTMLElement, settings: HighwaySettings, onDisplayDirty?: () => void) {
    this.display = new ArcadeDisplay(settings, this.multiView.querySelector<HTMLCanvasElement>('#multi-score')!, onDisplayDirty);
    this.renderer = new WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    this.renderer.outputColorSpace = SRGBColorSpace;
    this.renderer.toneMapping = ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.17;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = PCFShadowMap;
    this.renderer.domElement.setAttribute('aria-label', t('可旋转缩放的 3D 踏板舞台'));
    container.prepend(this.renderer.domElement);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.addEventListener('change', () => { this.cameraMoving = true; });
    this.controls.enablePan = false;
    this.controls.minDistance = 2.1;
    this.controls.maxDistance = 9;
    this.controls.maxPolarAngle = Math.PI / 2 - 0.035;
    this.scene.background = new Color(0x161325);
    this.scene.fog = new Fog(0x161325, 6, 15);

    const floor = new Mesh(new PlaneGeometry(40, 40), new MeshStandardMaterial({ color: 0x171725, roughness: 0.89 }));
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = -0.018;
    floor.receiveShadow = true;
    const platformOutline = new Mesh(new CircleGeometry(2.12, 96), new MeshBasicMaterial({ color: 0x282036 }));
    platformOutline.rotation.x = -Math.PI / 2;
    platformOutline.position.y = -0.017;
    const grid = new GridHelper(22, 44, 0x433658, 0x302740);
    grid.position.y = -0.015;
    this.darkStage.add(floor, platformOutline, grid);
    this.scene.add(this.darkStage, this.display.object);
    for (const decks of Object.values(this.decks)) this.scene.add(decks.single.object, decks.double.object);

    const key = this.keyLight;
    key.position.set(-3, 6, -4);
    key.castShadow = true;
    key.shadow.mapSize.set(2048, 2048);
    key.shadow.camera.left = key.shadow.camera.bottom = -3.6;
    key.shadow.camera.right = key.shadow.camera.top = 3.6;
    key.shadow.camera.far = 18;
    key.shadow.bias = -0.00025;
    key.shadow.normalBias = 0.018;
    key.shadow.radius = 3;
    this.edge.position.set(2.6, 2.4, 3.1);
    this.fill.position.set(-2.7, 1.0, -1.2);
    this.scene.add(key, this.edge, this.fill, this.sky, new AmbientLight(0x8b80b7, 0.28));
    this.setMode('single');
  }

  gpuName(): string | undefined {
    const gl = this.renderer.getContext();
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    if (!ext) return;
    const name = String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL));
    return name.replace(/^ANGLE\s*\([^,]+,\s*/, '').replace(/\s*(?:\(0x[\da-f]+\)|Direct3D|, D3D).*$/i, '');
  }

  setStyle(style: StageStyle): void {
    if (this.room) this.scene.remove(this.room.group);
    this.darkStage.visible = style === 'dark';
    this.room = this.rooms.get(style);
    if (style !== 'dark') {
      if (!this.room) {
        this.room = new Room(style === 'arcade');
        this.rooms.set(style, this.room);
      }
      this.scene.add(this.room.group);
    }
    const bright = style === 'bright', arcade = style === 'arcade';
    const background = bright ? 0xd9eeff : arcade ? 0x191433 : 0x161325;
    this.scene.background = new Color(background);
    this.scene.fog = new Fog(background, 6, bright ? 24 : 15);
    this.keyLight.color.set(bright ? 0xfff3dc : 0xebdeff);
    this.sky.color.set(bright ? 0xf1fbff : 0xbac2fb);
    this.sky.groundColor.set(bright ? 0xcad6f4 : 0x2b1938);
    this.sky.intensity = bright ? 1.65 : 1.05;
    this.edge.color.set(bright ? 0xffebce : arcade ? 0xff459e : 0x9566ff);
    this.edge.intensity = bright ? 18 : 50;
    this.fill.color.set(bright ? 0xd5edff : 0x59cadf);
  }

  setMode(mode: Mode, preview: Preview = this.preview, coop = false): void {
    const changed = mode !== this.mode || this.coop !== coop;
    this.coop = coop;
    this.mode = mode;
    this.preview = preview;
    for (const [style, decks] of Object.entries(this.decks)) {
      decks.single.object.visible = style === preview && mode === 'single';
      decks.double.object.visible = style === preview && mode === 'double';
    }
    if (changed || !this.measuredWidth) this.resetCamera();
  }

  setE5CenterScale(scale: number): void {
    this.decks.e5.single.setCenterScale(scale);
    this.decks.e5.double.setCenterScale(scale);
  }

  resetCamera(): void {
    const scale = this.mode === 'single' ? 1.18 : 1.36;
    if (this.display.object.visible) {
      const targetZ = -0.37 + this.displayFocusOffset();
      this.controls.target.set(0, 1.02, targetZ);
      this.camera.position.set((this.coop ? -1.75 : -3.1) * scale, 1.02 + 1.52 * scale, (this.coop ? 4.15 : 3.32) * scale + targetZ);
    } else {
      this.controls.target.set(0, 0.89, 0);
      this.camera.position.set(-2.57 * scale, 0.89 + 1.52 * scale, -3.48 * scale);
    }
    this.fitCamera(this.container.clientWidth / Math.max(1, this.container.clientHeight));
    this.controls.update();
  }

  setDisplayVisible(visible: boolean): void {
    const previousFocus = this.displayFocusOffset();
    this.display.object.visible = visible;
    this.reframeDisplay(previousFocus);
  }

  setDisplayDistance(distance: number): void {
    const previousFocus = this.displayFocusOffset();
    this.display.object.position.z = -MathUtils.clamp(distance, arcadeDistanceRange.min, arcadeDistanceRange.max);
    if (this.display.object.visible) this.reframeDisplay(previousFocus);
  }

  private displayFocusOffset(): number {
    return this.display.object.visible ? (this.display.object.position.z + arcadeDistanceRange.initial) * 0.35 : 0;
  }

  private reframeDisplay(previousFocus: number): void {
    const offset = this.displayFocusOffset() - previousFocus;
    this.controls.target.z += offset;
    this.camera.position.z += offset;
    this.fitCamera(this.container.clientWidth / Math.max(1, this.container.clientHeight));
    this.controls.update();
  }

  setPadActive(padIndex: number, isActive: boolean): void {
    const deck = this.decks[this.preview][this.mode];
    const lamp = deck.lamps[padIndex];
    if (!lamp) return;
    lamp.emissiveIntensity = isActive ? 2.15 : this.preview === 'piu' ? 0.045 : 0.12;
  }

  setDisplayChart(chart: Chart, preview: Preview): void {
    this.display.setChart(chart, preview);
  }

  // Use real frame intervals, independent of playback rate. Require sustained
  // headroom before raising resolution again to avoid resizing on transient spikes.
  private tuneResolution(now: number, target: number): void {
    const elapsed = now - this.sampleStart;
    if (elapsed < 1000) {
      this.sampleFrames++;
      return;
    }
    const fps = (this.sampleFrames + 1) * 1000 / elapsed;
    this.sampleFrames = 0;
    this.sampleStart = now;
    this.fastWindows = elapsed < 1250 && fps >= target * 0.96 ? this.fastWindows + 1 : 0;
    if (elapsed < 1250 && fps < target * 0.8) this.resolutionScale = Math.max(0.7, this.resolutionScale - 0.15);
    if (this.fastWindows >= 5) {
      this.resolutionScale = Math.min(1, this.resolutionScale + 0.15);
      this.fastWindows = 0;
    }
  }

  render(time: number, active: readonly boolean[], combo: number, now: number, quality: ViewerPreferences['quality']): void {
    const { clientWidth: width, clientHeight: height } = this.container;
    if (width <= 0 || height <= 0) return;
    const multi = !this.multiView.hidden;
    const resized = width !== this.measuredWidth || height !== this.measuredHeight;
    const high = quality === 'high';
    const eco = quality === 'eco';
    if (multi !== this.multiActive || quality !== this.quality) {
      this.quality = quality;
      this.multiActive = multi;
      const size = high ? (multi ? 1024 : 2048) : (multi ? 768 : 1024);
      const shadow = this.keyLight.shadow;
      this.keyLight.castShadow = !eco;
      shadow.map?.dispose();
      shadow.map = null;
      shadow.mapSize.setScalar(size);
      shadow.radius = size * 3 / 2048;
      this.lastShadow = -Infinity;
      this.resolutionScale = 1;
      this.sampleStart = now;
      this.sampleFrames = this.fastWindows = 0;
    } else if (multi || !high) this.tuneResolution(now, eco ? 30 : 60);
    // Reuse the light-space depth map across cameras and between frames.
    const refreshShadow = !eco && (high || now - this.lastShadow >= 32);
    this.renderer.shadowMap.autoUpdate = refreshShadow;
    if (refreshShadow) this.lastShadow = now;
    const dpr = window.devicePixelRatio || 1;
    const cap = high ? (multi ? 1.5 : 2) : eco ? 1 : (multi ? 1 : 1.25);
    const budget = high ? Infinity : eco ? 650000 : 1500000;
    const ratio = Math.min(dpr, cap, Math.sqrt(budget / (width * height))) * this.resolutionScale;
    if (resized || this.renderer.getPixelRatio() !== ratio) {
      this.measuredWidth = width;
      this.measuredHeight = height;
      this.renderer.setDrawingBufferSize(width, height, ratio);
      if (resized) this.fitCamera(width / height);
    }
    this.cameraMoving = false;
    this.controls.enabled = !multi;
    if (this.display.object.visible || multi) this.display.render(time, active, combo);
    if (multi) return this.renderAngles(width, height);
    this.controls.update();
    this.room?.frame(this.camera.position);
    this.renderer.render(this.scene, this.camera);
  }

  private renderAngles(width: number, height: number): void {
    const renderer = this.renderer;
    const display = this.display.object;
    const visible = display.visible;
    const shadows = renderer.shadowMap.autoUpdate;
    const autoUpdate = this.scene.matrixWorldAutoUpdate;
    const double = this.mode === 'double';
    const offset = visible ? this.displayFocusOffset() : 0;
    renderer.setScissorTest(true);
    try {
      // The pose and stage are identical across the three camera passes.
      if (autoUpdate) this.scene.updateMatrixWorld();
      this.scene.matrixWorldAutoUpdate = false;
      for (const [i, camera] of this.angles.entries()) {
        const cell = this.cells[i];
        const w = cell.clientWidth, h = cell.clientHeight;
        if (!w || !h) continue;
        const x = cell.offsetLeft, y = height - cell.offsetTop - h;
        renderer.setViewport(x, y, w, h);
        renderer.setScissor(x, y, w, h);
        // Only the rear view includes the cabinet. Keep the front and foot shots clear.
        display.visible = i === 0 && visible;
        camera.aspect = w / h;
        if (i === 2) {
          camera.position.set(0, 2.78, 1.64);
          camera.lookAt(0, 0.36, 0);
          camera.zoom = Math.min(1.04, camera.aspect / (double ? 1.48 : 0.93));
        } else {
          const rear = i === 0;
          const z = rear && visible ? -0.33 + offset : 0.04;
          camera.position.set(rear ? -2.75 : this.coop ? 0 : -2.22, rear ? 2.22 : 1.93, z + (rear ? 3.81 : this.coop ? -4.6 : -4.03));
          camera.lookAt(0, display.visible ? 0.92 : 0.86, z);
          const minAspect = (double ? 1.10 : 0.78) + (display.visible ? 0.3 - offset : 0);
          const framing = display.visible ? (double ? 0.81 : 0.88) / (1 + Math.max(0, -offset) * 0.3) : 1;
          camera.zoom = Math.min(framing, camera.aspect / minAspect);
        }
        camera.updateProjectionMatrix();
        this.room?.frame(camera.position);
        renderer.render(this.scene, camera);
        renderer.shadowMap.autoUpdate = false;
      }
    } finally {
      display.visible = visible;
      this.scene.matrixWorldAutoUpdate = autoUpdate;
      renderer.shadowMap.autoUpdate = shadows;
      renderer.setScissorTest(false);
      renderer.setViewport(0, 0, width, height);
    }
  }

  private fitCamera(aspect: number): void {
    this.camera.aspect = Math.max(0.1, aspect);
    const single = this.mode === 'single';
    const minimumAspect = this.display.object.visible ? (single ? 0.77 : 0.91) : (single ? 0.59 : 0.76);
    const addedDistance = this.display.object.visible ? Math.max(0, -this.display.object.position.z - arcadeDistanceRange.initial) : 0;
    this.camera.zoom = Math.max(0.25, Math.min(1, aspect / minimumAspect) / (1 + addedDistance * 0.24));
    this.camera.updateProjectionMatrix();
  }
}
