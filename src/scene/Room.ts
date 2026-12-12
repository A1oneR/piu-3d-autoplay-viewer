import {
  BoxGeometry, CanvasTexture, CircleGeometry, Color, CylinderGeometry, Group, InstancedMesh, Mesh,
  MeshBasicMaterial, MeshStandardMaterial, Object3D, PlaneGeometry, SRGBColorSpace,
  TorusGeometry, Vector3,
} from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';

const half = Math.PI / 2;
const ink = 0x17182f, pearl = 0xdce4f7, cyan = 0x46edff, pink = 0xff518e, gold = 0xffc556;
const shapes = {
  box: new BoxGeometry(), soft: new RoundedBoxGeometry(1, 1, 1, 2, 0.16),
  disc: new CylinderGeometry(0.5, 0.5, 1, 32), ring: new TorusGeometry(0.48, 0.02, 6, 48),
};
const lit = new MeshStandardMaterial({ roughness: 0.58 });
const neon = new MeshBasicMaterial({ toneMapped: false });
const inkCss = '#161438';

// Share geometry and batch repeated details within each independently culled prop.
class Props {
  readonly group = new Group();
  private batches = new Map<string, { shape: keyof typeof shapes; glow: boolean; pieces: Object3D[] }>();

  part(color: number, x: number, y: number, z: number, w: number, h: number, d: number,
    shape: keyof typeof shapes = 'box', glow = false, tilt = 0, roll = 0): void {
    const key = shape + glow;
    let batch = this.batches.get(key);
    if (!batch) {
      batch = { shape, glow, pieces: [] };
      this.batches.set(key, batch);
    }
    const item = new Object3D();
    item.position.set(x, y, z);
    item.scale.set(w, h, d);
    item.rotation.set(tilt, 0, roll);
    item.userData.color = color;
    batch.pieces.push(item);
  }

  finish(): Group {
    for (const { shape, glow, pieces } of this.batches.values()) {
      const instances = new InstancedMesh(shapes[shape], glow ? neon : lit, pieces.length);
      pieces.forEach((piece, i) => {
        piece.updateMatrix();
        instances.setMatrixAt(i, piece.matrix);
        instances.setColorAt(i, new Color(piece.userData.color));
      });
      this.group.add(instances);
    }
    return this.group;
  }
}

function artwork(w: number, h: number, draw: (ctx: CanvasRenderingContext2D) => void): CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  draw(canvas.getContext('2d')!);
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

function panel(map: CanvasTexture, w: number, h: number, x: number, y: number, z: number): Mesh {
  const mesh = new Mesh(new PlaneGeometry(w, h), new MeshBasicMaterial({ map, toneMapped: false }));
  mesh.position.set(x, y, z);
  return mesh;
}

