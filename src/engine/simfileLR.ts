import type { Chart, Foot } from './chart';
import type { SscDifficulty } from './parseSsc';
import type { Preview } from '../scene/layout';

// Viewer extension. Keep the original #NOTES rows readable by ordinary SM readers.
const marker = '// PIU-LR-V1 ';
const line = /^\/\/ PIU-LR-V1 ([^\r\n]*)/gm;
export interface LRRecord { index: number; signature: string; feet: string; paired?: string }

function signature(chart: Chart): string {
  const data = JSON.stringify([chart.mode, chart.difficulty, chart.sourceVariant, chart.notes.map(n =>
    [n.time, n.pad, n.player, n.type === 'hold' ? n.endTime : null])]);
  let hash = 2166136261;
  for (let i = 0; i < data.length; i++) hash = Math.imul(hash ^ data.charCodeAt(i), 16777619);
  return (hash >>> 0).toString(16);
}

export function attachLR(source: string, choices: SscDifficulty[]): void {
  // Give repeated, byte-identical difficulty blocks independent edit slots.
  const seen = new Map<string, number>();
  for (const choice of choices) {
    const key = JSON.stringify([choice.mode, choice.level, choice.name, choice.routine, choice.tags.NOTES]);
    const occurrence = seen.get(key) ?? 0;
    if (occurrence) choice.name += ' · #' + (occurrence + 1);
    seen.set(key, occurrence + 1);
  }
  for (const match of source.matchAll(line)) {
    const row = JSON.parse(match[1]) as LRRecord;
    const choice = choices[row?.index];
    if (!Number.isInteger(row?.index) || !choice || choice.lr || typeof row.feet !== 'string'
      || !/^[LR]+$/.test(row.feet) || (row.paired !== undefined &&
      (typeof row.paired !== 'string' || !/^[LR]+$/.test(row.paired) || row.paired.length !== row.feet.length * 2))) {
      throw new Error('LR 标记损坏或难度不匹配。');
    }
    choice.lr = row;
  }
}

export function lockLR(chart: Chart, row: LRRecord): Chart {
  if (row.signature !== signature(chart) || row.feet.length !== chart.notes.length) {
    throw new Error('LR 标记与音符顺序不符，已停止载入以防脚法错位。');
  }
  return { ...chart, notes: chart.notes.map((n, i) => ({ ...n, foot: row.feet[i] as Foot, footLocked: true })),
    ...(row.paired ? { pairedFeet: row.paired } : {}) };
}

export function writeLR(source: string, charts: Chart[]): string {
  const newline = source.includes('\r\n') ? '\r\n' : '\n';
  const original = source.replace(/^\/\/ PIU-LR-V1 [^\r\n]*(?:\r?\n|$)/gm, '');
  const rows = charts.map((chart, index) => marker + JSON.stringify({
    index, signature: signature(chart), feet: chart.notes.map(n => n.foot).join(''), paired: chart.pairedFeet,
  }));
  return original + (original.endsWith('\n') ? '' : newline) + rows.join(newline) + newline;
}

export function footworkJson(chart: Chart, preview: Preview): string {
  const { title, difficulty, bpm, timing, mode, notes } = chart;
  return JSON.stringify({ title, difficulty, bpm, timing, mode, preview,
    notes: notes.map(n => ({ ...n, footLocked: true })) }, null, 2) + '\n';
}
