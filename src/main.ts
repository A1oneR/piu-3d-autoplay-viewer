import { t as tr } from './ui/i18n';
import { footworkJson, writeLR } from './engine/simfileLR';
import { downloadFile, ExportLocation, folderFiles, pickFolder, saveBatch } from './storage/exportFolder';
import './style.css';
import { MotionController } from './character/MotionController';
import { CoopMotion } from './character/CoopMotion';
import type { Character } from './character/KinematicRig';
import { ProceduralCharacter } from './character/ProceduralCharacter';
import type { VrmCharacterAdapter } from './character/VrmCharacterAdapter';
import { builtinAvatars, loadBuiltinAvatarData } from './character/avatars';
import type { AvatarSelection, BuiltinAvatar } from './character/avatars';
import coopData from './assets/yc2-coop.json';
import { demoChart } from './engine/demo';
import { e5Footwork } from './engine/e5Footwork';
import { parseChart } from './engine/parseChart';
import { convertSsc, readSm, readSsc } from './engine/parseSsc';
import type { SscFile } from './engine/parseSsc';
import { PlaybackEngine } from './engine/PlaybackEngine';
import { hasInferredFoot, routineFeet, compareNotes } from './engine/chart';
import type { Chart, Foot } from './engine/chart';
import type { FootEdit } from './engine/footworkEdits';
import type { LimbRequest, LimbResponse } from './engine/limbWorker';
import { Stage } from './scene/Stage';
import type { Mode, Preview } from './scene/layout';
import { NoteHighway } from './ui/NoteHighway';
import type { HighwaySettings } from './ui/NoteHighway';
import { ViewerUI } from './ui/ViewerUI';
import { localModelId, readModelTuning, saveModelTuning } from './storage/viewerStorage';
import { contentHash, footworkKey, readCheckpoint, readDancerStudioProfile, readFootwork, readLocalAvatar, readPlaybackMedia, readPreferences, readRecentImports,
  reuseFootworkKey, saveCheckpoint, saveDancerStudioProfile, saveFootwork, saveLocalAvatar, savePlaybackMedia, savePreferences } from './storage/viewerStorage';
import type { PlaybackCheckpoint, PlaybackMedia, ViewerPreferences } from './storage/viewerStorage';

interface SscSource {
  parts: (ParsedSimfile & { start: number; location: ExportLocation })[];
  file: SscFile;
  converted: Map<number, ReturnType<typeof convertSsc>>;
}

interface SscSelection {
  source: SscSource;
  index: number;
}

interface ChartEntry {
  chart: Chart;
  ssc?: SscSelection;
  files?: File[];
  songId?: string;
}

type PlaybackResume = { media: PlaybackMedia; checkpoint?: PlaybackCheckpoint; mode?: Mode };

const charts = { single: demoChart('single'), double: demoChart('double') };
const coopDemo = parseChart(coopData, 'yc2-coop.json').chart;
const preferences = readPreferences();
const initialDsProfile = readDancerStudioProfile();
let soloDemoMode: Mode = 'single';
const demoFor = (mode: Mode) => preferences.coop ? coopDemo : charts[mode];
const isDemo = (chart: Chart) => chart === coopDemo || chart === charts[chart.mode];
let tuningPlayer: 1 | 2 = 1;

async function loadLocalModel(file: Blob, owner: 1 | 2): Promise<VrmCharacterAdapter> {
  const [{ VrmCharacterAdapter }, bytes] = await Promise.all([import('./character/VrmCharacterAdapter'), file.arrayBuffer()]);
  return VrmCharacterAdapter.fromBuffer(bytes, readModelTuning(owner, await localModelId(bytes)));
}
const savedLocalAvatar = readLocalAvatar();
const imported: Partial<Record<Mode, ChartEntry>> = {};
const player = new PlaybackEngine(charts.single);
player.setHitSound(preferences.hitSound);
const motion = new MotionController(charts.single);
const mannequin = new ProceduralCharacter(readModelTuning(1, 'default'));
const partnerMannequin = new ProceduralCharacter(readModelTuning(2, 'default'));
partnerMannequin.setPlayer(1);
let partner: Character = partnerMannequin;
let partnerSelection: AvatarSelection = 'default';
let partnerModel: VrmCharacterAdapter | undefined;
let partnerFile: File | Blob | undefined;
let partnerName: string | undefined;
let partnerRequest = 0;
let partnerStarted = false;
const savedPartner = readLocalAvatar(2);
let duo: CoopMotion | undefined;
let avatar: VrmCharacterAdapter | undefined;
let character: Character = mannequin;
let avatarSelection: AvatarSelection = 'default';
const builtinModels = new Map<BuiltinAvatar, VrmCharacterAdapter>();
let stage: Stage | undefined;
let fileVrm: string | undefined;
let localAvatarStored = false;
let resumeAfterScrub = false;
let starting = false;
let currentSsc: SscSelection | undefined;
let currentEntry: ChartEntry = { chart: charts.single };
let currentAudio: File | undefined;
let demoAudioCleared = false;
let demoAudioToken = 0;
let demoAudioChart: Chart | undefined;
let demoAudioPromise: Promise<AudioBuffer | undefined> | undefined;
const DEMO_AUDIO_LABEL = 'Neon Footwork (140 BPM Trance)';
let playbackMedia: PlaybackMedia | undefined;
let mediaWrite = Promise.resolve(true);
let checkpointTime = 0;
const noChartFiles: File[] = [];
let preview: Preview = preferences.preview ?? 'piu';
let visualChart = charts.single;
let screenChart = visualChart;
let focusPlayer = 0;
let editIndices: number[] | undefined;
let focusWindows: PlaybackEngine | undefined;
const focusActive = Array<boolean>(10).fill(false);
const unisonScores = new WeakMap<Chart, Chart>();
const footEdits = new Map<string, Map<number, Foot | null>>();
const chartIds = new WeakMap<Chart, number>();
let nextChartId = 0;
let footworkRevision = 0;
let pendingFootwork: LimbRequest | undefined;
let limbWorker: Worker | undefined;
const manualPads = Array<boolean>(10).fill(false);
const active = manualPads.slice();
const loads = { chart: 0, audio: 0, vrm: 0 };
const highwaySettings: HighwaySettings = {
  palette: 'keys', scrollMode: preferences.scrollMode, scrollRate: preferences.scrollRate, arcadeScrollRate: preferences.arcadeScrollRate,
  arcadeStyle: preferences.arcadeStyle, arcadeLayouts: preferences.arcadeLayouts, dancerStudioProfile: initialDsProfile,
};
// Let damping and spring bones settle briefly, then leave the last frame
// on screen. Async chart and avatar changes also wake a paused preview.
let animateUntil = 0;
let nextPaint = 0;
function wakePreview(): void {
  animateUntil = performance.now() + 650;
  nextPaint = 0;
}
let appliedCenterScale = preferences.e5CenterScale;