function screenArt(kind: number): CanvasTexture {
  return artwork(512, 512, c => {
    const accent = ['#ff66bd', '#ffcf44', '#65ffff', '#ff6246'][kind];
    const gradient = c.createLinearGradient(0, 0, 480, 512);
    gradient.addColorStop(0, '#171842');
    gradient.addColorStop(0.55, kind === 3 ? '#dc5354' : '#603ac7');
    gradient.addColorStop(1, '#151738');
    c.fillStyle = gradient;
    c.fillRect(0, 0, 512, 512);
    c.fillStyle = accent;
    for (let i = 0; i < 70; i++) c.fillRect(i * 337 % 512, i * 173 % 512, 4, 4);
    c.save();
    c.translate(256, 240);
    if (kind === 0) {
      for (let i = 0; i < 12; i++) {
        c.rotate(Math.PI / 6);
        c.strokeStyle = i % 2 ? '#ffcc66' : '#6efbff';
        c.lineWidth = 9;
        c.beginPath();
        c.arc(0, 0, 185, 0, 0.4);
        c.stroke();
        c.beginPath();
        c.arc(90 + i * 6, 0, 13, 0, 2 * Math.PI);
        c.stroke();
      }
    } else if (kind === 3) {
      c.fillStyle = '#ffe592';
      c.beginPath(); c.arc(0, -62, 114, 0, Math.PI * 2); c.fill();
      c.fillStyle = inkCss;
      c.fillRect(-256, 0, 512, 100);
      for (let i = 0; i < 6; i++) {
        c.fillStyle = i % 3 ? '#ff7254' : '#57dbea';
        c.beginPath(); c.arc(i * 83 - 215, 50, 30, 0, Math.PI * 2); c.fill();
      }
    } else {
      c.fillStyle = inkCss;
      c.beginPath(); c.moveTo(-55, -55); c.lineTo(55, -55); c.lineTo(255, 248); c.lineTo(-255, 248); c.fill();
      for (let i = -2; i <= 2; i++) {
        c.strokeStyle = Math.abs(i) === 2 ? accent : '#ae9ef7';
        c.lineWidth = 5;
        c.beginPath(); c.moveTo(i * 27, -55); c.lineTo(i * 124, 245); c.stroke();
      }
      for (let i = 0; i < 13; i++) {
        c.fillStyle = ['#ff529a', '#80fdff', '#fff8be'][i % 3];
        c.fillRect(((i * 3) % 4 - 2) * (28 + i * 7), -48 + i * 22, 26 + i * 7, 12);
      }
    }
    c.restore();
    c.fillStyle = '#ffffff';
    c.font = 'italic 900 47px Arial';
    c.textAlign = 'center';
    c.fillText(['SYNC', 'AIR WAVE', 'VOLT', 'BEAT'][kind], 256, [255, 132, 132, 207][kind]);
  });
}

