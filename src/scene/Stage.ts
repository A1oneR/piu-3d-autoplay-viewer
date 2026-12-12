import { t } from '../ui/i18n';
import {
  ACESFilmicToneMapping, AmbientLight, BoxGeometry, CanvasTexture, CircleGeometry, Color, CylinderGeometry,
  DirectionalLight, ExtrudeGeometry, Fog, GridHelper, Group, HemisphereLight, MathUtils, Mesh, MeshBasicMaterial,
  BufferGeometry, LineBasicMaterial, LineSegments,
  MeshStandardMaterial, PCFShadowMap, PerspectiveCamera, PlaneGeometry, PointLight, Scene, SphereGeometry,
  Shape, SRGBColorSpace, Vector3, WebGLRenderer,
} from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import {
  BAR_GRIPS, BAR_RADIUS, DECK_CENTERS, E5_DECK_CENTERS, E5_DECK_WIDTH, E5_PAD_TOP,
  E5_PADS, PAD_COLORS, PAD_PITCH, PAD_POSITIONS, PAD_TOP, PIU_PANEL_WIDTH, arcadeDistanceRange, e5PanelOutline,
} from './layout';
import type { Mode, Preview } from './layout';
import type { Chart } from '../engine/chart';
import type { HighwaySettings } from '../ui/NoteHighway';
import { ArcadeDisplay } from './ArcadeDisplay';
import { drawPanelArrow, LANE_COLORS } from './PanelArrow';

const metal = new MeshStandardMaterial({ color: 0x36364c, metalness: 0.69, roughness: 0.39 });
const rubber = new MeshStandardMaterial({ color: 0x18182a, metalness: 0.28, roughness: 0.78 });
const rail = new MeshStandardMaterial({ color: 0xbb2b50, metalness: 0.49, roughness: 0.29 });
const railHardware = new MeshStandardMaterial({ color: 0x7c829f, metalness: 0.77, roughness: 0.32 });
const trim = new MeshStandardMaterial({ color: 0x8d51e6, emissive: 0x8541ed, emissiveIntensity: 1.8, metalness: 0.3 });
const e5Trim = new MeshStandardMaterial({ color: 0x2edbbd, emissive: 0x23bcac, emissiveIntensity: 1.3, metalness: 0.42 });
const arrowTextures = LANE_COLORS.map((color, pad) => {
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
  texture.colorSpace = SRGBColorSpace;
  return texture;
});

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