function rememberPreferences(changes: Partial<ViewerPreferences>): void {
  Object.assign(preferences, changes);
  savePreferences(preferences);
}

const ui = new ViewerUI(document.querySelector<HTMLElement>('#app')!, motion.tuning, {
  files: files => { void loadFiles(files); },
  recentImports: async () => {
    await restoringPlayback;
    await mediaWrite;
    return readRecentImports();
  },
  openRecent: id => { void openRecent(id); },
  play: () => {
    if (player.playing || starting) {
      player.pause();
      checkpointPlayback();
    }
    else void play();
  },
  seek,
  scrub: active => {
    if (active) {
      resumeAfterScrub = player.playing;
      player.pause();
      checkpointPlayback();
    } else if (resumeAfterScrub) {
      resumeAfterScrub = false;
      void play();
    }
  },
  setLoopPoint: (point, time) => {
    player.setLoopPoint(point, time);
    checkpointPlayback();
  },
  toggleLoop: () => {
    player.toggleLoop();
    checkpointPlayback();
  },
  time: () => player.time,
  editFootwork,
  exportFootwork,
  exportAll, openFolder,
  hitSound: hitSound => {
    player.setHitSound(hitSound);
    rememberPreferences({ hitSound });
  },
  rate: rate => {
    player.setRate(rate);
    checkpointPlayback();
  },
  mode: switchMode,
  coop: coop => {
    rememberPreferences({ coop });
    if (isDemo(currentEntry.chart)) {
      if (coop) soloDemoMode = player.chart.mode;
      loadDemo(soloDemoMode);
      return;
    }
    applyFootwork(visualChart);
  },
  preview: style => {
    preview = style;
    rememberPreferences({ preview: style, manualPreview: true });
    showPreview(player.chart, visualChart);
  },
  palette: palette => { highwaySettings.palette = palette; },
  scrollMode: scrollMode => {
    highwaySettings.scrollMode = scrollMode;
    rememberPreferences({ scrollMode });
  },
  scrollRate: speed => {
    highwaySettings.scrollRate = speed;
    rememberPreferences({ scrollRate: speed });
  },
  arcadeScrollRate: speed => {
    highwaySettings.arcadeScrollRate = speed;
    rememberPreferences({ arcadeScrollRate: speed });
  },
  arcadeLayouts: layouts => {
    highwaySettings.arcadeLayouts = layouts;
    rememberPreferences({ arcadeLayouts: layouts });
  },
  arcadeStyle: style => {
    highwaySettings.arcadeStyle = style;
    rememberPreferences({ arcadeStyle: style });
    wakePreview();
  },
  dancerStudioProfile: profile => {
    highwaySettings.dancerStudioProfile = profile;
    saveDancerStudioProfile(profile);
    wakePreview();
  },
  lightChart: lightChart => rememberPreferences({ lightChart }),
  quality: quality => rememberPreferences({ quality }),
  stageStyle: stageStyle => {
    stage?.setStyle(stageStyle);
    rememberPreferences({ stageStyle });
  },
  arcadeDistance: distance => {
    stage?.setDisplayDistance(distance);
    rememberPreferences({ arcadeDistance: distance });
  },
  tuningPlayer: owner => {
    tuningPlayer = owner;
    syncModelTuning();
  },
  modelTuning: (key, value) => {
    const tuning = (tuningPlayer === 2 ? partner : character).tuning;
    tuning[key] = value;
    if (!saveModelTuning(tuning)) ui.message('调校已生效，但浏览器未能保存设置。', true);
  },
  e5CenterScale: value => rememberPreferences({ e5CenterScale: value }),
  showArcade: visible => stage?.setDisplayVisible(visible),
  difficulty: switchSscDifficulty,
  focusPlayer: value => {
    focusPlayer = value;
    updateEditor();
  },
  partner: (selection, file) => { void changePartner(selection, file); },
  character: selection => { void changeAvatar(selection); },
  demo: () => loadDemo(currentEntry.chart === coopDemo ? soloDemoMode : player.chart.mode),
  resetCamera: () => stage?.resetCamera(),
  clearAudio: () => {
    clearAudio();
    void rememberPlayback();
  },
  pad: index => {
    manualPads[index] = !manualPads[index];
    ui.setPad(index, manualPads[index]);
  },
}, { ...highwaySettings, hitSound: preferences.hitSound, lightChart: preferences.lightChart, quality: preferences.quality, stageStyle: preferences.stageStyle, arcadeDistance: preferences.arcadeDistance, e5CenterScale: preferences.e5CenterScale });
function syncModelTuning(): void {
  if (!duo) tuningPlayer = 1;
  ui.setModelTuning(tuningPlayer, (tuningPlayer === 2 ? partner : character).tuning, !!duo);
}
syncModelTuning();
const highway = new NoteHighway(ui.highway, charts.single, highwaySettings);
highway.bindWheel();
highway.bindQuickEdit(ui.quickEdit, (index, foot) => {
  editFootwork([{ index, foot }]);
});
const multiView = document.getElementById('multi-view')!;
const footHighway = new NoteHighway(multiView.querySelector<HTMLCanvasElement>('#multi-feet')!,
  charts.single, highwaySettings, undefined, 'feet');

try {
  stage = new Stage(ui.stage, highwaySettings, wakePreview);
  const gpu = document.getElementById('gpu-info')!;
  const name = stage.gpuName();
  if (name) {
    gpu.textContent = 'GPU · ' + name;
    gpu.hidden = false;
  }
  stage.setStyle(preferences.stageStyle);
  stage.setDisplayDistance(preferences.arcadeDistance);
  stage.setE5CenterScale(appliedCenterScale);
  stage.scene.add(character.object);
} catch (error) {
  const reason = error instanceof Error ? error.message : String(error);
  ui.stageError(`3D 启动失败，请检查浏览器的 WebGL 2 支持。\n${reason}`);
}

