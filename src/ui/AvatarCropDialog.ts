import { t } from './i18n';

const STAGE_SIZE = 280;
const CROP_SIZE = 224;
const EXPORT_SIZE = 160;
const MIN_ZOOM = 1;
const MAX_ZOOM = 4;

export const avatarCropDialogMarkup = `
  <dialog id="avatar-crop-dialog" aria-labelledby="avatar-crop-heading">
    <header>
      <h2 id="avatar-crop-heading">裁剪头像</h2>
      <button type="button" id="avatar-crop-close" class="tool" aria-label="关闭">×</button>
    </header>
    <div class="avatar-crop-body">
      <canvas id="avatar-crop-canvas" width="${STAGE_SIZE}" height="${STAGE_SIZE}" aria-label="头像裁剪区域"></canvas>
      <p>拖动图片调整位置，滚轮或滑块缩放。</p>
      <label class="avatar-crop-zoom-row" for="avatar-crop-zoom">
        <span>缩放<output id="avatar-crop-zoom-value">100%</output></span>
        <input id="avatar-crop-zoom" type="range" min="${MIN_ZOOM}" max="${MAX_ZOOM}" step="0.01" value="1">
      </label>
    </div>
    <footer>
      <button type="button" id="avatar-crop-reset" class="tool">重置位置</button>
      <div class="avatar-crop-actions">
        <button type="button" id="avatar-crop-cancel" class="tool">取消</button>
        <button type="button" id="avatar-crop-confirm" class="tool primary">确认裁剪</button>
      </div>
    </footer>
  </dialog>`;

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

export class AvatarCropDialog {
  private readonly dialog: HTMLDialogElement;
  private readonly heading: HTMLElement;
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly zoomSlider: HTMLInputElement;
  private readonly zoomOutput: HTMLOutputElement;

  private image?: HTMLImageElement;
  private objectUrl?: string;
  private resolver?: (value: string | undefined) => void;
  private baseScale = 1;
  private zoom = 1;
  private offsetX = 0;
  private offsetY = 0;
  private dragging = false;

  constructor(root: HTMLElement) {
    this.dialog = root.querySelector<HTMLDialogElement>('#avatar-crop-dialog')!;
    this.heading = root.querySelector<HTMLElement>('#avatar-crop-heading')!;
    this.canvas = root.querySelector<HTMLCanvasElement>('#avatar-crop-canvas')!;
    this.ctx = this.canvas.getContext('2d')!;
    this.zoomSlider = root.querySelector<HTMLInputElement>('#avatar-crop-zoom')!;
    this.zoomOutput = root.querySelector<HTMLOutputElement>('#avatar-crop-zoom-value')!;

    this.bindEvents(root);
  }

  private bindEvents(root: HTMLElement): void {
    const cancel = () => this.finish(undefined);
    root.querySelector('#avatar-crop-close')!.addEventListener('click', cancel);
    root.querySelector('#avatar-crop-cancel')!.addEventListener('click', cancel);
    this.dialog.addEventListener('cancel', event => {
      event.preventDefault();
      cancel();
    });
    root.querySelector('#avatar-crop-reset')!.addEventListener('click', () => {
      this.zoom = 1;
      this.offsetX = 0;
      this.offsetY = 0;
      this.syncSlider();
      this.draw();
    });
    root.querySelector('#avatar-crop-confirm')!.addEventListener('click', () => {
      this.finish(this.exportCrop());
    });

    this.zoomSlider.addEventListener('input', () => {
      this.setZoom(this.zoomSlider.valueAsNumber);
    });

    this.canvas.addEventListener('wheel', event => {
      if (!this.image) return;
      event.preventDefault();
      const factor = Math.exp(-event.deltaY * 0.0022);
      this.setZoom(this.zoom * factor);
    }, { passive: false });

    let lastClientX = 0;
    let lastClientY = 0;
    this.canvas.addEventListener('pointerdown', event => {
      if (!this.image || !event.isPrimary || event.button !== 0) return;
      this.dragging = true;
      lastClientX = event.clientX;
      lastClientY = event.clientY;
      this.canvas.classList.add('dragging');
      this.canvas.setPointerCapture(event.pointerId);
      this.draw();
    });
    this.canvas.addEventListener('pointermove', event => {
      if (!this.dragging || !this.image) return;
      const bounds = this.canvas.getBoundingClientRect();
      const scaleX = STAGE_SIZE / Math.max(1, bounds.width);
      const scaleY = STAGE_SIZE / Math.max(1, bounds.height);
      this.offsetX += (event.clientX - lastClientX) * scaleX;
      this.offsetY += (event.clientY - lastClientY) * scaleY;
      lastClientX = event.clientX;
      lastClientY = event.clientY;
      this.clampOffsets();
      this.draw();
    });
    const endDrag = () => {
      if (!this.dragging) return;
      this.dragging = false;
      this.canvas.classList.remove('dragging');
      this.draw();
    };
    this.canvas.addEventListener('pointerup', endDrag);
    this.canvas.addEventListener('lostpointercapture', endDrag);
  }

