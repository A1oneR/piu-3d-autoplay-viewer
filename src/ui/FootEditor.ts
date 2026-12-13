import { t } from './i18n';
import { bracketPair } from '../engine/brackets';
import { upperBound } from '../engine/chart';
import type { Chart, Note } from '../engine/chart';
import { editBeats, planPairEdit } from '../engine/footworkEdits';
import type { EditBeat, FootEdit, PairChoice } from '../engine/footworkEdits';
import type { Mode, Preview } from '../scene/layout';

const pageSize = 24;
const names = ['左后', '左前', '中心', '右前', '右后'];
const pairChoices: readonly [PairChoice, string][] = [['L', '左脚封键'], ['R', '右脚封键'], ['split', '双脚同踩']];
const padName = (pad: number, mode: Mode): string => (mode === 'double' ? `P${Math.floor(pad / 5) + 1} ` : '') + t(names[pad % 5]);

export class FootEditor {
  private readonly dialog: HTMLDialogElement;
  private readonly list: HTMLElement;
  private readonly previous: HTMLButtonElement;
  private readonly next: HTMLButtonElement;
  private readonly context: HTMLElement;
  private readonly pageLabel: HTMLElement;
  private chart?: Chart;
  private preview: Preview = 'piu';
  private pages: EditBeat[][] = [];
  private page = 0;

  constructor(
    root: HTMLElement,
    private readonly format: (time: number) => string,
    private readonly time: () => number,
    private readonly seek: (time: number) => void,
    private readonly edit: (changes: readonly FootEdit[]) => void,
    exportChart: () => void,
  ) {
    this.dialog = root.querySelector<HTMLDialogElement>('#foot-dialog')!;
    this.list = root.querySelector<HTMLElement>('#foot-rows')!;
    this.context = root.querySelector<HTMLElement>('#foot-context')!;
    this.pageLabel = root.querySelector<HTMLElement>('#foot-page')!;
    this.previous = root.querySelector<HTMLButtonElement>('#foot-prev')!;
    this.next = root.querySelector<HTMLButtonElement>('#foot-next')!;
    root.querySelector('#foot-open')!.addEventListener('click', () => {
      this.dialog.showModal();
      this.follow();
    });
    root.querySelector('#foot-follow')!.addEventListener('click', () => this.follow());
    root.querySelector('#foot-close')!.addEventListener('click', () => this.dialog.close());
    root.querySelector('#foot-export')!.addEventListener('click', exportChart);
    this.previous.addEventListener('click', () => { this.page--; this.draw(); this.list.scrollTop = 0; });
    this.next.addEventListener('click', () => { this.page++; this.draw(); this.list.scrollTop = 0; });
  }

  setChart(chart: Chart, preview: Preview): void {
    this.chart = chart;
    this.preview = preview;
    this.pages = [];
    let page: EditBeat[] = [];
    for (const beat of editBeats(chart.notes)) {
      if (!page.length || beat.end - page[0].start > pageSize) {
        page = [];
        this.pages.push(page);
      }
      page.push(beat);
    }
    if (this.dialog.open) this.draw();
  }

  follow(): void {
    if (!this.chart) return;
    const index = Math.max(0, upperBound(this.chart.notes, this.time() + 0.001, note => note.time) - 1);
    this.page = Math.max(0, upperBound(this.pages, index, page => page[0].start) - 1);
    this.draw();
    const selected = this.list.querySelector(`[data-note-index="${index}"]`);
    if (selected) {
      const offset = selected.getBoundingClientRect().top - this.list.getBoundingClientRect().top;
      this.list.scrollTop += offset - this.list.clientHeight / 3;
    }
  }

  private draw(): void {
    const chart = this.chart;
    if (!chart) return;
    const key = (document.activeElement as HTMLElement | null)?.dataset.footControl;
    const pages = Math.max(1, this.pages.length);
    this.page = Math.max(0, Math.min(pages - 1, this.page));
    const beats = this.pages[this.page] ?? [];
    this.context.textContent = [chart.title, chart.difficulty].filter(Boolean).join(' · ');
    this.pageLabel.textContent = beats.length ? `${beats[0].start + 1}–${beats.at(-1)!.end} / ${chart.notes.length}` : '0';
    this.previous.disabled = this.page === 0;
    this.next.disabled = this.page >= pages - 1;
    const rows: HTMLElement[] = [];
    for (const beat of beats) {
      for (let index = beat.start; index < beat.end; index++) rows.push(this.noteRow(chart.notes[index], index, chart.mode));
      for (const [i, a] of beat.keys.entries()) {
        for (const b of beat.keys.slice(i + 1)) {
          if (chart.coop && !chart.routine && (a < 5) !== (b < 5)) continue;
          const pair = bracketPair([a, b], this.preview);
          if (pair || beat.keys.length === 2) rows.push(this.pairRow(chart, beat, pair ?? [a, b], Boolean(pair)));
        }
      }
    }
    const scroll = this.list.scrollTop;
    this.list.replaceChildren(...rows);
    this.list.scrollTop = scroll;
    if (key) this.list.querySelector<HTMLElement>(`[data-foot-control="${key}"]:not(:disabled)`)?.focus({ preventScroll: true });
  }

