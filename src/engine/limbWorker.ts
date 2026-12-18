import { decodeLimbs, observeLimbs } from './limbAnalysis';
import type { LimbObservations } from './limbAnalysis';
import { LimbModel } from './limbModel';
import { beatAt } from './timing';
import type { Chart, Foot } from './chart';
import type { Mode, Preview } from '../scene/layout';

export interface LimbRequest {
  revision: number;
  chartId: number;
  chart: Chart;
  preview: Preview;
  locks: (Foot | null)[];
}

export type LimbResponse = { revision: number; feet: Foot[]; source: 'model' | 'hybrid' | 'loading' }
  | { revision: number; error: string };

const modelModules = import.meta.glob<{ data: string }>('./models/*.json', { import: 'default' });
const models: Partial<Record<Mode, Promise<LimbModel>>> = {};
const cached = new Map<number, {
  observations: LimbObservations;
  logits: Float64Array;
  prediction?: Promise<string | undefined>;
  ready?: boolean;
}>();

async function predictTaps(chart: Chart, observations: LimbObservations): Promise<string | undefined> {
  const zero = chart.notes[0].time;
  const rows = observations.rows.map(({ time, press, heads, tails, held }) => {
    const t = Math.round((zero + time) * 1e8) / 1e8;
    return [t, beatAt(chart, t), press, heads, tails, held];
  });
  const level = Number(chart.difficulty?.match(/\d+/)?.[0]) || 15;
  try {
    const response = await fetch('/__local_limbs', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ width: chart.mode === 'single' ? 5 : 10, level, rows }),
      signal: AbortSignal.timeout(50000), redirect: 'error', mode: 'same-origin',
    });
    if (!response.ok) return;
    const feet: unknown = await response.json();
    if (typeof feet === 'string' && feet.length === chart.notes.length && /^[LR]+$/.test(feet)) return feet;
  } catch {
    // Local inference is optional. The SM decoder remains available offline.
  }
}

async function requestModel(mode: Mode): Promise<LimbModel> {
  const load = modelModules[mode === 'single' ? './models/singles.json' : './models/doubles.json'];
  if (!load) throw new Error('当前构建未包含上下文模型。');
  models[mode] ??= load().then(({ data }) => {
    const bytes = Uint8Array.from(atob(data), character => character.charCodeAt(0));
    return new LimbModel(bytes.buffer);
  }).catch((error: unknown) => {
    delete models[mode];
    throw error;
  });
  return models[mode];
}

async function analyze(request: LimbRequest): Promise<LimbResponse> {
  const { chart, chartId, preview, locks, revision } = request;
  try {
    const model = await requestModel(chart.mode);
    let data = cached.get(chartId);
    if (!data) {
      const observations = observeLimbs(chart);
      data = { observations, logits: model.predict(observations.points) };
    }
    cached.delete(chartId);
    cached.set(chartId, data);
    if (cached.size > 8) cached.delete(cached.keys().next().value!);
    const { observations, logits } = data;
    const decode = (feet?: string) => decodeLimbs(chart, observations, logits, preview, locks, feet);
    if (import.meta.env.PIU_LOCAL_LIMBS && ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname)
      && observations.rows.some(row => !row.held && !row.heads && row.notes.length === 1)) {
      if (!data.ready) self.postMessage({ revision, feet: decode(), source: 'loading' } satisfies LimbResponse);
      data.prediction ??= predictTaps(chart, observations);
      const prediction = await data.prediction;
      data.ready = Boolean(prediction);
      if (prediction) return { revision, feet: decode(prediction), source: 'hybrid' };
      data.prediction = undefined;
    }
    return { revision, feet: decode(), source: 'model' };
  } catch (error) {
    return { revision, error: error instanceof Error ? error.message : String(error) };
  }
}

self.addEventListener('message', (event: MessageEvent<LimbRequest>) => {
  void analyze(event.data).then(result => self.postMessage(result));
});