function cabinet(kind: number): Group {
  const p = new Props();
  const color = [pink, gold, cyan, 0xff553c][kind];
  const width = [1.64, 1.02, 0.87, 1.43][kind];
  const shell = kind === 2 ? ink : pearl;
  const w = width;
  p.part(ink, 0, 0.07, 0, w, 0.14, 0.78);
  p.part(shell, 0, 0.53, 0, w * 0.94, 0.92, 0.63);
  p.part(ink, 0, 0.51, 0.32, w * 0.86, 0.66, 0.04);
  p.part(0x525373, 0, 0.57, 0.36, 0.155, 0.28, 0.052, 'soft');
  p.part(cyan, 0, 0.63, 0.391, 0.106, 0.018, 0.012, 'box', true);
  p.part(ink, 0, 0.521, 0.39, 0.084, 0.061, 0.025);
  p.part(shell, 0, 1.44, -0.11, w, 1.12, 0.46, 'soft');
  p.part(ink, 0, 1.45, 0.123, w * 0.94, 1.01, 0.05);
  p.part(color, 0, 2.005, -0.06, w, 0.055, 0.47, 'box', true);
  p.part(color, 0, 0.16, 0.343, w * 0.87, 0.025, 0.02, 'box', true);
  for (const sign of [-1, 1]) {
    const x = sign * w * 0.47;
    p.part(color, x, 1.43, 0.16, 0.035, 1, 0.04, 'box', true);
    p.part(0x424365, x * 0.69, 0.52, 0.364, 0.2, 0.05, 0.2, 'disc', false, half);
    p.part(color, x * 0.69, 0.52, 0.395, 0.19, 0.19, 0.19, 'ring', true);
  }
  const map = screenArt(kind);
  if (kind === 0) {
    for (const s of [-1, 1]) {
      const x = s * 0.404;
      p.part(pearl, x, 1.44, 0.19, 0.81, 0.17, 0.81, 'disc', false, half);
      const screen = new Mesh(new CircleGeometry(0.32, 48), new MeshBasicMaterial({ map, toneMapped: false }));
      screen.position.set(x, 1.44, 0.281);
      p.group.add(screen);
      p.part(ink, x, 1.44, 0.282, 0.64, 0.64, 2.3, 'ring');
      p.part(s < 0 ? pink : cyan, x, 1.44, 0.32, 0.716, 0.716, 0.9, 'ring', true);
      for (let i = 0; i < 8; i++) {
        const a = Math.PI / 4 * (i + 0.5);
        p.part(i % 2 ? cyan : gold, x + Math.sin(a) * 0.36, 1.44 + Math.cos(a) * 0.36,
          0.337, 0.15, 0.06, 0.055, 'soft', true, 0, -a);
      }
    }
  } else {
    p.group.add(panel(map, w * 0.85, kind === 3 ? 0.72 : 0.92, 0, 1.46, 0.156));
    p.part(shell, 0, 0.91, 0.42, w, 0.13, 0.45, 'soft');
    if (kind === 1) {
      for (let i = 0; i < 16; i++) p.part(i % 4 ? gold : 0xfff7ac, (i - 7.5) * 0.055, 0.987, 0.48, 0.05, 0.03, 0.19, 'box', true);
      for (const s of [-1, 1]) p.part(ink, s * 0.483, 1.25, 0.46, 0.055, 0.64, 0.11);
    } else if (kind === 2) {
      for (const s of [-1, 1]) p.part(s < 0 ? cyan : pink, s * 0.34, 1, 0.49, 0.101, 0.1, 0.101, 'disc', true);
      for (let i = 0; i < 4; i++) p.part(pearl, (i - 1.5) * 0.126, 0.994, 0.49, 0.106, 0.043, 0.11, 'box', true);
      for (const s of [-1, 1]) p.part(0xff7634, s * 0.12, 0.992, 0.6, 0.2, 0.04, 0.055, 'box', true);
    } else {
      for (const s of [-1, 1]) {
        p.part(0xd23c24, s * 0.36, 1.07, 0.55, 0.53, 0.42, 0.53, 'disc', false, 0.85);
        p.part(ink, s * 0.36, 1.21, 0.71, 0.55, 0.045, 0.55, 'disc', false, 0.85);
        p.part(0xffe4b2, s * 0.36, 1.23, 0.73, 0.5, 0.04, 0.5, 'disc', false, 0.85);
        for (let i = 0; i < 12; i++) {
          const a = i * Math.PI / 6;
          p.part(gold, s * 0.36 + Math.cos(a) * 0.259, 1.226 + Math.sin(a) * 0.195,
            0.731 - Math.sin(a) * 0.171, 0.023, 0.018, 0.023, 'disc', false, 0.85);
        }
      }
    }
  }
  return p.finish();
}

function bench(bagColor: number, side: number): Group {
  const p = new Props();
  for (const s of [-1, 1]) {
    p.part(0x51516e, s * 0.54, 0.18, 0, 0.06, 0.39, 0.35);
    p.part(ink, s * 0.54, 0.025, 0, 0.12, 0.05, 0.44);
  }
  p.part(ink, 0, 0.36, 0, 1.4, 0.07, 0.43);
  for (let i = -1; i <= 1; i++) p.part(0x746798, i * 0.467, 0.43, 0, 0.456, 0.1, 0.45, 'soft');
  const x = side * 0.34;
  p.part(ink, x, 0.907, 0, 0.13, 0.15, 0.14, 'ring');
  p.part(bagColor, x, 0.703, 0, 0.354, 0.45, 0.239, 'soft', false, -0.1);
  p.part(ink, x, 0.601, 0.139, 0.314, 0.2, 0.1, 'soft');
  p.part(pearl, x, 0.654, 0.191, 0.26, 0.012, 0.008);
  p.part(gold, x + 0.093, 0.633, 0.2, 0.016, 0.041, 0.01);
  for (const s of [-1, 1]) p.part(ink, x + s * 0.12, 0.7, -0.15, 0.06, 0.37, 0.08, 'soft');
  p.part(0x7193b3, -x, 0.59, 0.02, 0.09, 0.22, 0.09, 'disc');
  p.part(pearl, -x, 0.71, 0.02, 0.065, 0.035, 0.065, 'disc');
  return p.finish();
}