  private noteRow(note: Note, index: number, mode: Mode): HTMLElement {
    const row = document.createElement('div');
    row.className = 'foot-row';
    row.dataset.noteIndex = String(index);
    const timestamp = document.createElement('button');
    timestamp.type = 'button';
    timestamp.className = 'foot-time';
    timestamp.textContent = this.format(note.time);
    timestamp.setAttribute('aria-label', `${t("定位到")} ${this.format(note.time)}`);
    timestamp.addEventListener('click', () => this.seek(note.time));
    const pad = document.createElement('span');
    const label = note.player ? `${note.player}P · ${note.pad + 1} ${t(names[note.pad % 5])}` : padName(note.pad, mode);
    pad.textContent = note.type === 'hold' ? `${label} · ${t("长按")}` : label;
    if (note.type === 'hold') pad.title = `${t("结束于")} ${this.format(note.endTime)}`;
    const buttons = (['L', 'R', null] as const).map(foot => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = foot ? `foot-pick foot-${foot}` : 'foot-auto';
      button.textContent = foot ?? t('自动');
      button.dataset.footControl = `${index}:${foot ?? 'auto'}`;
      const action = foot === 'L' ? '左脚' : foot === 'R' ? '右脚' : '恢复自动脚法';
      button.setAttribute('aria-label', `${t(action)} · ${this.format(note.time)} ${label}`);
      if (foot) {
        button.setAttribute('aria-pressed', String(note.foot === foot));
        if (note.footLocked && note.foot === foot) button.dataset.locked = 'true';
      } else button.disabled = !note.footLocked;
      button.addEventListener('click', () => this.edit([{ index, foot }]));
      return button;
    });
    row.append(timestamp, pad, ...buttons);
    return row;
  }

  private pairRow(chart: Chart, beat: EditBeat, pair: [number, number], canSeal: boolean): HTMLElement {
    const row = document.createElement('div');
    row.className = 'foot-pair';
    const owner = chart.notes[beat.start].player;
    const name = pair.map(pad => owner ? `${owner}P · ${pad + 1}` : padName(pad, chart.mode)).join(' ＋ ');
    row.setAttribute('role', 'group');
    row.setAttribute('aria-label', `${this.format(chart.notes[beat.start].time)} ${name}`);
    const label = document.createElement('div');
    label.className = 'foot-pair-label';
    const mark = document.createElement('span');
    mark.textContent = t(canSeal ? '封键' : '同拍');
    const keys = document.createElement('span');
    keys.textContent = name;
    label.append(mark, keys);
    const controls = document.createElement('div');
    controls.className = 'foot-pair-controls';
    const notes = chart.notes.slice(beat.start, beat.end).filter(note => pair.includes(note.pad));
    for (const [choice, text] of pairChoices) {
      const edits = planPairEdit(chart.notes, beat, pair, choice, this.preview);
      const button = document.createElement('button');
      button.type = 'button';
      button.className = `foot-pick foot-${choice}`;
      button.textContent = t(text);
      button.dataset.footControl = `${beat.start}:${pair[0]}:${pair[1]}:${choice}`;
      const active = edits?.every(({ index, foot }) => chart.notes[index].foot === foot) ?? false;
      button.setAttribute('aria-pressed', String(active));
      if (active && notes.every(note => note.footLocked)) button.dataset.locked = 'true';
      button.disabled = !edits;
      if (!edits) button.title = t(choice !== 'split' && !canSeal
        ? '这两个踏板无法用一只脚封键' : '同拍其他键或持续长按与此脚法冲突');
      else button.addEventListener('click', () => this.edit(edits));
      controls.append(button);
    }
    row.append(label, controls);
    return row;
  }
}