motion.setE5CenterScale(appliedCenterScale);
applyChart({ chart: demoFor('single') });
const restoringPlayback = restorePlayback();
window.addEventListener('pagehide', () => checkpointPlayback());
document.addEventListener('visibilitychange', () => { if (document.hidden) checkpointPlayback(); });
void savedPartner.then(saved => {
  if (saved && !partnerFile) {
    partnerFile = saved.blob;
    partnerName = saved.name;
    ui.setPartner(partnerSelection, partnerName);
  }
});
void savedLocalAvatar.then(saved => {
  if (saved && !fileVrm) {
    fileVrm = saved.name;
    ui.setLocalAvatar(fileVrm);
  }
});
if (preferences.avatar !== 'default') void changeAvatar(preferences.avatar);
let lastFrame = performance.now();
let lastPlaying = false;
let lastTime = NaN;
for (const event of ['input', 'change', 'click', 'keydown', 'pointerdown', 'wheel', 'visibilitychange', 'webglcontextrestored']) {
  document.addEventListener(event, wakePreview, { capture: true, passive: true });
}
const resize = new ResizeObserver(wakePreview);
resize.observe(ui.stage);
resize.observe(ui.highway);
window.addEventListener('resize', wakePreview);
wakePreview();

function seek(time: number): void {
  player.seek(time);
  motion.reset();
  duo?.reset();
  checkpointPlayback();
}

function frame(now: number): void {
  requestAnimationFrame(frame);
  if (document.hidden) return;
  if (lastPlaying !== player.playing || (!player.playing && player.time !== lastTime)) wakePreview();
  if (!player.playing && now > animateUntil && !stage?.cameraMoving) return;
  if (now < nextPaint - 0.75) return;
  const interval = preferences.quality === 'high' ? 0 : 1000 / (preferences.quality === 'eco' ? 30 : 60);
  nextPaint = Math.max(nextPaint + interval, now + interval * 0.5);
  lastPlaying = player.playing;
  const delta = Math.min(0.05, Math.max(0, (now - lastFrame) / 1000));
  lastFrame = now;
  if (appliedCenterScale !== preferences.e5CenterScale) {
    appliedCenterScale = preferences.e5CenterScale;
    motion.setE5CenterScale(appliedCenterScale);
    duo?.setE5CenterScale(appliedCenterScale);
    stage?.setE5CenterScale(appliedCenterScale);
  }
  const wheelTime = highway.consumeWheel(player);
  if (wheelTime !== undefined) seek(wheelTime);
  const wasPlaying = player.playing;
  const { time, looped } = player.tick();
  lastTime = time;
  if (wasPlaying && (!player.playing || now - checkpointTime >= 750)) checkpointPlayback();
  const combo = player.comboAt(time);
  if (looped) {
    motion.reset();
    duo?.reset();
  }
  const lanes = player.chart.mode === 'single' ? 5 : 10;
  for (let i = 0; i < lanes; i++) {
    active[i] = manualPads[i] || player.isPadActive(i, time);
    stage?.setPadActive(i, active[i]);
    if (duo && lanes === 5) {
      active[i + 5] = active[i];
      stage?.setPadActive(i + 5, active[i]);
    }
  }

  if (stage) {
    // Keep turns and knee avoidance in step with the chart during slow motion.
    const poseDelta = wasPlaying ? delta * player.rate : delta;
    if (duo) {
      const [first, second] = duo.sample(time, poseDelta, motion.tuning);
      character.update(first, poseDelta);
      partner.update(second, poseDelta);
    } else character.update(motion.sample(time, poseDelta), poseDelta);
    stage.render(time, active, combo, now, preferences.quality);
  }
  if (multiView.hidden) {
    if (focusWindows) for (let i = 0; i < 10; i++) focusActive[i] = focusWindows.isPadActive(i, time);
    highway.render(time, focusWindows ? focusActive : active);
  }
  else footHighway.render(time, active);
  ui.render(time, player.startTime, player.duration, combo, player.playing, player.loop);
}
requestAnimationFrame(frame);

async function play(): Promise<void> {
  if (starting) return;
  starting = true;
  try {
    if (isDemoAudioActive() && !demoAudioCleared && !player.hasAudio) {
      const entry = currentEntry;
      await syncDemoAudio();
      if (currentEntry !== entry) return;
    }
    if (player.time >= player.duration) {
      motion.reset();
      duo?.reset();
    }
    await player.play();
    checkpointPlayback();
  } catch (error) {
    ui.message(`无法播放：${error instanceof Error ? error.message : String(error)}`, true);
  } finally {
    starting = false;
  }
}

function applyChart(entry: ChartEntry, keepTimeline = false): void {
  const { chart, ssc } = entry;
  if (!keepTimeline) resumeAfterScrub = false;
  player.setChart(chart, keepTimeline);
  currentEntry = entry;
  if (chart === coopDemo && !preferences.manualPreview && chart.preview) preview = chart.preview;
  currentSsc = ssc;
  showPreview(chart);
  ui.setSscDifficulty(ssc?.source.file.difficulties, ssc?.index, ssc?.source.file.format);
  if (ssc) {
    const part = selectedPart(ssc);
    ui.batchStatus(part.file.name + ' · ' + part.score.difficulties.length);
    void part.location.ready.then(() => {
      if (currentSsc === ssc && part.location.name && !exporting) {
        ui.batchStatus(part.location.name + '/' + part.file.name + ' · ' + part.score.difficulties.length);
      }
    });
  }
  void syncDemoAudio();
}

function checkpointPlayback(): boolean {
  checkpointTime = performance.now();
  if (!playbackMedia || playbackMedia.charts !== (currentEntry.files ?? noChartFiles) || playbackMedia.audio !== currentAudio) return true;
  return saveCheckpoint(playbackMedia.id, { difficulty: currentSsc?.index, difficultyName: player.chart.difficulty, snapshot: player.snapshot() });
}

async function rememberPlayback(touch = false): Promise<boolean> {
  const files = currentEntry.files ?? noChartFiles;
  const mode = player.chart.mode;
  if (!touch && playbackMedia && playbackMedia.charts === files && playbackMedia.audio === currentAudio
    && playbackMedia.mode === mode) {
    const checkpoint = checkpointPlayback();
    return (await mediaWrite) && checkpoint;
  }
  const id = currentEntry.songId ?? (currentEntry.chart === coopDemo ? 'demo-yc2-coop' : `demo-piu-${mode}`);
  const media: PlaybackMedia = { id, charts: files, audio: currentAudio, mode, title: player.chart.title, openedAt: Date.now() };
  playbackMedia = media;
  const checkpoint = checkpointPlayback();
  mediaWrite = mediaWrite.then(async () => {
    const saved = await savePlaybackMedia(media);
    if (!saved && playbackMedia === media) playbackMedia = undefined;
    return saved;
  });
  return (await mediaWrite) && checkpoint;
}

async function restorePlayback(): Promise<void> {
  const { chart, audio } = loads;
  const media = await readPlaybackMedia();
  if (!media || chart !== loads.chart || audio !== loads.audio) return;
  const checkpoint = readCheckpoint(media.id);
  if (!media.charts.length) {
    const demo = media.id === 'demo-yc2-coop' ? coopDemo : demoFor(media.mode);
    applyChart({ chart: demo });
  }
  const files = media.audio ? [...media.charts, media.audio] : media.charts;
  await loadFiles(files, { media, checkpoint });
}

