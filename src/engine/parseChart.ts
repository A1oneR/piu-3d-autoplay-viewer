import { readTiming } from './timing';
import { chartTiming } from './parseSsc';
import { assignFeet, routineFeet } from './chart';
import type { Chart, Foot, UnassignedNote } from './chart';
import type { Mode } from '../scene/layout';

type RecordValue = Record<string, unknown>;
const record = (value: unknown): RecordValue =>
  value !== null && typeof value === 'object' && !Array.isArray(value) ? value as RecordValue : {};
const text = (value: unknown): string => typeof value === 'string' ? value.trim() : '';
const number = (value: unknown): number =>
  typeof value === 'number' ? value : text(value) ? Number(value) : NaN;

function modeFrom(value: unknown): Mode | undefined {
  const key = text(value).toLowerCase();
  if (['single', 'pump-single', 'singles', '5'].includes(key)) return 'single';
  if (['double', 'pump-double', 'doubles', '10'].includes(key)) return 'double';
  return undefined;
}

function parseBpm(value: unknown): number {
  const first = text(value).split(',')[0]?.split('=').at(-1)?.split(':')[0];
  const result = typeof value === 'number' ? value : number(first);
  return Number.isFinite(result) && result > 0 ? result : NaN;
}

export function parseChart(input: unknown, filename: string): { chart: Chart; warnings: string[] } {
  const warnings: string[] = [];
  const source = record(input);
  const exported = Array.isArray(input) && Array.isArray(input[0]) && Array.isArray(input[1]);
  const meta = exported ? record(input[2]) : { ...record(source.metadata), ...source };
  let rows: unknown[];
  if (exported) {
    // ChartJsStruct: [[pad, seconds, limb][], [pad, start, end, limb][], metadata?]
    rows = [
      ...input[0].map((item: unknown) => Array.isArray(item)
        ? { pad: item[0], time: item[1], foot: item[2], type: 'tap' } : item),
      ...input[1].map((item: unknown) => Array.isArray(item)
        ? { pad: item[0], time: item[1], endTime: item[2], foot: item[3], type: 'hold' } : item),
    ];
  } else if (Array.isArray(source.notes)) rows = source.notes;
  else throw new Error('找不到 notes 数组或 piu-annotate 的箭头／长按数组。');

  const inferred: Mode = rows.some(row => number(record(row).pad) >= 5 && number(record(row).pad) <= 9) ? 'double' : 'single';
  const mode = modeFrom(meta.mode ?? meta.STEPSTYPE ?? meta.stepType ?? meta['Steps type'])
    ?? (/\bD\d+\b/i.test(text(meta['Shortname'])) ? 'double' : inferred);
  const sourceTitle = text(meta.title ?? meta.TITLE ?? meta['Song title'] ?? meta['Shortname']);
  const title = sourceTitle || filename.replace(/\.json$/i, '');
  let bpm = parseBpm(meta.bpm ?? meta.BPM ?? meta.BPMS ?? meta.DISPLAYBPM);
  let timing = readTiming(meta.timing);
  if (!timing && typeof meta.BPMS === 'string' && meta.BPMS.includes('=')) {
    try {
      const tags = Object.fromEntries(['BPMS', 'OFFSET', 'STOPS', 'DELAYS', 'WARPS']
        .map(key => [key, String(meta[key] ?? '')]));
      const parsed = chartTiming(tags, 'JSON');
      timing = parsed.timing;
      bpm = parsed.initialBpm;
    } catch { /* Keep playable note times even with malformed metadata. */ }
  }
  if (!timing && (meta.timing != null || text(meta.BPMS).includes('='))) warnings.push('变速信息无效，已使用固定 BPM。');
  if (!Number.isFinite(bpm)) warnings.push('缺少有效 BPM，界面以 140 BPM 标示，音符秒数保持原值。');

  const valid: UnassignedNote[] = [];
  const seen = new Set<string>();
  let invalid = 0;
  let guessed = 0;
  let hands = 0;
  for (const raw of rows) {
    const row = record(raw);
    const time = number(row.time);
    const pad = number(row.pad);
    const type = row.type ?? 'tap';
    const endTime = number(row.endTime);
    if (!Number.isFinite(time) || !Number.isInteger(pad) || pad < 0 || pad >= (mode === 'single' ? 5 : 10)
      || (type !== 'tap' && type !== 'hold') || (type === 'hold' && (!Number.isFinite(endTime) || endTime <= time))) {
      invalid++;
      continue;
    }
    const owner = row.player === 1 || row.player === 2 ? row.player : undefined;
    const key = [owner, pad, time, type === 'hold' ? endTime : null].join('/');
    if (seen.has(key)) {
      invalid++;
      continue;
    }
    seen.add(key);
    const limb = text(row.foot).toLowerCase();
    const foot: Foot | undefined = limb === 'l' ? 'L' : limb === 'r' ? 'R' : undefined;
    if (!foot) guessed++;
    if (limb === 'h' || limb === 'e') hands++;
    const base = row.footLocked === true && foot ? { time, pad, foot, footLocked: true } : { time, pad, foot };
    valid.push(type === 'hold' ? { ...base, player: owner, type, endTime } : { ...base, player: owner, type });
  }
  if (!valid.length) throw new Error('谱面没有可用音符，请检查时间、踏板索引和长按结束时间。');
  const routine = mode === 'double' && valid.every(n => n.player) && valid.some(n => n.player === 1) && valid.some(n => n.player === 2);
  if (!routine) for (const note of valid) delete note.player;
  if (invalid) warnings.push(`跳过 ${invalid} 个无效或重复音符。`);
  if (guessed) warnings.push(`${guessed} 个音符使用脚法推断${hands ? `，其中 ${hands} 个为手或其他肢体标注` : ''}。`);
  return {
    chart: {
      title, sourceTitle, difficulty: text(meta.difficulty) || undefined,
      preview: meta.preview === 'e5' || meta.preview === 'piu' ? meta.preview : undefined,
      timing, bpm: Number.isFinite(bpm) ? bpm : 140, mode, routine, notes: routine ? routineFeet(valid) : assignFeet(valid, mode),
    },
    warnings,
  };
}
