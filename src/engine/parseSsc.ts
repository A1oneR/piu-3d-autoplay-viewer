import { attachLR, lockLR } from './simfileLR';
import type { LRRecord } from './simfileLR';
import type { TimingPoint } from './timing';
import { assignFeet, routineFeet } from './chart';
import type { Chart, UnassignedNote } from './chart';
import type { Mode } from '../scene/layout';

type Tags = Record<string, string | undefined>;
type BeatRange = [start: number, end: number];

export interface SscDifficulty {
  lr?: LRRecord;
  routine?: boolean;
  mode: Mode;
  level: string;
  name: string;
  tags: Tags;
  songTags?: Tags;
  e5?: boolean;
}

export interface SscFile {
  title: string;
  format: 'SSC' | 'SM' | 'E舞原谱';
  tags: Tags;
  difficulties: SscDifficulty[];
}

const unescape = (value: string) => value.trim().replace(/\\([;:#\\])/g, '$1');
const E5_COLUMNS = [1, 2, 4, 6, 7, 11, 12, 14, 16, 17];

function* readTags(source: string, format: string): Generator<[string, string]> {
  const cleaned = source.replace(/^[\t ]*\/\/[^\r\n]*/gm, '');
  const field = /#([A-Z0-9_]+)\s*:/gi;
  for (let match = field.exec(cleaned); match; match = field.exec(cleaned)) {
    const key = match[1].toUpperCase();
    const notesTag = key === 'NOTES' || key === 'NOTES2';
    const looseBpm = format === 'SM' && (key === 'BPMS' || key === 'BPM');
    const start = field.lastIndex;
    let end = start;
    while (end < cleaned.length && cleaned[end] !== ';') {
      // Several original E5 packs end a BPM header at the next tag instead of a semicolon.
      if (looseBpm && cleaned[end] === '#' && /^#[A-Z0-9_]+\s*:/i.test(cleaned.slice(end, end + 32))) break;
      if (notesTag && cleaned.startsWith('//', end) && (end === start || /\s/.test(cleaned[end - 1]))) {
        while (end < cleaned.length && !/[\r\n]/.test(cleaned[end])) end++;
      } else end += cleaned[end] === '\\' ? 2 : 1;
    }
    if (end >= cleaned.length) throw new Error(`${format} 的 #${key} 缺少分号结束标记。`);
    field.lastIndex = cleaned[end] === ';' ? end + 1 : end;
    yield [key, cleaned.slice(start, end)];
  }
}

function songTitle(tags: Tags, filename: string): string {
  const title = tags.TITLE?.trim();
  return (title && !/^unknown$/i.test(title) ? title : tags.TITLETRANSLIT)
    || tags.MUSIC?.split(/[\\/]/).at(-1)?.replace(/\.[^.]+$/, '') || filename.replace(/\.(ssc|sm)$/i, '');
}

export function readSsc(source: string, filename: string): SscFile {
  const song: Tags = {};
  let tags = song;
  const blocks: Tags[] = [];
  for (const [key, body] of readTags(source, 'SSC')) {
    if (key === 'NOTEDATA') {
      tags = {};
      blocks.push(tags);
    } else tags[key] = unescape(body);
  }

  const difficulties: SscDifficulty[] = [];
  for (const block of blocks) {
    const style = block.STEPSTYPE?.toLowerCase();
    if (style !== 'pump-single' && style !== 'pump-double' && style !== 'pump-routine') continue;
    const mode = style === 'pump-single' ? 'single' : 'double';
    const level = block.METER ? (mode === 'single' ? 'S' : 'D') + block.METER : (mode === 'single' ? 'Single' : 'Double');
    const name = [...new Set([block.CHARTNAME, block.DESCRIPTION, block.DIFFICULTY].filter(Boolean))].join(' · ');
    difficulties.push({ mode, level, name, tags: block, routine: style === 'pump-routine' });
  }
  if (!difficulties.length) throw new Error('SSC 文件里没有可用的 Single（5 键）或 Double（10 键）谱面。');
  attachLR(source, difficulties);
  return { title: songTitle(song, filename), format: 'SSC', tags: song, difficulties };
}

export function readSm(source: string, filename: string): SscFile {
  // Some tools save SSC content with a .sm extension.
  if (/^\s*#NOTEDATA\s*:/im.test(source)) return readSsc(source, filename);
  const tags: Tags = {};
  const difficulties: SscDifficulty[] = [];
  let hasE5 = false;
  let hasCouple = false;
  for (const [key, raw] of readTags(source, 'SM')) {
    if (key !== 'NOTES' && key !== 'NOTES2') {
      tags[key] = unescape(raw);
      continue;
    }
    const body = raw.replace(/(^|[\t ])\/\/[^\r\n]*/gm, '$1');
    const type = body.split(':', 1)[0].trim().toLowerCase();
    if (/^lover\d*$/i.test(type)) {
      hasCouple = true;
      continue;
    }
    const native = /^(single|hard|double)\d*$/i.test(type);
    const routine = type === 'pump-routine';
    if (!native && type !== 'pump-single' && type !== 'pump-double' && !routine) continue;
    const mode = type.startsWith('double') || type === 'pump-double' || routine ? 'double' : 'single';
    // Consume the headers only, leaving colons in note modifiers and escaped titles intact.
    const fields: string[] = [];
    let start = 0;
    for (let i = 0; i < body.length && fields.length < (native ? 4 : 5); i++) {
      if (body[i] === '\\') i++;
      else if (body[i] === ':') {
        fields.push(unescape(body.slice(start, i)));
        start = i + 1;
      }
    }
    const fieldCount = native ? 4 : 5;
    if (fields.length !== fieldCount) throw new Error(`${native ? 'E舞原谱' : 'SM'} 的 #${key} 难度字段不完整。`);
    const meter = native ? ([fields[1], fields[2]].map(text => /^level\s*(\d+(?:\.\d+)?)$/i.exec(text)?.[1]).find(Boolean)
      ?? (/^\d+$/.test(fields[3]) ? String(Number(fields[3]) + 1) : '')) : fields[3];
    const level = meter ? (mode === 'single' ? 'S' : 'D') + meter : (mode === 'single' ? 'Single' : 'Double');
    const name = native ? type : [...new Set([fields[1], fields[2]].filter(Boolean))].join(' · ');
    difficulties.push({ mode, level, name, tags: { NOTES: body.slice(start) }, e5: native, routine });
    hasE5 ||= native;
  }
  if (!difficulties.length) {
    throw new Error(hasCouple ? '这个 E 舞文件只有情侣谱。当前预览支持单人单板和双板。'
      : 'SM 文件里没有可用的 Pump 5 键、10 键或 E 舞脚谱。');
  }
  attachLR(source, difficulties);
  return { title: songTitle(tags, filename), format: hasE5 ? 'E舞原谱' : 'SM', tags, difficulties };
}

function finiteNumber(value: string): number {
  const text = value.trim();
  if (!/^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(text)) return NaN;
  return Number(text);
}

// Use a common precision for beat boundaries such as a warp ending on a note row.
const beatKey = (beat: number): number => Number(beat.toFixed(9));

// ArrowVortex and StepMania may round timing positions to three decimals.
// A fraction of a row at very low BPM adds up over repeated speed changes.
function timingBeat(beat: number): number {
  const row = Math.round(beat * 48) / 48;
  return Math.abs(beat - row) <= 0.00051 ? row : beat;
}

function timingValues(tags: Tags, key: string, format: string, restoreRows: boolean): Map<number, number> {
  const values = new Map<number, number>();
  for (const row of (tags[key] ?? '').split(',')) {
    if (!row.trim()) continue;
    const parts = row.split('=');
    const rowBeat = /r$/i.test(parts[0].trim());
    const beat = rowBeat ? finiteNumber(parts[0].trim().slice(0, -1)) / 48 : finiteNumber(parts[0]);
    const value = finiteNumber(parts[1] ?? '');
    if (parts.length !== 2 || !Number.isFinite(beat) || !Number.isFinite(value)) {
      throw new Error(`${format} 的 #${key} 项无效：${row.trim()}`);
    }
    const position = restoreRows && ['BPMS', 'STOPS', 'DELAYS'].includes(key) ? timingBeat(beat) : beat;
    values.set(beatKey(position), value);
  }
  return values;
}

function mergeRanges(values: Map<number, number>): BeatRange[] {
  const ranges: BeatRange[] = [];
  for (const [start, length] of [...values].sort(([a], [b]) => a - b)) {
    const end = beatKey(start + length);
    if (!Number.isFinite(end)) throw new Error('SSC 跳拍或假音符区域超出范围。');
    if (end <= start) continue;
    const previous = ranges.at(-1);
    if (previous && start <= previous[1]) previous[1] = Math.max(previous[1], end);
    else ranges.push([start, end]);
  }
  return ranges;
}

function readRows(data: string, lanes: number, native = false): { rows: Map<number, string>; ignored: number } {
  const rows = new Map<number, string>();
  const width = native ? lanes * 2 : lanes;
  const columns = E5_COLUMNS.slice(0, lanes);
  const nonFoot = native ? Array.from({ length: width }, (_, index) => index).filter(index => !columns.includes(index)) : [];
  let ignored = 0;
  // Strip inline row comments before splitting measures, since comments can contain commas.
  const rowsOnly = data.replace(/\/\/[^\r\n]*/g, '').toUpperCase()
    .replace(/\{([0-9A-Z])\|[^}]*\}/g, '$1')
    .replace(/\[[^\]]*\]|\{[^}]*\}|<[^>]*>|\([^)]*\)/g, '');
  const measures = rowsOnly.split(',');
  for (const [measure, contents] of measures.entries()) {
    const lines = contents.split(/\r\n?|\n/).map(line => line.trim()).filter(Boolean);
    for (const [index, line] of lines.entries()) {
      if (line.length !== width || !/^[0-9A-Z]+$/.test(line)) {
        throw new Error(`第 ${measure + 1} 小节第 ${index + 1} 行应有 ${width} 个${native ? '原谱' : '踏板'}列。`);
      }
      const feet = native ? columns.map(column => line[column]).join('') : line;
      for (const column of nonFoot) if ('124'.includes(line[column])) ignored++;
      if (/[^0]/.test(feet)) rows.set(beatKey(measure * 4 + 4 * index / lines.length), feet);
    }
  }
  return { rows, ignored };
}

// Compute note timestamps and scroll timing in the same pass, including
// difficulty-specific offsets and BPM changes inside skipped beat ranges.
export function chartTiming(tags: Tags, format: string, rows = new Map<number, string>(),
  visit?: (row: string, time: number, playable: boolean) => void, restoreRows = true) {
  const timing: TimingPoint[] = [];
  const values = (key: string) => timingValues(tags, key, format, restoreRows);
  const bpms = values('BPMS');
  if (!bpms.size && tags.BPM) bpms.set(0, finiteNumber(tags.BPM));
  const orderedBpms = [...bpms].sort(([a], [b]) => a - b);
  const initialBpm = orderedBpms.filter(([beat]) => beat <= 0).at(-1)?.[1] ?? orderedBpms[0]?.[1];
  if (initialBpm === undefined || [...bpms.values()].some(bpm => !Number.isFinite(bpm) || bpm <= 0)) {
    throw new Error(`${format} 需要正数 BPM。旧式负 BPM 需要先改写为 #WARPS。`);
  }
  const stops = values('STOPS');
  const delays = values('DELAYS');
  if ([...stops.values(), ...delays.values()].some(value => value < 0)) {
    throw new Error(`${format} 中的负停顿或延迟需要先改写为 #WARPS。`);
  }
  const warps = mergeRanges(values('WARPS'));
  const fakes = mergeRanges(values('FAKES'));
  const events = new Set([0, ...rows.keys(), ...bpms.keys(), ...stops.keys(), ...delays.keys(), ...warps.flat()]);
  let seconds = -finiteNumber(tags.OFFSET || '0');
  if (!Number.isFinite(seconds)) throw new Error(`${format} 的 #OFFSET 无效。`);

  let previous = 0;
  let bpm = initialBpm;
  let warped = false;
  let warp = 0;
  let fake = 0;
  for (const beat of [...events].filter(value => value >= 0).sort((a, b) => a - b)) {
    // Map keys are rounded for equality, but integrate using exact row fractions.
    const rowBeat = Math.round(beat * 48) / 48;
    const position = restoreRows && beatKey(rowBeat) === beat ? rowBeat : beat;
    if (!warped) seconds += (position - previous) * 60 / bpm;
    previous = position;
    bpm = bpms.get(beat) ?? bpm;
    while (warp < warps.length && warps[warp][1] <= beat) warp++;
    while (fake < fakes.length && fakes[fake][1] <= beat) fake++;
    const wasWarped = warped;
    warped = warp < warps.length && warps[warp][0] <= beat;
    const playable = !warped && (fake >= fakes.length || fakes[fake][0] > beat);
    const delay = delays.get(beat) ?? 0;
    const stop = stops.get(beat) ?? 0;
    const paused = delay + stop > 0;
    if (!warped && (beat === 0 || wasWarped || bpms.has(beat) || paused)) {
      timing.push({ time: Number(seconds.toFixed(6)), beat: position, bpm: paused ? 0 : bpm });
    }
    if (!warped) seconds += delay;
    if (!Number.isFinite(seconds)) throw new Error(`${format} 计算出的音符时间超出范围。`);
    const time = Number(seconds.toFixed(6));
    const row = rows.get(beat);
    if (row) visit?.(row, time, playable);
    if (!warped && paused) {
      seconds += stop;
      timing.push({ time: Number(seconds.toFixed(6)), beat: position, bpm });
    }
  }
  return { initialBpm, timing };
}

export function convertSsc(file: SscFile, difficulty: SscDifficulty, restoreRows = true): { chart: Chart; warnings: string[] } {
  if (difficulty.lr) {
    const result = convertSsc(file, { ...difficulty, lr: undefined }, restoreRows);
    return { ...result, chart: lockLR(result.chart, difficulty.lr) };
  }
  if (difficulty.routine) {
    // Each player starts from beat zero with independent subdivisions and hold tails.
    const parts = (difficulty.tags.NOTES ?? '').replace(/\/\/[^\r\n]*/g, '').split('&');
    if (parts.length !== 2 || parts.some(p => !p.trim())) throw new Error('pump-routine 需要用 & 分隔两位玩家的十键谱面。');
    const tracks = parts.map(NOTES => convertSsc(file, {
      ...difficulty, routine: false, tags: { ...difficulty.tags, NOTES },
    }, restoreRows));
    const notes = routineFeet(tracks.flatMap(({ chart }, i) => chart.notes.map(note => ({
      ...note, player: i === 0 ? 1 as const : 2 as const, foot: undefined,
    }))));
    return { chart: { ...tracks[0].chart, routine: true, notes }, warnings: tracks.flatMap(t => t.warnings) };
  }
  const tags = { ...(difficulty.songTags ?? file.tags), ...difficulty.tags };
  const format = difficulty.e5 ? 'E舞原谱' : file.format === 'SSC' ? 'SSC' : 'SM';
  const { rows, ignored } = readRows(difficulty.tags.NOTES ?? '', difficulty.mode === 'single' ? 5 : 10, difficulty.e5);
  const holds = new Map<number, number | null>();
  const notes: UnassignedNote[] = [];
  const warnings: string[] = [];
  let orphanTails = 0;
  const { initialBpm, timing } = chartTiming(tags, format, rows, (row, time, playable) => {
    for (let pad = 0; pad < row.length; pad++) {
      switch (row[pad]) {
        case '1':
          if (playable) notes.push({ time, pad, type: 'tap' });
          break;
        case '2':
        case '4':
          if (holds.has(pad)) throw new Error(`踏板 ${pad + 1} 在 ${time} 秒有重叠的长按起点。`);
          holds.set(pad, playable ? time : null);
          break;
        case '3': {
          const start = holds.get(pad);
          if (start === undefined) orphanTails++;
          else if (start !== null && start < time) notes.push({ time: start, pad, type: 'hold', endTime: time });
          holds.delete(pad);
          break;
        }
      }
    }
  }, restoreRows);
  if ([...holds.values()].some(start => start !== null)) throw new Error(`所选 ${format} 难度存在缺少结束点的长按。`);
  if (!notes.length) throw new Error(`所选 ${format} 难度没有可播放的脚键音符。`);
  if (orphanTails) warnings.push(`跳过 ${orphanTails} 个缺少起点的长按结束标记。`);
  if (ignored) warnings.push(`此脚法预览滤除了 ${ignored} 个手感应或其他非脚键音符。`);
  return {
    chart: {
      title: file.title,
      sourceTitle: songTitle(tags, ''),
      sourceVariant: difficulty.name,
      difficulty: difficulty.level,
      ...(difficulty.e5 ? { preview: 'e5' as const } : {}),
      bpm: initialBpm, timing,
      mode: difficulty.mode,
      notes: assignFeet(notes, difficulty.mode),
    },
    warnings,
  };
}