async function openRecent(id: string, mode?: Mode): Promise<void> {
  if (id === currentEntry.songId && !mode) return;
  checkpointPlayback();
  const chart = ++loads.chart;
  const audio = ++loads.audio;
  ui.cancelSscChoice();
  await mediaWrite;
  const media = await readPlaybackMedia(id);
  if (chart !== loads.chart || audio !== loads.audio) return;
  if (!media) {
    ui.message('浏览器中找不到这张谱面，请重新导入。', true);
    return;
  }
  await loadFiles(media.audio ? [...media.charts, media.audio] : media.charts,
    { media, checkpoint: readCheckpoint(id), mode });
}

function showPreview(chart: Chart, current?: Chart): void {
  refreshFootwork(chart, current);
  manualPads.fill(false);
  ui.setChart(chart, isDemo(chart), preview);
}

function chartFootEdits(chart: Chart): Map<number, Foot | null> {
  const key = footworkKey(chart);
  let edits = footEdits.get(key);
  if (!edits) footEdits.set(key, edits = readFootwork(chart));
  return edits;
}

function prepareFootwork(chart: Chart) {
  const edits = chartFootEdits(chart);
  const edited = edits.size ? { ...chart, notes: chart.notes.map((note, index) => {
    const foot = edits.get(index);
    if (foot === undefined) return note;
    return foot === null ? { ...note, footLocked: false } : { ...note, foot, footLocked: true };
  }) } : chart;
  if (chart.routine) {
    // Preserve all other steps when editing. Only an explicit Auto clears an imported lock.
    const notes = routineFeet(edited.notes.map((note, i) => ({
      ...note, foot: edits.get(i) === null ? undefined : note.foot,
    })));
    return { edited: { ...edited, notes } };
  }
  const needsModel = chart.notes.some((note, index) => !edited.notes[index].footLocked
    && (hasInferredFoot(note) || (note.footLocked && edits.get(index) === null)));
  if (!needsModel) {
    return { edited };
  }
  const locks = edited.notes.map((note, index) => {
    if (note.footLocked) return note.foot;
    return !hasInferredFoot(chart.notes[index]) && edits.get(index) !== null ? note.foot : null;
  });
  return { edited, locks };
}

function refreshFootwork(chart: Chart, current?: Chart): void {
  const revision = ++footworkRevision;
  pendingFootwork = undefined;
  const { edited, locks } = prepareFootwork(chart);
  if (!locks) {
    applyFootwork(edited);
    ui.setFootworkSource('existing');
    return;
  }
  if (current) {
    applyFootwork({ ...edited, notes: edited.notes.map((note, index) => locks[index] ? note : { ...note, foot: current.notes[index].foot }) });
  } else applyFootwork(preview === 'e5' ? e5Footwork(edited, locks) : edited);
  let chartId = chartIds.get(chart);
  if (chartId === undefined) chartIds.set(chart, chartId = ++nextChartId);
  pendingFootwork = { revision, chartId, chart: edited, preview, locks };
  ui.setFootworkSource('loading');
  try {
    limbWorker ??= createLimbWorker();
    limbWorker.postMessage(pendingFootwork);
  } catch {
    finishFootwork({ revision, error: '无法启动脚法分析。' });
  }
}

// The mirrored Single score has its own edit key. Keep simultaneous pairs
// contiguous by player, even when both dancers are on the same beat.
function unisonChart(chart: Chart): Chart {
  return { ...chart, mode: 'double', sourceVariant: 'unison:' + (chart.sourceVariant ?? ''),
    notes: chart.notes.flatMap(n => [{ ...n, player: 1 as const },
      { ...n, player: 2 as const, pad: n.pad + 5 }]).sort(compareNotes) };
}

function unisonSource(): Chart {
  const original = player.chart;
  let source = unisonScores.get(original);
  if (!source) unisonScores.set(original, source = unisonChart(original));
  return source;
}

function presentation(chart: Chart, original = player.chart): Chart {
  if (!chart.coop || chart.routine) return chart;
  if (chart.mode === 'double') return { ...chart, notes: chart.notes.map(n => ({ ...n, player: n.pad < 5 ? 1 : 2 })) };
  const paired = unisonChart(chart);
  if (chart.pairedFeet) {
    paired.notes = paired.notes.map((n, i) => ({ ...n, foot: chart.pairedFeet![i] as Foot, footLocked: true }));
  }
  const edits = chartFootEdits(original === player.chart ? unisonSource() : unisonChart(original));
  if (!edits.size) return paired;
  paired.notes = routineFeet(paired.notes.map((note, index) => {
    const foot = edits.get(index);
    return foot === undefined ? note : { ...note, foot: foot ?? undefined, footLocked: !!foot };
  }));
  return paired;
}

function updateEditor(): void {
  wakePreview();
  if (!screenChart.coop) focusPlayer = 0;
  let view = screenChart;
  editIndices = undefined;
  if (focusPlayer) {
    const indices: number[] = [];
    const notes = screenChart.notes.filter((note, index) => {
      if (note.player !== focusPlayer) return false;
      indices.push(index);
      return true;
    });
    editIndices = indices;
    view = { ...screenChart, notes };
  }
  highway.focusPlayer = !!focusPlayer;
  highway.setChart(focusPlayer ? { ...view, coop: false } : view, preview);
  focusWindows = focusPlayer ? new PlaybackEngine(view) : undefined;
  ui.setFootwork(view, preview, focusPlayer, currentEntry.chart === coopDemo);
  syncModelTuning();
}

function applyFootwork(chart: Chart): void {
  const coop = !!chart.routine || preferences.coop;
  visualChart = { ...chart, coop };
  screenChart = presentation(visualChart);
  stage?.setMode(coop ? 'double' : chart.mode, preview, coop);
  mannequin.setPlayer(coop ? 0 : undefined);
  if (coop) {
    if (!partnerStarted) {
      partnerStarted = true;
      if (preferences.partnerAvatar !== 'default') void changePartner(preferences.partnerAvatar);
    }
    if (!partner.object.parent) stage?.scene.add(partner.object);
    duo = new CoopMotion(screenChart, preview);
    duo.setE5CenterScale(appliedCenterScale);
  } else {
    duo = undefined;
    partner.object.removeFromParent();
    motion.setChart(visualChart, preview);
  }
  updateEditor();
  footHighway.setChart(screenChart, preview);
  stage?.setDisplayChart(screenChart, preview);
}

