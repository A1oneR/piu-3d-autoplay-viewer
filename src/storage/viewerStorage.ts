import { brightnessRange, builtinRelaxedArms, defaultRelaxedArms, hasBuiltinAvatar, relaxedArmLimit } from '../character/avatars';
import type { AvatarSelection, BuiltinAvatar, ModelTuning, RelaxedArmTuning } from '../character/avatars';
import { hasInferredFoot } from '../engine/chart';
import type { Chart, Foot } from '../engine/chart';
import { loopSelection } from '../engine/LoopRange';
import type { PlaybackSnapshot } from '../engine/PlaybackEngine';
import type { Mode, Preview } from '../scene/layout';
import { arcadeDistanceRange, e5CenterRange } from '../scene/layout';
import type { StageStyle } from '../scene/layout';
import { defaultDancerStudioProfile, laneRect } from '../scene/arcadeLayout';
import type { ArcadeLayouts, ArcadeStyle, DancerStudioProfile } from '../scene/arcadeLayout';

const preferencesKey = 'piu-viewer:preferences:v1';
const avatarStore = 'avatars';
const avatarKey = 'last-import';
const playbackStore = 'playback';
const playbackKey = 'last-session';
const footworkKeys = new WeakMap<Chart, string>();
export const scrollRange = { min: 0.25, max: 8 };

export interface ViewerPreferences {
  quality: 'balanced' | 'eco' | 'high';
  stageStyle: StageStyle;
  lightChart: boolean;
  coop: boolean;
  avatar: AvatarSelection;
  partnerAvatar: AvatarSelection;
  preview?: Preview;
  manualPreview: boolean;
  arcadeLayouts: ArcadeLayouts;
  arcadeStyle: ArcadeStyle;
  arcadeDistance: number;
  hitSound: boolean;
  scrollMode: import('../engine/timing').ScrollMode;
  scrollRate: number;
  arcadeScrollRate: number;
  armTuning: Record<BuiltinAvatar, RelaxedArmTuning>;
  e5CenterScale: number;
}

function readJSON(key: string): unknown {
  try { return JSON.parse(localStorage.getItem(key) ?? 'null'); }
  catch { return undefined; }
}

const tuningKeys = new WeakMap<ModelTuning, string>();

// The existing per-avatar arm settings seed both players. Each new profile
// owns its live values even if the same model is loaded twice.
export function readModelTuning(player: 1 | 2, id: string, initial = defaultRelaxedArms): ModelTuning {
  const key = 'piu-viewer:model:v1:' + player + ':' + id;
  const saved = readJSON(key) as Partial<ModelTuning> | null;
  const value = (n: unknown, fallback: number, min: number, max: number) =>
    typeof n === 'number' && Number.isFinite(n) ? Math.max(min, Math.min(max, n)) : fallback;
  const tuning = {
    brightness: value(saved?.brightness, 100, brightnessRange.min, brightnessRange.max),
    abduction: value(saved?.abduction, initial.abduction, 0, relaxedArmLimit.abduction),
    wristTilt: value(saved?.wristTilt, initial.wristTilt, 0, relaxedArmLimit.wristTilt),
  };
  tuningKeys.set(tuning, key);
  return tuning;
}

export function saveModelTuning(tuning: ModelTuning): boolean {
  const key = tuningKeys.get(tuning);
  if (!key) return false;
  try {
    localStorage.setItem(key, JSON.stringify(tuning));
    return true;
  } catch { return false; }
}

export async function localModelId(data: ArrayBuffer): Promise<string> {
  if (globalThis.crypto?.subtle) {
    const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', data));
    return 'vrm-' + Array.from(hash, byte => byte.toString(16).padStart(2, '0')).join('');
  }
  // Non-secure LAN previews have no SubtleCrypto.
  let hash = 2166136261;
  for (const byte of new Uint8Array(data)) hash = Math.imul(hash ^ byte, 16777619);
  return 'vrm-' + data.byteLength + '-' + (hash >>> 0).toString(16);
}

