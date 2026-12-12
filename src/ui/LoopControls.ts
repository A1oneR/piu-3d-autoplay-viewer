import { t } from './i18n';
import { clampTime, loopPointBounds } from '../engine/LoopRange';
import type { LoopPoint, LoopSelection } from '../engine/LoopRange';

const points = ['a', 'b'] as const;

interface MarkerDrag {
  point: LoopPoint;
  pointer: number;
  grabOffset: number;
  time: number;
}

export class LoopControls {
  private readonly rail: HTMLElement;
  private readonly band: HTMLElement;
  private readonly toggle: HTMLButtonElement;
  private readonly markers: Record<LoopPoint, HTMLElement>;
  private readonly labels: Record<LoopPoint, HTMLElement>;
  private selection: LoopSelection = { enabled: false };
  private start = 0;
  private end = 1;
  private drag?: MarkerDrag;

  constructor(
    root: HTMLElement,
    setPoint: (point: LoopPoint, time?: number) => void,
    toggleLoop: () => void,
    private readonly format: (time: number) => string,
  ) {
    this.rail = root.querySelector<HTMLElement>('#loop-rail')!;
    this.band = root.querySelector<HTMLElement>('#loop-band')!;
    this.toggle = root.querySelector<HTMLButtonElement>('#loop-toggle')!;
    this.markers = { a: root.querySelector<HTMLElement>('#loop-a')!, b: root.querySelector<HTMLElement>('#loop-b')! };
    this.labels = { a: root.querySelector<HTMLElement>('#loop-a-time')!, b: root.querySelector<HTMLElement>('#loop-b-time')! };
    this.toggle.addEventListener('click', toggleLoop);
    for (const point of points) {
      root.querySelector(`#set-loop-${point}`)!.addEventListener('click', () => setPoint(point));
      const marker = this.markers[point];
      marker.addEventListener('pointerdown', event => {
        const time = this.selection[point];
        const rail = this.rail.getBoundingClientRect();
        if (this.drag || event.button !== 0 || time === undefined || !rail.width) return;
        event.preventDefault();
        marker.focus();
        marker.setPointerCapture(event.pointerId);
        const grabOffset = event.clientX - (rail.left + rail.width * this.fraction(time));
        this.drag = { point, pointer: event.pointerId, grabOffset, time };
      });
      marker.addEventListener('pointermove', event => {
        if (this.drag?.pointer !== event.pointerId) return;
        this.drag.time = this.pointerTime(event.clientX, this.drag);
        this.draw();
      });
      marker.addEventListener('pointerup', event => {
        if (this.drag?.pointer !== event.pointerId) return;
        const time = this.pointerTime(event.clientX, this.drag);
        this.drag = undefined;
        setPoint(point, time);
        this.draw();
      });
      const cancel = (event: PointerEvent) => {
        if (this.drag?.pointer !== event.pointerId) return;
        this.drag = undefined;
        this.draw();
      };
      marker.addEventListener('pointercancel', cancel);
      marker.addEventListener('lostpointercapture', cancel);
      marker.addEventListener('keydown', event => {
        const time = this.selection[point];
        if (time === undefined) return;
        const [min, max] = loopPointBounds(this.selection, point, this.start, this.end);
        const step = event.shiftKey ? 0.5 : 0.05;
        const target = { ArrowLeft: time - step, ArrowDown: time - step, ArrowRight: time + step,
          ArrowUp: time + step, Home: min, End: max }[event.key];
        if (target === undefined) return;
        event.preventDefault();
        setPoint(point, clampTime(Math.round(target * 1000) / 1000, min, max));
      });
    }
  }

  render(selection: LoopSelection, start: number, end: number): void {
    if (selection === this.selection && start === this.start && end === this.end) return;
    if (selection !== this.selection) this.drag = undefined;
    this.selection = selection;
    this.start = start;
    this.end = end;
    this.draw();
  }

  private fraction(time: number): number {
    return (time - this.start) / (this.end - this.start);
  }

  private pointerTime(clientX: number, drag: MarkerDrag): number {
    const rail = this.rail.getBoundingClientRect();
    if (!rail.width) return drag.time;
    const time = this.start + (clientX - drag.grabOffset - rail.left) / rail.width * (this.end - this.start);
    const [min, max] = loopPointBounds(this.selection, drag.point, this.start, this.end);
    return clampTime(Math.round(time * 1000) / 1000, min, max);
  }

  draw(): void {
    const { enabled } = this.selection;
    const a = this.drag?.point === 'a' ? this.drag.time : this.selection.a;
    const b = this.drag?.point === 'b' ? this.drag.time : this.selection.b;
    this.toggle.setAttribute('aria-pressed', String(enabled));
    this.rail.classList.toggle('enabled', enabled);
    this.band.hidden = a === undefined || b === undefined;
    if (a !== undefined && b !== undefined) {
      this.band.style.left = `${this.fraction(a) * 100}%`;
      this.band.style.width = `${(this.fraction(b) - this.fraction(a)) * 100}%`;
    }
    for (const point of points) {
      const marker = this.markers[point];
      const time = point === 'a' ? a : b;
      marker.hidden = time === undefined;
      this.labels[point].textContent = time === undefined ? t('设定') : this.format(time);
      if (time === undefined) continue;
      const [min, max] = loopPointBounds(this.selection, point, this.start, this.end);
      marker.style.left = `${this.fraction(time) * 100}%`;
      marker.setAttribute('aria-valuemin', String(min));
      marker.setAttribute('aria-valuemax', String(max));
      marker.setAttribute('aria-valuenow', String(time));
      marker.setAttribute('aria-valuetext', this.format(time));
    }
  }
}
