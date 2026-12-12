import { laneRect, minLaneHeight, minLaneWidth, presetX, screenArea } from '../scene/arcadeLayout';
import type { ArcadeLayouts, LaneRect } from '../scene/arcadeLayout';
import type { Mode } from '../scene/layout';

const axes = ['width', 'height', 'x', 'y'] as const;
const labels = { width: '宽度', height: '高度', x: '水平位置', y: '垂直位置' };
const sides = ['left', 'center', 'right'] as const;

export const layoutPanel = `
  <button type="button" id="layout-open" class="tool" popovertarget="lane-layout">布局</button>
  <section id="lane-layout" popover aria-labelledby="layout-heading">
    <header><h2 id="layout-heading">街机谱道布局</h2>
      <button type="button" class="text-button" id="layout-reset">恢复默认</button>
      <button type="button" class="tool" aria-label="关闭" popovertarget="lane-layout" popovertargetaction="hide">×</button>
    </header>
    <div id="layout-preview" aria-hidden="true"><div id="layout-rect"><i></i></div></div>
    <p>拖动色块移动谱道，拖动右下角缩放。</p>
    <div class="tuning">${axes.map(axis => `
      <label><span>${labels[axis]}<output></output></span>
      <input id="lane-${axis}" type="range" aria-label="${labels[axis]}" step="1"></label>`).join('')}
    </div>
    <p id="layout-hint">缩小宽度或高度后，可沿对应方向移动。</p>
  </section>`;

export class ArcadeLayoutEditor {
  private mode: Mode = 'single';
  private readonly side: HTMLSelectElement;
  private readonly rect: HTMLElement;
  private readonly hint: HTMLElement;
  private readonly sliders = new Map<keyof LaneRect, HTMLInputElement>();

  constructor(root: HTMLElement, private layouts: ArcadeLayouts,
    private readonly change: (layouts: ArcadeLayouts) => void) {
    this.side = root.querySelector('#arcade-side')!;
    this.rect = root.querySelector('#layout-rect')!;
    this.hint = root.querySelector('#layout-hint')!;
    this.side.addEventListener('change', () => {
      const side = sides.find(item => item === this.side.value);
      if (side) this.update({ x: presetX(side, this.current.width) });
    });
    root.querySelector('#layout-reset')!.addEventListener('click', () => this.update(laneRect(this.mode)));
    for (const axis of axes) {
      const input = root.querySelector<HTMLInputElement>('#lane-' + axis)!;
      this.sliders.set(axis, input);
      input.addEventListener('input', () => {
        const value = input.valueAsNumber;
        const { x, width, y, height } = this.current;
        // Resize around the existing alignment, including the centered Double preset.
        if (axis === 'width') {
          const side = sides.find(item => item === this.side.value);
          this.update({ width: value, x: side ? presetX(side, value) : x + (width - value) / 2 });
        } else if (axis === 'height') {
          this.update({ height: value, y: y + (height - value) / 2 });
        } else this.update({ [axis]: value });
      });
    }
    const preview = root.querySelector<HTMLElement>('#layout-preview')!;
    this.rect.addEventListener('pointerdown', event => {
      if (!event.isPrimary || event.button !== 0 || this.rect.hasPointerCapture(event.pointerId)) return;
      const start = this.current;
      const resize = event.target !== this.rect;
      const bounds = preview.getBoundingClientRect();
      const move = (e: PointerEvent) => {
        if (e.pointerId !== event.pointerId) return;
        const dx = (e.clientX - event.clientX) * screenArea.width / bounds.width;
        const dy = (e.clientY - event.clientY) * screenArea.height / bounds.height;
        this.update(resize ? {
          width: Math.min(screenArea.width - start.x, start.width + dx),
          height: Math.min(screenArea.height - start.y, start.height + dy),
        } : { x: start.x + dx, y: start.y + dy });
      };
      this.rect.setPointerCapture(event.pointerId);
      this.rect.addEventListener('pointermove', move);
      this.rect.addEventListener('lostpointercapture', () => this.rect.removeEventListener('pointermove', move), { once: true });
    });
    this.render();
  }

  private get current(): LaneRect { return this.layouts[this.mode]; }

  setMode(mode: Mode): void {
    this.mode = mode;
    this.render();
  }

  private update(patch: Partial<LaneRect>): void {
    const value = laneRect(this.mode, { ...this.current, ...patch });
    this.layouts = { ...this.layouts, [this.mode]: value };
    this.change(this.layouts);
    this.render();
  }

  private render(): void {
    const { width, height, x, y } = this.current;
    this.side.value = width === screenArea.width ? 'center' : sides.find(side => presetX(side, width) === x) ?? 'custom';
    this.side.disabled = width === screenArea.width;
    this.hint.hidden = width < screenArea.width && height < screenArea.height;
    const percent = (a: number, b: number) => (a / b * 100) + '%';
    Object.assign(this.rect.style, {
      left: percent(x, screenArea.width), top: percent(y, screenArea.height),
      width: percent(width, screenArea.width), height: percent(height, screenArea.height),
      backgroundSize: (this.mode === 'single' ? 20 : 10) + '% 100%',
    });
    const min = { width: minLaneWidth[this.mode], height: minLaneHeight, x: 0, y: 0 };
    const max = { ...screenArea, x: screenArea.width - width, y: screenArea.height - height };
    for (const [axis, input] of this.sliders) {
      const value = this.current[axis];
      input.min = String(min[axis]);
      input.max = String(max[axis]);
      input.disabled = !max[axis];
      input.valueAsNumber = value;
      input.style.setProperty('--progress', percent(value - min[axis], max[axis] - min[axis] || 1));
      input.parentElement!.querySelector('output')!.value = value + ' px';
    }
  }
}