export function readPreferences(): ViewerPreferences {
  const stored = readJSON(preferencesKey) as (Partial<ViewerPreferences> & { arcadeSide?: string }) | null | undefined;
  const { avatar, partnerAvatar, preview, manualPreview, arcadeSide, arcadeDistance, scrollRate, arcadeScrollRate, armTuning, e5CenterScale } = stored ?? {};
  const clamp = (value: unknown, min: number, max: number, fallback: number): number =>
    typeof value === 'number' && Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback;
  const arms = (id: BuiltinAvatar): RelaxedArmTuning => ({
    abduction: clamp(armTuning?.[id]?.abduction, 0, relaxedArmLimit.abduction, builtinRelaxedArms.abduction),
    wristTilt: clamp(armTuning?.[id]?.wristTilt, 0, relaxedArmLimit.wristTilt, builtinRelaxedArms.wristTilt),
  });
  const speed = (value: unknown, fallback: number): number =>
    Math.round(clamp(value, scrollRange.min, scrollRange.max, fallback) * 20) / 20;
  return {
    partnerAvatar: partnerAvatar === 'vrm' || (typeof partnerAvatar === 'string' && hasBuiltinAvatar(partnerAvatar)) ? partnerAvatar : 'default',
    avatar: avatar === 'vrm' || (typeof avatar === 'string' && hasBuiltinAvatar(avatar)) ? avatar : 'default',
    quality: stored?.quality === 'high' || stored?.quality === 'eco' ? stored.quality : 'balanced',
    stageStyle: stored?.stageStyle === 'bright' || stored?.stageStyle === 'arcade' ? stored.stageStyle : 'dark',
    lightChart: stored?.lightChart === true,
    coop: stored?.coop === true,
    preview: preview === 'piu' || preview === 'e5' ? preview : undefined,
    manualPreview: manualPreview === true || (manualPreview === undefined && (preview === 'piu' || preview === 'e5')),
    arcadeLayouts: {
      single: laneRect('single', stored?.arcadeLayouts?.single, arcadeSide === 'right'),
      double: laneRect('double', stored?.arcadeLayouts?.double),
    },
    arcadeStyle: stored?.arcadeStyle === 'dancer-studio' ? 'dancer-studio' : 'classic',
    arcadeDistance: clamp(arcadeDistance, arcadeDistanceRange.min, arcadeDistanceRange.max, arcadeDistanceRange.initial),
    hitSound: stored?.hitSound === true,
    scrollMode: stored?.scrollMode === 'bpm' ? 'bpm' : 'constant',
    scrollRate: speed(scrollRate, 1),
    arcadeScrollRate: speed(arcadeScrollRate, speed(scrollRate, 1)),
    armTuning: {
      'yan-regular': arms('yan-regular'), 'yan-street': arms('yan-street'),
      'yan-regular-v2': arms('yan-regular-v2'), 'yan-street-v2': arms('yan-street-v2'),
      kanade: arms('kanade'), 'mizuki-sakura': arms('mizuki-sakura'), mizuki: arms('mizuki'), exe: arms('exe'),
    },
    e5CenterScale: clamp(e5CenterScale, e5CenterRange.min, e5CenterRange.max, 1),
  };
}

export function savePreferences(preferences: ViewerPreferences): boolean {
  try {
    localStorage.setItem(preferencesKey, JSON.stringify(preferences));
    return true;
  } catch { return false; }
}

const dsProfileKey = 'piu-viewer:ds-profile:v1';

export function readDancerStudioProfile(): DancerStudioProfile {
  const stored = readJSON(dsProfileKey) as Partial<DancerStudioProfile> | null | undefined;
  const cleanName = (val: unknown, fallback: string) =>
    typeof val === 'string' && val.trim().length > 0 ? val.trim().slice(0, 40) : fallback;
  const cleanAvatar = (val: unknown) =>
    typeof val === 'string' && val.startsWith('data:image/') ? val : undefined;
  return {
    p1Name: cleanName(stored?.p1Name, defaultDancerStudioProfile.p1Name),
    p2Name: cleanName(stored?.p2Name, defaultDancerStudioProfile.p2Name),
    p1Avatar: cleanAvatar(stored?.p1Avatar),
    p2Avatar: cleanAvatar(stored?.p2Avatar),
  };
}

export function saveDancerStudioProfile(profile: DancerStudioProfile): boolean {
  try {
    localStorage.setItem(dsProfileKey, JSON.stringify(profile));
    return true;
  } catch { return false; }
}