  async open(file: File, side: 1 | 2): Promise<string | undefined> {
    this.finish(undefined);
    const url = URL.createObjectURL(file);
    let img: HTMLImageElement;
    try {
      img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const loaded = new Image();
        loaded.onload = () => resolve(loaded);
        loaded.onerror = () => reject(new Error('Invalid image file'));
        loaded.src = url;
      });
    } catch {
      URL.revokeObjectURL(url);
      return undefined;
    }

    const minSide = Math.min(img.naturalWidth, img.naturalHeight);
    if (minSide <= 0) {
      URL.revokeObjectURL(url);
      return undefined;
    }

    this.objectUrl = url;
    this.image = img;
    this.baseScale = CROP_SIZE / minSide;
    this.zoom = 1;
    this.offsetX = 0;
    this.offsetY = 0;
    this.dragging = false;
    this.heading.textContent = `${t('裁剪头像')} · ${side}P`;
    this.syncSlider();

    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const px = Math.round(STAGE_SIZE * dpr);
    if (this.canvas.width !== px || this.canvas.height !== px) {
      this.canvas.width = px;
      this.canvas.height = px;
    }
    this.draw();

    return new Promise<string | undefined>(resolve => {
      this.resolver = resolve;
      this.dialog.showModal();
    });
  }

  private setZoom(nextZoom: number): void {
    if (!this.image) return;
    const clamped = clamp(nextZoom, MIN_ZOOM, MAX_ZOOM);
    const ratio = clamped / this.zoom;
    this.zoom = clamped;
    this.offsetX *= ratio;
    this.offsetY *= ratio;
    this.clampOffsets();
    this.syncSlider();
    this.draw();
  }

  private clampOffsets(): void {
    if (!this.image) return;
    const scale = this.baseScale * this.zoom;
    const maxX = Math.max(0, (this.image.naturalWidth * scale - CROP_SIZE) / 2);
    const maxY = Math.max(0, (this.image.naturalHeight * scale - CROP_SIZE) / 2);
    this.offsetX = clamp(this.offsetX, -maxX, maxX);
    this.offsetY = clamp(this.offsetY, -maxY, maxY);
  }

  private syncSlider(): void {
    this.zoomSlider.valueAsNumber = this.zoom;
    this.zoomOutput.value = `${Math.round(this.zoom * 100)}%`;
    const pct = ((this.zoom - MIN_ZOOM) / (MAX_ZOOM - MIN_ZOOM)) * 100;
    this.zoomSlider.style.setProperty('--progress', `${pct}%`);
  }

  private draw(): void {
    const img = this.image;
    const ctx = this.ctx;
    const dpr = this.canvas.width / STAGE_SIZE;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, STAGE_SIZE, STAGE_SIZE);
    ctx.fillStyle = '#0c0916';
    ctx.fillRect(0, 0, STAGE_SIZE, STAGE_SIZE);

    if (!img) return;
    const cx = STAGE_SIZE / 2;
    const cy = STAGE_SIZE / 2;
    const radius = CROP_SIZE / 2;
    const scale = this.baseScale * this.zoom;
    const drawW = img.naturalWidth * scale;
    const drawH = img.naturalHeight * scale;
    ctx.drawImage(img, cx + this.offsetX - drawW / 2, cy + this.offsetY - drawH / 2, drawW, drawH);

    // Dim everything outside the circular avatar crop window.
    ctx.save();
    ctx.fillStyle = 'rgba(7, 5, 16, 0.72)';
    ctx.beginPath();
    ctx.rect(0, 0, STAGE_SIZE, STAGE_SIZE);
    ctx.arc(cx, cy, radius, 0, Math.PI * 2, true);
    ctx.fill('evenodd');

    if (this.dragging) {
      ctx.beginPath();
      ctx.arc(cx, cy, radius, 0, Math.PI * 2);
      ctx.clip();
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.24)';
      ctx.lineWidth = 1;
      for (const frac of [-1 / 3, 1 / 3]) {
        const offset = frac * radius;
        ctx.beginPath();
        ctx.moveTo(cx + offset, cy - radius);
        ctx.lineTo(cx + offset, cy + radius);
        ctx.moveTo(cx - radius, cy + offset);
        ctx.lineTo(cx + radius, cy + offset);
        ctx.stroke();
      }
    }
    ctx.restore();

    ctx.beginPath();
    ctx.arc(cx, cy, radius, 0, Math.PI * 2);
    ctx.strokeStyle = '#0abfbb';
    ctx.lineWidth = 2;
    ctx.stroke();
  }

  private exportCrop(): string | undefined {
    const img = this.image;
    if (!img) return undefined;
    const scale = this.baseScale * this.zoom;
    const srcSide = CROP_SIZE / scale;
    const sx = clamp(img.naturalWidth / 2 - this.offsetX / scale - srcSide / 2, 0, Math.max(0, img.naturalWidth - srcSide));
    const sy = clamp(img.naturalHeight / 2 - this.offsetY / scale - srcSide / 2, 0, Math.max(0, img.naturalHeight - srcSide));
    const out = document.createElement('canvas');
    out.width = out.height = EXPORT_SIZE;
    const ctx = out.getContext('2d');
    if (!ctx) return undefined;
    ctx.drawImage(img, sx, sy, srcSide, srcSide, 0, 0, EXPORT_SIZE, EXPORT_SIZE);
    return out.toDataURL('image/jpeg', 0.88);
  }

  private finish(result: string | undefined): void {
    const resolve = this.resolver;
    this.resolver = undefined;
    if (this.dialog.open) this.dialog.close();
    if (this.objectUrl) {
      URL.revokeObjectURL(this.objectUrl);
      this.objectUrl = undefined;
    }
    this.image = undefined;
    this.dragging = false;
    this.canvas.classList.remove('dragging');
    resolve?.(result);
  }
}