function createLimbWorker(): Worker {
  const worker = new Worker(new URL('./engine/limbWorker.ts', import.meta.url), { type: 'module' });
  worker.onmessage = (event: MessageEvent<LimbResponse>) => finishFootwork(event.data);
  worker.onerror = () => {
    worker.terminate();
    limbWorker = undefined;
    if (pendingFootwork) finishFootwork({ revision: pendingFootwork.revision, error: '脚法分析未完成。' });
  };
  return worker;
}

function finishFootwork(result: LimbResponse): void {
  if (!pendingFootwork || result.revision !== pendingFootwork.revision) return;
  const { chart, locks } = pendingFootwork;
  if ('error' in result || result.source !== 'loading') pendingFootwork = undefined;
  if ('error' in result) {
    ui.setFootworkSource('fallback', result.error);
    return;
  }
  applyFootwork({ ...chart, notes: chart.notes.map((note, index) => ({ ...note, foot: locks[index] ?? result.feet[index] })) });
  ui.setFootworkSource(result.source);
}

function editFootwork(changes: readonly FootEdit[]): void {
  const unison = duo && visualChart.mode === 'single';
  const chart = unison ? unisonSource() : player.chart;
  if (editIndices) changes = changes.map(({ index, foot }) => ({ index: editIndices![index], foot }));
  if (!changes.length || changes.some(({ index }) => !chart.notes[index])) return;
  const edits = chartFootEdits(chart);
  for (const { index, foot } of changes) {
    if (foot === null && !chart.notes[index].footLocked) edits.delete(index);
    else edits.set(index, foot);
  }
  const saved = saveFootwork(footworkKey(chart), edits);
  if (unison) applyFootwork(visualChart);
  else refreshFootwork(chart, changes.every(({ foot }) => foot !== null) ? visualChart : undefined);
  if (!saved) ui.message('脚法已修改，但浏览器未能自动保存。', true);
}

function exportFootwork(): void {
  const { title, difficulty } = screenChart;
  const stem = [title, difficulty].filter(Boolean).join('-').replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').slice(0, 130);
  downloadFile(new Blob([footworkJson(screenChart, preview)], { type: 'application/json' }), (stem || 'chart') + '.footwork.json');
}

async function openFolder(): Promise<void> {
  try {
    const directory = await pickFolder('read');
    const { scores, music } = await folderFiles(directory);
    if (!scores.length) throw new Error(tr('该目录中没有 SM 或 SSC。'));
    const score = scores.length === 1 ? scores[0] : await ui.chooseFile(scores, tr('选择谱面'));
    if (!score) return;
    const file = await score.getFile();
    const [part] = await readSimfiles([file]);
    const audio = music.find(item => item.name.normalize().toLowerCase() === musicTag(part.score))
      ?? (music.length === 1 ? music[0] : undefined);
    const chosen = audio ?? (music.length ? await ui.chooseFile(music, tr('选择配套音频')) : undefined);
    if (music.length && !chosen) return;
    await loadFiles(chosen ? [file, await chosen.getFile()] : [file], undefined, directory);
  } catch (err) {
    if (!(err instanceof DOMException && err.name === 'AbortError')) ui.message(String(err), true);
  }
}

function inferBatch(worker: Worker, request: LimbRequest): Promise<Chart> {
  const { chart, locks, preview } = request;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(tr('脚法分析超时'))), 65000);
    worker.onerror = () => { clearTimeout(timer); reject(new Error(tr('无法启动脚法分析。'))); };
    worker.onmessage = ({ data }: MessageEvent<LimbResponse>) => {
      if (data.revision !== request.revision || ('source' in data && String(data.source) === 'loading')) return;
      clearTimeout(timer);
      if ('error' in data) {
        resolve(preview === 'e5' ? e5Footwork(chart, locks) : chart);
      } else {
        resolve({ ...chart, notes: chart.notes.map((n, i) => ({ ...n, foot: locks[i] ?? data.feet[i] })) });
      }
    };
    worker.postMessage(request);
  });
}

function selectedPart({ source, index }: SscSelection) {
  return source.parts.find(p => index >= p.start && index < p.start + p.score.difficulties.length)!;
}

let exporting = false;
async function exportAll(changeFolder: boolean): Promise<void> {
  if (exporting || !currentSsc || pendingFootwork) return;
  const { source, index } = currentSsc;
  const part = selectedPart(currentSsc);
  const style = preview;
  const revision = footworkRevision;
  const active = visualChart;
  const count = part.score.difficulties.length;
  let worker: Worker | undefined;
  exporting = true;
  ui.batchStatus(tr('准备导出…'), true);
  try {
    const directory = await part.location.choose(changeFolder);
    const charts: Chart[] = [];
    const output: { suffix: string; text: string }[] = [];
    for (let i = 0; i < count; i++) {
      const at = part.start + i;
      ui.batchStatus(tr('正在导出') + ' ' + (i + 1) + '/' + count, true);
      const result = source.converted.get(at) ?? loadDifficulty(source.file, at);
      source.converted.set(at, result);
      const original = result.chart;
      let chart = active;
      if (at !== index) {
        const { edited, locks } = prepareFootwork(original);
        if (locks) {
          worker ??= new Worker(new URL('./engine/limbWorker.ts', import.meta.url), { type: 'module' });
          chart = await inferBatch(worker, { revision: i, chartId: i, chart: edited, preview: style, locks });
        } else chart = edited;
      }
      const level = (chart.difficulty || chart.mode).replace(/[^a-z0-9._-]/gi, '_').slice(0, 24);
      const name = '.' + String(i + 1).padStart(2, '0') + '-' + level;
      output.push({ suffix: name + '.footwork.json', text: footworkJson(chart, style) });
      if (chart.mode === 'single' && (chart.pairedFeet || chartFootEdits(unisonChart(original)).size)) {
        const paired = presentation({ ...chart, coop: true }, original);
        chart = { ...chart, pairedFeet: paired.notes.map(note => note.foot).join('') };
        output.push({ suffix: name + '.coop.footwork.json', text: footworkJson(paired, style) });
      }
      charts.push(chart);
    }
    if (revision !== footworkRevision || currentSsc?.source !== source || preview !== style) {
      throw new Error(tr('脚法已变化，请重新导出。'));
    }
    const text = writeLR(part.text, charts);
    const check = (/\.ssc$/i.test(part.file.name) ? readSsc : readSm)(text, part.file.name);
    if (check.difficulties.length !== count) throw new Error(tr('LR 校验失败'));
    check.difficulties.forEach((d, i) => {
      const actual = convertSsc(check, d).chart;
      if (!d.lr || actual.notes.some((n, j) => n.foot !== charts[i].notes[j].foot || !n.footLocked)) {
        throw new Error(tr('LR 校验失败') + ' #' + (i + 1));
      }
    });
    output.unshift({ suffix: /\.ssc$/i.test(part.file.name) ? '.ssc' : '.sm', text });
    const path = await saveBatch(directory, part.file.name, output);
    ui.batchStatus(tr('已导出') + ' ' + count + ' · ' + path);
  } catch (err) {
    ui.batchStatus(err instanceof DOMException && err.name === 'AbortError' ? tr('已取消') : String(err));
  } finally {
    exporting = false;
    worker?.terminate();
  }
}