export function footworkKey(chart: Chart): string {
  const cached = footworkKeys.get(chart);
  if (cached) return cached;
  // Fingerprint the unedited score, independently of the import filename and preview mode.
  // Include explicit source annotations so a different exported JSON keeps its own edits.
  const content = JSON.stringify([chart.sourceTitle ?? chart.title, chart.difficulty, chart.sourceVariant, chart.mode, chart.bpm,
    chart.notes.map(note => [note.time, note.pad, note.type === 'hold' ? note.endTime : null,
      hasInferredFoot(note) ? null : note.foot, note.footLocked === true, ...(chart.routine ? [note.player] : [])])]);
  const key = `piu-viewer:footwork:v1:${contentHash(content)}`;
  footworkKeys.set(chart, key);
  return key;
}

export function contentHash(content: string): string {
  let hash = 0xcbf29ce484222325n;
  for (const byte of new TextEncoder().encode(content)) hash = BigInt.asUintN(64, (hash ^ BigInt(byte)) * 0x100000001b3n);
  return hash.toString(16);
}

// Older imports were keyed by rounded timing positions. Keep using that
// save slot only if the same file still produces the same indexed steps.
export function reuseFootworkKey(chart: Chart, previous: () => Chart): void {
  try {
    if (localStorage.getItem(footworkKey(chart)) !== null
      || !Object.keys(localStorage).some(key => key.startsWith('piu-viewer:footwork:v1:'))) return;
    const old = previous();
    if (old.notes.length !== chart.notes.length || old.notes.some((n, i) =>
      n.pad !== chart.notes[i].pad || n.type !== chart.notes[i].type)) return;
    const key = footworkKey(old);
    if (localStorage.getItem(key) !== null) footworkKeys.set(chart, key);
  } catch { /* Storage may be disabled or the legacy parser may reject the chart. */ }
}

export function readFootwork(chart: Chart): Map<number, Foot | null> {
  const edits = new Map<number, Foot | null>();
  const stored = readJSON(footworkKey(chart));
  if (Array.isArray(stored)) for (const entry of stored) {
    if (!Array.isArray(entry) || entry.length !== 2) continue;
    const [index, foot] = entry;
    if (Number.isInteger(index) && chart.notes[index] && (foot === 'L' || foot === 'R' || (foot === null && chart.notes[index].footLocked))) {
      edits.set(index, foot);
    }
  }
  return edits;
}

export function saveFootwork(key: string, edits: ReadonlyMap<number, Foot | null>): boolean {
  try {
    if (edits.size) localStorage.setItem(key, JSON.stringify([...edits]));
    else localStorage.removeItem(key);
    return true;
  } catch { return false; }
}

export interface LocalAvatar { name: string; blob: Blob }

async function databaseRequest<T>(storeName: string, mode: IDBTransactionMode, operation: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const database = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('piu-viewer', 2);
    request.onupgradeneeded = () => {
      for (const name of [avatarStore, playbackStore]) {
        if (!request.result.objectStoreNames.contains(name)) request.result.createObjectStore(name);
      }
    };
    request.onerror = () => reject(request.error);
    request.onsuccess = () => resolve(request.result);
  });
  try {
    return await new Promise<T>((resolve, reject) => {
      const transaction = database.transaction(storeName, mode);
      const request = operation(transaction.objectStore(storeName));
      transaction.oncomplete = () => resolve(request.result);
      transaction.onabort = () => reject(transaction.error);
    });
  } finally { database.close(); }
}

export async function readLocalAvatar(player: 1 | 2 = 1): Promise<LocalAvatar | undefined> {
  try {
    const record = await databaseRequest(avatarStore, 'readonly', store => store.get(player === 1 ? avatarKey : 'last-import-2')) as Partial<LocalAvatar> | undefined;
    if (record?.blob instanceof Blob && typeof record.name === 'string') return { blob: record.blob, name: record.name };
  } catch { return undefined; }
}

export async function saveLocalAvatar(file: File, player: 1 | 2 = 1): Promise<boolean> {
  try {
    await databaseRequest(avatarStore, 'readwrite', store => store.put({ name: file.name, blob: file }, player === 1 ? avatarKey : 'last-import-2'));
    return true;
  } catch { return false; }
}

export interface PlaybackMedia {
  id: string;
  charts: File[];
  audio?: File;
  mode: Mode;
  title?: string;
  openedAt?: number;
}

export interface PlaybackCheckpoint {
  difficulty?: number;
  difficultyName?: string;
  snapshot: PlaybackSnapshot;
}