function wallArt(arcade: boolean): CanvasTexture {
  return artwork(1536, 640, c => {
    if (arcade) {
      c.fillStyle = '#15152e';
      c.fillRect(0, 0, 1536, 640);
      for (let i = 0; i < 48; i++) {
        c.fillStyle = '#252247';
        c.fillRect(i * 32, 0, 3, 640);
      }
      for (let i = 0; i < 2; i++) {
        c.fillStyle = c.shadowColor = i ? '#ff4eab' : '#3ed7ff';
        c.shadowBlur = 24;
        c.fillRect(0, 202 + 24 * i, 1536, 6);
        c.fillRect(0, 593 + 12 * i, 1536, 4);
      }
      c.font = 'italic 900 65px Arial';
      c.textAlign = 'center';
      c.fillStyle = '#fff5ff';
      c.fillText('R H Y T H M   /   0 1', 768, 166);
      c.shadowBlur = 0;
      for (let i = 0; i < 96; i++) {
        const h = 25 + Math.sin(i * 0.26) * 19 + i * 31 % 55;
        c.fillStyle = i % 2 ? '#373266' : '#332653';
        c.fillRect(i * 16, 510 - h, 12, h);
      }
    } else {
      const sky = c.createLinearGradient(0, 0, 0, 550);
      sky.addColorStop(0, '#76c3fc'); sky.addColorStop(0.75, '#f4fbff'); sky.addColorStop(1, '#fff6de');
      c.fillStyle = sky; c.fillRect(0, 0, 1536, 640);
      for (let layer = 0; layer < 2; layer++) {
        for (let i = 0; i < 34; i++) {
          const y = 312 + layer * 98 + (i * 79 % 131);
          c.fillStyle = layer ? '#a6bfd8' : '#d1e3f2';
          c.fillRect(i * 47, y, 45, 640 - y);
          c.fillStyle = '#e5f4ff';
          for (let j = y + 8; j < 552; j += 16) c.fillRect(i * 47 + 6, j, 33, 5);
        }
      }
      c.fillStyle = '#f4f7ff';
      for (let i = 0; i <= 8; i++) c.fillRect(i * 192 - 6, 0, 12, 640);
      c.fillRect(0, 145, 1536, 9);
      c.fillRect(0, 544, 1536, 96);
    }
  });
}

function floorMap(arcade: boolean): CanvasTexture {
  return artwork(1024, 1024, c => {
    c.fillStyle = arcade ? '#201c39' : '#e5e6ed';
    c.fillRect(0, 0, 1024, 1024);
    for (let i = 0; i < 20; i++) {
      c.fillStyle = arcade ? '#413559' : '#c1cfdf';
      c.fillRect(51.2 * i, 0, 1.5, 1024);
      c.fillRect(0, 51.2 * i, 1024, 1.5);
    }
    c.translate(512, 512);
    if (!arcade) {
      c.save();
      c.transform(1, 0, -0.48, 1, 0, 0);
      c.fillStyle = '#fffcdf88';
      for (let i = -6; i < 6; i++) c.fillRect(i * 123, -512, 110, 970);
      c.restore();
    }
    for (let i = 0; i < 4; i++) {
      c.rotate(half);
      if (arcade) {
        for (const s of [-1, 1]) {
          const glow = c.createRadialGradient(s * 166, -322, 0, s * 166, -322, 169);
          glow.addColorStop(0, s < 0 ? '#00cfff95' : '#ff317a96');
          glow.addColorStop(1, 'transparent');
          c.fillStyle = glow;
          c.fillRect(s * 166 - 169, -491, 338, 338);
        }
      }
      c.beginPath();
      c.arc(0, 0, 149, 0.08, half - 0.08);
      c.lineWidth = 2;
      c.strokeStyle = arcade ? (i % 2 ? '#f656b2' : '#47e4ff') : '#73a8c2';
      c.stroke();
    }
    const shadow = c.createRadialGradient(0, 0, 47, 0, 0, 119);
    shadow.addColorStop(0, '#1c193a70'); shadow.addColorStop(1, 'transparent');
    c.fillStyle = shadow;
    c.fillRect(-119, -119, 238, 238);
  });
}