function loadDemo(mode: Mode): void {
  ++loads.chart;
  ++loads.audio;
  demoAudioCleared = false;
  ui.cancelSscChoice();
  assignAudio();
  if (!preferences.coop) delete imported[mode];
  applyChart({ chart: demoFor(mode) });
  void rememberPlayback(true);
  ui.message('内置 Demo 已就绪');
}

function switchMode(mode: Mode): void {
  if (mode === player.chart.mode) return;
  const remembered = imported[mode];
  if (currentSsc) {
    const { source } = currentSsc;
    const index = remembered?.ssc?.source === source
      ? remembered.ssc.index : source.file.difficulties.findIndex(difficulty => difficulty.mode === mode);
    if (index >= 0) {
      switchSscDifficulty(index);
      return;
    }
  }
  if (remembered?.songId && remembered.songId !== currentEntry.songId) {
    void openRecent(remembered.songId, mode);
    return;
  }
  applyChart(remembered ?? { chart: demoFor(mode) });
  void rememberPlayback();
  ui.message(remembered ? `已切换到 ${remembered.chart.title}` : '内置 Demo 已就绪');
}

function loadDifficulty(file: SscFile, index: number) {
  const difficulty = file.difficulties[index];
  const result = convertSsc(file, difficulty);
  if (!difficulty.lr) reuseFootworkKey(result.chart, () => convertSsc(file, difficulty, false).chart);
  return result;
}

function switchSscDifficulty(index: number): void {
  if (!currentSsc || index === currentSsc.index) return;
  const { source, index: previousIndex } = currentSsc;
  const difficulty = source.file.difficulties[index];
  if (!difficulty) return;
  let result = source.converted.get(index);
  if (!result) {
    try {
      result = loadDifficulty(source.file, index);
      source.converted.set(index, result);
    } catch (error) {
      ui.setMode(player.chart.mode);
      ui.setSscDifficulty(source.file.difficulties, previousIndex, source.file.format);
      ui.message(`${difficulty.level}：${error instanceof Error ? error.message : String(error)}`, true);
      return;
    }
  }
  const entry = { ...currentEntry, chart: result.chart, ssc: { source, index } };
  imported[result.chart.mode] = entry;
  applyChart(entry, true);
  checkpointPlayback();
  const restored = chartFootEdits(result.chart).size ? ['已恢复之前的脚法编辑'] : [];
  ui.message([`已切换到 ${difficulty.level}`, ...restored, ...result.warnings].join(' · '));
}

// VRM skeletons and spring bones must never be shared by two dancers.
async function changePartner(selection: AvatarSelection, file?: File): Promise<void> {
  const request = ++partnerRequest;
  try {
    let loaded: VrmCharacterAdapter | undefined;
    let retained = true;
    if (selection !== 'default') {
      const { VrmCharacterAdapter } = await import('./character/VrmCharacterAdapter');
      if (selection === 'vrm') {
        const blob = file ?? partnerFile ?? (await savedPartner)?.blob;
        if (!blob) throw new Error('找不到浏览器中保存的 VRM，请重新导入。');
        loaded = await loadLocalModel(blob, 2);
        if (file && request === partnerRequest) {
          retained = await saveLocalAvatar(file, 2);
          partnerFile = file;
          partnerName = file.name;
        }
      } else {
        loaded = await VrmCharacterAdapter.fromBuffer(await loadBuiltinAvatarData(selection), readModelTuning(2, selection, preferences.armTuning[selection]));
      }
    }
    if (request !== partnerRequest) {
      loaded?.dispose();
      return;
    }
    wakePreview();
    partner.object.removeFromParent();
    partnerModel?.dispose();
    partnerModel = loaded;
    partner = loaded ?? partnerMannequin;
    partnerSelection = selection;
    if (duo) stage?.scene.add(partner.object);
    ui.setPartner(selection, partnerName);
    syncModelTuning();
    rememberPreferences({ partnerAvatar: retained ? selection : 'default' });
    if (!retained) ui.message('浏览器未能保存该 VRM，刷新后需重新导入。', true);
  } catch (error) {
    if (request !== partnerRequest) return;
    ui.setPartner(partnerSelection, partnerName);
    ui.message('2P · ' + (error instanceof Error ? error.message : String(error)), true);
  }
}

function selectCharacter(next: Character, selection: AvatarSelection): void {
  wakePreview();
  character.object.removeFromParent();
  character = next;
  avatarSelection = selection;
  stage?.scene.add(character.object);
  ui.setVrm(avatarSelection, fileVrm);
  syncModelTuning();
  if (selection !== 'vrm' || localAvatarStored) rememberPreferences({ avatar: selection });
}

async function changeAvatar(selection: AvatarSelection): Promise<void> {
  const request = ++loads.vrm;
  if (selection === 'default') {
    selectCharacter(mannequin, 'default');
    return;
  }
  if (selection === 'vrm') {
    if (avatar) {
      selectCharacter(avatar, selection);
      return;
    }
    ui.message('正在恢复上次导入的 VRM…');
    try {
      const saved = await savedLocalAvatar;
      if (request !== loads.vrm) return;
      if (!saved) throw new Error('找不到浏览器中保存的 VRM，请重新导入。');
      const loaded = await loadLocalModel(saved.blob, 1);
      if (request !== loads.vrm) {
        loaded.dispose();
        return;
      }
      avatar = loaded;
      fileVrm = saved.name;
      localAvatarStored = true;
      selectCharacter(loaded, selection);
      ui.message(`已恢复 ${saved.name}`);
    } catch (error) {
      if (request !== loads.vrm) return;
      ui.setVrm(avatarSelection, fileVrm);
      ui.message(error instanceof Error ? error.message : String(error), true);
    }
    return;
  }
  const entry = builtinAvatars[selection];
  const cached = builtinModels.get(selection);
  if (cached) {
    selectCharacter(cached, selection);
    ui.message(`已加载 ${entry.label}`);
    return;
  }
  ui.message(`正在加载 ${entry.label}…`);
  try {
    const [{ VrmCharacterAdapter }, data] = await Promise.all([
      import('./character/VrmCharacterAdapter'), loadBuiltinAvatarData(selection),
    ]);
    if (request !== loads.vrm) return;
    const loaded = await VrmCharacterAdapter.fromBuffer(data, readModelTuning(1, selection, preferences.armTuning[selection]));
    if (request !== loads.vrm) {
      loaded.dispose();
      return;
    }
    builtinModels.set(selection, loaded);
    selectCharacter(loaded, selection);
    ui.message(`已加载 ${entry.label}`);
  } catch (error) {
    if (request !== loads.vrm) return;
    ui.setVrm(avatarSelection, fileVrm);
    ui.message(`${entry.label}：${error instanceof Error ? error.message : String(error)}`, true);
  }
}