function addPadGlyph(deck: Group, point: Vector3, pad: number, size: number): Mesh {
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
  for (const x of DECK_CENTERS[mode]) {
    box(object, rubber, 1.055, 0.094, 1.16, x, 0.047, 0.025);
    box(object, metal, 1.04, 0.061, 1.04, x, 0.122, 0);
    for (const edge of [-1, 1]) {
      box(object, trim, 0.92, 0.011, 0.011, x, 0.078, edge * 0.581 + 0.025);
      box(object, trim, 0.01, 0.011, 0.88, x + edge * 0.527, 0.078, 0.025);
    }
    for (const [col, row] of [[0, -1], [-1, 0], [1, 0], [0, 1]]) {
      box(object, rubber, 0.31, 0.02, 0.31, x + col * PAD_PITCH, PAD_TOP - 0.011, row * PAD_PITCH);
    }
  }

  const lamps = PAD_POSITIONS[mode].map((point, i) => {
    const color = PAD_COLORS[i % 5];
    const material = new MeshStandardMaterial({
      color: new Color(color).multiplyScalar(0.28), emissive: color,
      emissiveIntensity: 0.12, metalness: 0.32, roughness: 0.34,
    });
    box(object, material, PIU_PANEL_WIDTH, 0.031, PIU_PANEL_WIDTH, point.x, point.y - 0.0155, point.z);
    addPadGlyph(object, point, i, 0.258);
    return material;
  });

  for (const [index, grips] of BAR_GRIPS[mode].entries()) {
    const bar = new Group();
    bar.name = `PIU ${index + 1}P rail`;
    tube(bar, grips[0], grips[1], BAR_RADIUS, rail);
    for (const grip of grips) {
      const bottom = new Vector3(grip.x, 0.088, grip.z - 0.102);
      const bend = new Vector3(grip.x, grip.y - 0.10, grip.z);
      tube(bar, bottom, bend, BAR_RADIUS, rail);
      tube(bar, bend, grip, BAR_RADIUS, rail);
      const end = new Mesh(new SphereGeometry(BAR_RADIUS, 18, 12), rail);
      end.position.copy(grip);
      end.castShadow = true;
      bar.add(end);
      box(bar, railHardware, 0.107, 0.047, 0.20, bottom.x, bottom.y, bottom.z);
    }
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
  private readonly controls: OrbitControls;
  private readonly display: ArcadeDisplay;
  private readonly decks = {
    piu: { single: piuDeck('single'), double: piuDeck('double') },
    e5: { single: e5Deck('single'), double: e5Deck('double') },
  };
  private mode: Mode = 'single';
  private preview: Preview = 'piu';
  private measuredWidth = 0;
  private measuredHeight = 0;

  constructor(private readonly container: HTMLElement, settings: HighwaySettings) {
    this.display = new ArcadeDisplay(settings);
    this.renderer = new WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    this.renderer.outputColorSpace = SRGBColorSpace;
    this.renderer.toneMapping = ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.17;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = PCFShadowMap;
    this.renderer.domElement.setAttribute('aria-label', t('可旋转缩放的 3D 踏板舞台'));
    container.prepend(this.renderer.domElement);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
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
    this.scene.add(floor, platformOutline, grid, this.display.object);
    for (const decks of Object.values(this.decks)) this.scene.add(decks.single.object, decks.double.object);

    const key = new DirectionalLight(0xebdeff, 3.1);
    key.position.set(-3, 6, -4);
    key.castShadow = true;
    key.shadow.mapSize.set(2048, 2048);
    key.shadow.camera.left = key.shadow.camera.bottom = -3.6;
    key.shadow.camera.right = key.shadow.camera.top = 3.6;
    key.shadow.camera.far = 18;
    key.shadow.bias = -0.00025;
    key.shadow.normalBias = 0.018;
    key.shadow.radius = 3;
    const edge = new PointLight(0x9566ff, 50, 11, 2);
    edge.position.set(2.6, 2.4, 3.1);
    const fill = new PointLight(0x59cadf, 12, 9, 2);
    fill.position.set(-2.7, 1.0, -1.2);
    this.scene.add(key, edge, fill, new HemisphereLight(0xbac2fb, 0x2b1938, 1.05), new AmbientLight(0x8b80b7, 0.28));
    this.setMode('single');
  }

  setMode(mode: Mode, preview: Preview = this.preview): void {
    const changed = mode !== this.mode;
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
      this.camera.position.set(-3.1 * scale, 1.02 + 1.52 * scale, 3.32 * scale + targetZ);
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
    const lamp = this.decks[this.preview][this.mode].lamps[padIndex];
    if (!lamp) return;
    lamp.emissiveIntensity = isActive ? 2.15 : 0.12;
  }

  setDisplayChart(chart: Chart, preview: Preview): void {
    this.display.setChart(chart, preview);
  }

  render(time: number, active: readonly boolean[], combo: number): void {
    const { clientWidth: width, clientHeight: height } = this.container;
    if (width <= 0 || height <= 0) return;
    if (width !== this.measuredWidth || height !== this.measuredHeight) {
      this.measuredWidth = width;
      this.measuredHeight = height;
      this.renderer.setSize(width, height, false);
      this.fitCamera(width / height);
    }
    this.controls.update();
    if (this.display.object.visible) this.display.render(time, active, combo);
    this.renderer.render(this.scene, this.camera);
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