export class Room {
  readonly group = new Group();
  private readonly props: Group[] = [];
  private readonly pos = new Vector3();

  constructor(arcade: boolean) {
    const floor = new Mesh(new PlaneGeometry(10, 10), new MeshStandardMaterial({
      map: floorMap(arcade), roughness: 0.82,
    }));
    floor.position.y = -0.018;
    floor.rotation.x = -half;
    floor.receiveShadow = true;
    this.group.add(floor);
    const wall = wallArt(arcade);
    const cabinets = arcade ? [0, 1, 2, 3].map(cabinet) : [];
    const shadow = arcade ? artwork(128, 128, c => {
      const shade = c.createRadialGradient(64, 64, 16, 64, 64, 64);
      shade.addColorStop(0, '#06041ae6');
      shade.addColorStop(1, '#06041a00');
      c.fillStyle = shade;
      c.fillRect(0, 0, 128, 128);
    }) : undefined;
    const place = (side: Group, prop: Group, width: number, depth: number) => {
      const contact = panel(shadow!, width, depth, 0, -0.012, 0);
      contact.rotation.x = -half;
      Object.assign(contact.material, { transparent: true, depthWrite: false });
      prop.add(contact);
      side.add(prop);
      this.props.push(prop);
    };
    const trim = new Props();
    for (let i = 0; i < 4; i++) {
      const side = new Group();
      side.rotation.y = i * half;
      side.add(panel(wall, 10, 4.2, 0, 2.08, -5));
      this.group.add(side);
      if (arcade) {
        for (const s of [-1, 1]) {
          const kind = (i * 2 + (s < 0 ? 0 : 1)) % 4;
          const machine = cabinets[kind].clone();
          // Stagger opposite rows so the default cameras see past the main screen.
          const offset = i === 0 ? 0.91 : i === 2 ? -0.84 : 0;
          machine.position.set(s * 1.73 + offset, 0, i === 0 ? -3.36 : -3.65);
          machine.rotation.y = -s * 0.26;
          place(side, machine, kind === 0 || kind === 3 ? 2.65 : 1.83, 1.6);
        }
      }
      if (i > 0 && arcade) {
        const seat = bench([0, 0x418daf, 0xe26a46, 0xd74d8e][i], i === 1 ? -1 : 1);
        seat.position.set(0, 0, i === 2 ? -1.86 : -2.04);
        place(side, seat, 2.44, 1.06);
      }
      trim.part(arcade ? 0x24213a : pearl, i < 2 ? 4.94 : -4.94, 2.08, i % 2 ? -4.94 : 4.94, 0.16, 4.2, 0.16);
    }
    for (let i = -3; i <= 3; i++) trim.part(arcade ? cyan : 0xffffff, i * 1.34, 4.08, 0, 0.065, 0.04, 9.8, 'box', true);
    trim.part(arcade ? ink : pearl, 0, 4.17, 0, 10, 0.1, 10);
    this.group.add(trim.finish());
    this.group.updateMatrixWorld();
    this.group.matrixAutoUpdate = false;
    this.group.matrixWorldAutoUpdate = false;
  }

  // Hide foreground furniture only when it crosses the sightline to the dancer.
  frame(camera: Vector3): void {
    const length = Math.hypot(camera.x, camera.z);
    const pos = this.pos;
    for (const prop of this.props) {
      pos.setFromMatrixPosition(prop.matrixWorld);
      const depth = pos.x * camera.x + pos.z * camera.z;
      const lateral = Math.abs(pos.x * camera.z - pos.z * camera.x);
      prop.visible = depth <= 0 || lateral > length * 1.55 || camera.y * depth > length * length * 2.4;
    }
  }
}