function isDemoAudioActive(): boolean {
  return isDemo(currentEntry.chart) && !currentAudio;
}

async function decodeDemo(coop: boolean): Promise<AudioBuffer> {
  // Keep audio in lazy JS modules so download managers cannot intercept playback.
  const { default: dataUrl } = coop
    ? await import('./assets/yc2-coop.mp3?inline')
    : await import('./assets/neon-footwork-demo.mp3?inline');
  const binary = atob(dataUrl.slice(dataUrl.indexOf(',') + 1));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < bytes.length; i++) bytes[i] = binary.charCodeAt(i);
  return player.decodeAudio(bytes.buffer);
}

async function syncDemoAudio(): Promise<void> {
  const token = ++demoAudioToken;
  if (!isDemoAudioActive() || demoAudioCleared) {
    if (!currentAudio && player.hasAudio) {
      player.setAudio(undefined);
      ui.setAudio(undefined);
    }
    return;
  }
  const chart = currentEntry.chart;
  const coop = chart === coopDemo;
  if (!demoAudioPromise || (demoAudioChart === coopDemo) !== coop) {
    if (player.hasAudio) assignAudio();
    demoAudioChart = chart;
    demoAudioPromise = decodeDemo(coop).catch(() => undefined);
  }
  const buffer = await demoAudioPromise;
  if (!buffer && token === demoAudioToken) {
    demoAudioPromise = undefined;
    ui.message('Demo 音频加载失败', true);
  }
  if (token !== demoAudioToken || !isDemoAudioActive() || demoAudioCleared || !buffer) return;
  if (!player.hasAudio) player.setAudio(buffer);
  ui.setAudio(coop ? '朝你大胯捏一把 · 毛家超 / 马丽波' : DEMO_AUDIO_LABEL);
}

function clearAudio(): void {
  demoAudioCleared = true;
  ++demoAudioToken;
  ++loads.audio;
  assignAudio();
}

function assignAudio(file?: File, buffer?: AudioBuffer): void {
  if (file) ++demoAudioToken;
  currentAudio = file;
  player.setAudio(buffer);
  wakePreview();
  ui.setAudio(file?.name);
}

async function chartText(file: File): Promise<string> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes);
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch (error) {
    if (/\.json$/i.test(file.name)) throw error;
    return new TextDecoder('gb18030', { fatal: true }).decode(bytes);
  }
}

interface ParsedSimfile { text: string; file: File; score: SscFile; hash: string }

async function readSimfiles(files: File[]): Promise<ParsedSimfile[]> {
  return Promise.all(files.map(async file => {
    const read = /\.sm$/i.test(file.name) ? readSm : readSsc;
    try {
      const text = await chartText(file);
      return { file, text, score: read(text, file.name), hash: contentHash(text) };
    }
    catch (error) {
      if (files.length === 1) throw error;
      throw new Error(`${file.name}：${error instanceof Error ? error.message : String(error)}`);
    }
  }));
}

const musicTag = (file: SscFile): string | undefined => file.tags.MUSIC?.trim().split(/[\\/]/).at(-1)?.normalize().toLowerCase();

function combineSimfiles(parsed: SscFile[]): SscFile {
  const first = parsed[0];
  if (parsed.length === 1) return first;
  const music = musicTag(first);
  if (!music || parsed.some(file => musicTag(file) !== music)) {
    throw new Error('同时导入多个谱面文件时，请选择 #MUSIC 相同的同一首歌曲。');
  }
  return {
    ...first,
    format: parsed.some(file => file.format === 'E舞原谱') ? 'E舞原谱' : first.format,
    difficulties: parsed.flatMap(file => file.difficulties.map(difficulty => ({
      ...difficulty, songTags: file.tags,
    }))),
  };
}