const checkpointKey = (id: string): string => `piu-viewer:playback:v1:${id}`;
const songKey = (id: string): string => `song:${id}`;

export function readCheckpoint(id: string): PlaybackCheckpoint | undefined {
  const entry = readJSON(checkpointKey(id)) as Partial<PlaybackCheckpoint> | null | undefined;
  const snapshot = entry?.snapshot;
  if (!snapshot || !Number.isFinite(snapshot.time) || !Number.isFinite(snapshot.startTime) || !Number.isFinite(snapshot.chartEnd)) return;
  return {
    difficulty: Number.isInteger(entry.difficulty) && entry.difficulty! >= 0 ? entry.difficulty : undefined,
    difficultyName: typeof entry.difficultyName === 'string' ? entry.difficultyName : undefined,
    snapshot: {
      time: snapshot.time, startTime: snapshot.startTime, chartEnd: snapshot.chartEnd,
      rate: snapshot.rate === 0.25 || snapshot.rate === 0.5 ? snapshot.rate : 1,
      loop: loopSelection(Number.isFinite(snapshot.loop?.a) ? snapshot.loop.a : undefined,
        Number.isFinite(snapshot.loop?.b) ? snapshot.loop.b : undefined, snapshot.loop?.enabled === true),
    },
  };
}

export function saveCheckpoint(id: string, value: PlaybackCheckpoint): boolean {
  try {
    localStorage.setItem(checkpointKey(id), JSON.stringify(value));
    return true;
  } catch { return false; }
}

function toPlaybackMedia(value: unknown): PlaybackMedia | undefined {
  const saved = value as Partial<PlaybackMedia> | null | undefined;
  if (typeof saved?.id !== 'string' || !Array.isArray(saved.charts) || !saved.charts.every(file => file instanceof File)) return;
  return { id: saved.id, charts: saved.charts, audio: saved.audio instanceof File ? saved.audio : undefined,
    mode: saved.mode === 'double' ? 'double' : 'single',
    title: typeof saved.title === 'string' ? saved.title : undefined,
    openedAt: Number.isFinite(saved.openedAt) ? saved.openedAt : undefined };
}

export async function readPlaybackMedia(id?: string): Promise<PlaybackMedia | undefined> {
  try {
    const saved: unknown = await databaseRequest(playbackStore, 'readonly', store => store.get(id ? songKey(id) : playbackKey));
    return !id && typeof saved === 'string' ? readPlaybackMedia(saved) : toPlaybackMedia(saved);
  } catch { return undefined; }
}

export async function savePlaybackMedia(media: PlaybackMedia): Promise<boolean> {
  try {
    await databaseRequest(playbackStore, 'readwrite', store => {
      if (!media.charts.length) return store.put(media, playbackKey);
      store.put(media, songKey(media.id));
      return store.put(media.id, playbackKey);
    });
    return true;
  } catch { return false; }
}

export interface RecentImport {
  id: string;
  title: string;
  audio?: string;
  difficulty?: string;
  time?: number;
}

export async function readRecentImports(): Promise<RecentImport[]> {
  try {
    const range = IDBKeyRange.bound('song:', 'song:\uffff');
    const rows: unknown[] = await databaseRequest(playbackStore, 'readonly', store => store.getAll(range));
    return rows.map(toPlaybackMedia).filter((media): media is PlaybackMedia => Boolean(media?.charts.length))
      .sort((a, b) => (b.openedAt ?? 0) - (a.openedAt ?? 0)).map(media => {
        const checkpoint = readCheckpoint(media.id);
        return { id: media.id, title: media.title ?? media.charts[0].name,
          audio: media.audio?.name, difficulty: checkpoint?.difficultyName, time: checkpoint?.snapshot.time };
      });
  } catch { return []; }
}

export async function readExportDirectory(hash: string): Promise<FileSystemDirectoryHandle | undefined> {
  try { return await databaseRequest(playbackStore, 'readonly', store => store.get('lr-folder:' + hash)); }
  catch { return undefined; }
}

export async function saveExportDirectory(hash: string, directory: FileSystemDirectoryHandle): Promise<void> {
  try { await databaseRequest(playbackStore, 'readwrite', store => store.put(directory, 'lr-folder:' + hash)); }
  catch { /* A session-only handle still works when IndexedDB is unavailable. */ }
}