async function loadFiles(files: File[], resume?: PlaybackResume, directory?: FileSystemDirectoryHandle): Promise<void> {
  checkpointPlayback();
  const kinds = new Map<keyof typeof loads, File>();
  let chartFiles: File[] = [];
  const unsupported: string[] = [];
  for (const file of files) {
    const extension = file.name.split('.').at(-1)?.toLowerCase();
    if (extension === 'json' || extension === 'ssc' || extension === 'sm') chartFiles.push(file);
    else if (extension === 'vrm') kinds.set('vrm', file);
    else if (extension && ['mp3', 'ogg', 'wav'].includes(extension)) {
      if (kinds.has('audio')) {
        ui.message('每次可导入一份音频，请重新选择谱面和对应的音频。', true);
        return;
      }
      kinds.set('audio', file);
    }
    else unsupported.push(file.name);
  }
  ui.message(resume ? '正在恢复上次的谱面和音频…' : '正在加载本地文件…');
  const importedFiles: string[] = [];
  const errors: string[] = unsupported.map(name => `不支持 ${name}`);
  const warnings: string[] = [];
  // Apply the chart first so loading a bundle never starts the previous chart with new audio.
  const chartFile = chartFiles[0];
  const suppliedAudio = kinds.get('audio');
  let audioFile = suppliedAudio;
  const vrmFile = kinds.get('vrm');
  const chartRequest = chartFile ? ++loads.chart : loads.chart;
  const audioRequest = (audioFile || resume || (chartFile && currentEntry.songId)) ? ++loads.audio : loads.audio;
  const vrmRequest = vrmFile ? ++loads.vrm : loads.vrm;
  const isSimfile = chartFiles.length > 0 && chartFiles.every(file => /\.(ssc|sm)$/i.test(file.name));
  const supersededChart = () => Boolean((chartFile || resume) && chartRequest !== loads.chart
    || resume && audioRequest !== loads.audio);
  let ssc: SscSelection | undefined;
  let checkpoint = resume?.checkpoint;

  if (chartFile) {
    ui.cancelSscChoice();
    try {
      let result: ReturnType<typeof parseChart>;
      let songId: string;
      let cached: PlaybackMedia | undefined;
      if (isSimfile) {
        const parsed = await readSimfiles(chartFiles);
        const input = combineSimfiles(parsed.map(part => part.score));
        const title = (input.tags.TITLE || input.tags.TITLETRANSLIT)?.trim().normalize().toLowerCase();
        const music = musicTag(input);
        songId = `sim-${contentHash(JSON.stringify(title && music
          ? [title, music, input.tags.ARTIST?.trim().normalize().toLowerCase() ?? '']
          : parsed.map(part => part.hash).sort()))}`;
        await mediaWrite;
        if (input.difficulties.some(d => d.lr)) songId = 'lr-' + parsed.map(p => p.hash).join('-');
        cached = resume?.media ?? await readPlaybackMedia(songId);
        if (supersededChart()) return;
        checkpoint ??= cached && readCheckpoint(cached.id);
        let parts = parsed;
        let file = input;
        let expanded = false;
        if (!resume && cached?.charts.length) {
          const previous = await readSimfiles(cached.charts);
          const merged = new Map(previous.map(part => [part.hash, part]));
          for (const part of parsed) merged.set(part.hash, part);
          parts = [...merged.values()];
          expanded = merged.size > previous.length;
          chartFiles = [...merged.values()].map(part => part.file);
          file = combineSimfiles([...merged.values()].map(part => part.score));
        }
        const savedIndex = checkpoint?.difficulty ?? 0;
        const requested = resume?.mode;
        const preferred = !requested || file.difficulties[savedIndex]?.mode === requested ? savedIndex
          : file.difficulties.findIndex(difficulty => difficulty.mode === requested);
        let start = 0;
        const ranges = parts.map(part => {
          const range = { ...part, start };
          start += part.score.difficulties.length;
          return range;
        });
        const selected = ranges.some((part, i) => parsed.includes(parts[i]) && preferred >= part.start
          && preferred < part.start + part.score.difficulties.length);
        const index = resume || (checkpoint && !expanded && selected) ? (file.difficulties[preferred] ? preferred : 0)
          : file.difficulties.length === 1 ? 0 : await ui.chooseSscChart(file.title, file.difficulties, file.format);
        if (supersededChart()) return;
        if (index === undefined) {
          ui.message(`已取消导入 ${file.format}。`);
          return;
        }
        result = loadDifficulty(file, index);
        const sources = ranges.map((part, i) => ({ ...part,
          location: new ExportLocation(part.hash, parsed.includes(parts[i]) ? directory : undefined),
        }));
        ssc = { source: { file, parts: sources, converted: new Map([[index, result]]) }, index };
      } else {
        if (chartFiles.length > 1) throw new Error('JSON 谱面请单独导入；同曲的 SM／SSC 文件可以一起导入。');
        const source = await chartText(chartFile);
        if (supersededChart()) return;
        result = parseChart(JSON.parse(source), chartFile.name);
        songId = `json-${contentHash(source)}`;
        await mediaWrite;
        cached = resume?.media ?? await readPlaybackMedia(songId);
        checkpoint ??= cached && readCheckpoint(cached.id);
      }
      if (supersededChart()) return;
      const entry = { chart: result.chart, ssc, files: chartFiles, songId };
      if (audioRequest === loads.audio && (resume || currentEntry.songId !== songId)) {
        audioFile ??= cached?.audio;
        if (resume || cached || currentEntry.songId || suppliedAudio) {
          player.pause();
          assignAudio();
        }
      }
      imported[result.chart.mode] = entry;
      if (!preferences.manualPreview && result.chart.preview && preview !== result.chart.preview) {
        preview = result.chart.preview;
        rememberPreferences({ preview });
      }
      applyChart(entry);
      if (chartFootEdits(result.chart).size) warnings.push('已恢复之前的脚法编辑');
      warnings.push(...result.warnings);
      importedFiles.push(...chartFiles.map(file => file.name));
    } catch (error) {
      if (supersededChart()) return;
      errors.push(`${chartFile.name}：${error instanceof Error ? error.message : String(error)}`);
      if (isSimfile || chartFiles.length > 1 || suppliedAudio) {
        ui.message(errors.join(' · '), true);
        return;
      }
    }
  }

  let audioLoaded = false;
  const loadAudio = async (file: File) => {
    try {
      const buffer = await player.decodeAudio(file);
      if (audioRequest !== loads.audio || supersededChart()) return;
      assignAudio(file, buffer);
      audioLoaded = true;
      importedFiles.push(file.name);
    } catch {
      errors.push(`${file.name}：浏览器无法解码音频。`);
    }
  };
  const loadVrm = async (file: File) => {
    try {
      const loaded = await loadLocalModel(file, 1);
      if (vrmRequest !== loads.vrm || supersededChart()) {
        loaded.dispose();
        return;
      }
      const retained = await saveLocalAvatar(file);
      if (vrmRequest !== loads.vrm || supersededChart()) {
        loaded.dispose();
        return;
      }
      avatar?.dispose();
      avatar = loaded;
      fileVrm = file.name;
      localAvatarStored = retained;
      selectCharacter(loaded, 'vrm');
      importedFiles.push(file.name);
      if (!retained) warnings.push('浏览器未能保存该 VRM，刷新后需重新导入。');
    } catch (error) {
      errors.push(`${file.name}：${error instanceof Error ? error.message : String(error)}`);
    }
  };
  await Promise.all([audioFile && loadAudio(audioFile), vrmFile && loadVrm(vrmFile)]);
  if (supersededChart() || (audioFile && audioRequest !== loads.audio)
    || (vrmFile && vrmRequest !== loads.vrm)) return;
  if (resume || checkpoint) {
    if (checkpoint) {
      player.restore(checkpoint.snapshot);
      motion.reset();
      duo?.reset();
      ui.setRate(player.rate);
    }
    if (!await rememberPlayback(true)) warnings.push('浏览器未能保存这次播放会话。');
    if (supersededChart() || audioRequest !== loads.audio) return;
    const restored = checkpoint ? '已恢复上次的播放进度' : '已恢复上次导入的文件';
    ui.message([restored, ...importedFiles, ...errors, ...warnings].join(' · '), errors.length > 0);
    return;
  }
  if (!await rememberPlayback(Boolean(chartFile))) warnings.push('浏览器未能保存这次播放会话。');
  if (supersededChart() || (audioFile && audioRequest !== loads.audio) || (vrmFile && vrmRequest !== loads.vrm)) return;
  const feedback = [...errors, ...warnings];
  if (importedFiles.length) feedback.unshift(`已加载 ${importedFiles.join('、')}`);
  const showingImportedSsc = ssc && currentSsc?.source === ssc.source;
  const autoplay = showingImportedSsc && player.canAutoplay && (!audioFile || audioLoaded);
  if (showingImportedSsc && !autoplay) feedback.push('点击播放开始。');
  ui.message(feedback.join(' · ') || '没有可加载的文件。', errors.length > 0);
  if (autoplay) void play();
}
