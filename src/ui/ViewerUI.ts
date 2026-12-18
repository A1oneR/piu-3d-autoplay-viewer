import { canPickFolder } from '../storage/exportFolder';
import { ArcadeLayoutEditor, layoutPanel } from './ArcadeLayoutEditor';
import { AvatarCropDialog, avatarCropDialogMarkup } from './AvatarCropDialog';
import { bindLanguage, english, feedback, t } from './i18n';
import { bpmLabel } from '../engine/timing';
import type { Chart } from '../engine/chart';
import type { FootEdit } from '../engine/footworkEdits';
import type { Speed } from '../engine/PlaybackEngine';
import type { SscDifficulty } from '../engine/parseSsc';
import type { LoopPoint, LoopSelection } from '../engine/LoopRange';
import type { Tuning } from '../character/MotionController';
import { brightnessRange, builtinAvatars, hasBuiltinAvatar, relaxedArmLimit } from '../character/avatars';
import type { AvatarSelection, ModelTuning } from '../character/avatars';
import { ARROWS, PAD_NAMES, arcadeDistanceRange, e5CenterRange } from '../scene/layout';
import type { StageStyle } from '../scene/layout';
import type { ArcadeStyle, DancerStudioProfile } from '../scene/arcadeLayout';
import { defaultDancerStudioProfile } from '../scene/arcadeLayout';
import type { Mode, Preview } from '../scene/layout';
import { LoopControls } from './LoopControls';
import { FootEditor } from './FootEditor';
import { scrollRange } from '../storage/viewerStorage';
import type { RecentImport, ViewerPreferences } from '../storage/viewerStorage';
import type { ArrowPalette, HighwaySettings } from './NoteHighway';

type Files = (files: File[]) => void;
type Callbacks = {
  files: Files;
  recentImports: () => Promise<RecentImport[]>;
  openRecent: (id: string) => void;
  play: () => void;
  seek: (time: number) => void;
  scrub: (active: boolean) => void;
  setLoopPoint: (point: LoopPoint, time?: number) => void;
  toggleLoop: () => void;
  time: () => number;
  editFootwork: (changes: readonly FootEdit[]) => void;
  exportFootwork: () => void;
  exportAll: (changeFolder: boolean) => void;
  openFolder: () => void;
  hitSound: (enabled: boolean) => void;
  rate: (value: Speed) => void;
  mode: (value: Mode) => void;
  preview: (value: Preview) => void;
  palette: (value: ArrowPalette) => void;
  scrollMode: (value: HighwaySettings['scrollMode']) => void;
  scrollRate: (value: number) => void;
  arcadeScrollRate: (value: number) => void;
  arcadeLayouts: (value: HighwaySettings['arcadeLayouts']) => void;
  arcadeStyle: (value: ArcadeStyle) => void;
  dancerStudioProfile: (profile: DancerStudioProfile) => void;
  arcadeDistance: (value: number) => void;
  quality: (value: ViewerPreferences['quality']) => void;
  stageStyle: (value: StageStyle) => void;
  lightChart: (value: boolean) => void;
  coop: (value: boolean) => void;
  tuningPlayer: (owner: 1 | 2) => void;
  modelTuning: (key: keyof ModelTuning, value: number) => void;
  e5CenterScale: (value: number) => void;
  showArcade: (value: boolean) => void;
  difficulty: (index: number) => void;
  partner: (selection: AvatarSelection, file?: File) => void;
  focusPlayer: (player: number) => void;
  character: (value: AvatarSelection) => void;
  demo: () => void;
  resetCamera: () => void;
  clearAudio: () => void;
  pad: (index: number) => void;
};
const rates: Speed[] = [0.25, 0.5, 1];
const audioAccept = '.mp3,.ogg,.wav,audio/mpeg,audio/ogg,audio/wav';

function byId<T extends HTMLElement>(root: HTMLElement, id: string): T {
  return root.querySelector<T>(`#${id}`)!;
}

function stamp(seconds: number): string {
  const units = Math.floor(Math.abs(seconds) * 100 + 0.000001);
  const minutes = Math.floor(units / 6000);
  const whole = Math.floor(units / 100) % 60;
  return `${seconds < 0 ? '−' : ''}${String(minutes).padStart(2, '0')}:${String(whole).padStart(2, '0')}.${String(units % 100).padStart(2, '0')}`;
}

export class ViewerUI {
  readonly stage: HTMLElement;
  readonly highway: HTMLCanvasElement;
  readonly quickEdit: HTMLButtonElement;
  private readonly slider: HTMLInputElement;
  private readonly loopControls: LoopControls;
  private readonly footEditor: FootEditor;
  private readonly playButton: HTMLButtonElement;
  private readonly status: HTMLElement;
  private readonly mode: HTMLSelectElement;
  private readonly preview: HTMLSelectElement;
  private readonly rig: HTMLSelectElement;
  private readonly layoutEditor: ArcadeLayoutEditor;
  private readonly avatarCropper: AvatarCropDialog;
  private readonly clock: HTMLElement;
  private readonly combo: HTMLElement;
  private readonly duration: HTMLElement;
  private readonly padButtons: HTMLElement;
  private readonly loadVrm: HTMLButtonElement;
  private readonly audioStatus: HTMLElement;
  private readonly sscDialog: HTMLDialogElement;
  private readonly sscForm: HTMLFormElement;
  private readonly sscDifficulty: HTMLSelectElement;
  private readonly sscDifficultyControl: HTMLElement;
  private sscDifficulties?: readonly SscDifficulty[];
  private sscSelection?: (index?: number) => void;
  private readonly debugButtons: HTMLButtonElement[] = [];
  private wasPlaying = false;
  private updateTempo?: (time: number) => void;
  private refreshChartLabels?: () => void;
  private refreshSource?: () => void;
  private audioName?: string;
  private avatarName?: string;
  private statusMessage = '内置 Demo 已就绪';
  private stageMessage?: string;
  private format = 'SSC';
  private scrubbing = false;

  private dsProfile: DancerStudioProfile;

  constructor(private readonly root: HTMLElement, tuning: Tuning, private readonly callbacks: Callbacks,
    display: Pick<HighwaySettings, 'arcadeLayouts' | 'arcadeStyle' | 'dancerStudioProfile' | 'scrollMode' | 'scrollRate' | 'arcadeScrollRate'> & { hitSound: boolean; lightChart: boolean; quality: ViewerPreferences['quality']; stageStyle: StageStyle; arcadeDistance: number; e5CenterScale: number }) {
    this.dsProfile = { ...display.dancerStudioProfile };
    root.innerHTML = `
      <div class="app-shell">
        <header class="topbar">
          <div class="brand">
            <div class="brand-mark" aria-hidden="true"><i></i><i></i><i></i><i></i><i></i></div>
            <div><h1>PIU <span>3D</span></h1><div class="brand-sub">AUTOPLAY VIEWER</div></div>
            <button type="button" id="language" class="tool">English</button>
          </div>
          <nav class="tools" aria-label="导入与视图">
            <div class="imports">
              <button id="open-chart" class="tool" type="button" title="可同时选择谱面和一份配套音频"><span aria-hidden="true">♪</span> 导入谱面＋音频</button>
              <button type="button" class="tool" id="open-folder"${canPickFolder ? '' : ' hidden'}>导入文件夹</button>
              <button id="open-recent" class="tool" type="button">最近导入</button>
              <button id="open-audio" class="tool" type="button"><span aria-hidden="true">◖))</span> 导入音频</button>
              <button id="open-vrm" class="tool" type="button"><span aria-hidden="true">◇</span><b class="duo-key">1P</b> 导入 VRM</button>
            </div>
            <div class="selectors">
              <label class="select-wrap"><span>模式</span><select id="mode" aria-label="踏板模式"><option value="single">Single · 5 键</option><option value="double">Double · 10 键</option></select></label>
              <label class="select-wrap"><span>踏板</span><select id="preview" aria-label="踏板预览方式"><option value="piu">PIU · 有栏杆</option><option value="e5">E舞成名 · 无栏杆</option></select></label>
              <label id="ssc-difficulty-control" class="select-wrap" hidden><span>难度</span><select id="ssc-difficulty" aria-label="SSC 难度"></select></label>
              <label class="select-wrap"><span class="solo-key">角色</span><span class="duo-key">1P</span><select id="rig" aria-label="角色模型"><option value="default">程序化人偶</option><option value="vrm" disabled>本地 VRM</option>${Object.keys(builtinAvatars).filter(hasBuiltinAvatar).map(id => `<option value="${id}">${builtinAvatars[id].label}</option>`).join('')}</select></label>
            </div>
          </nav>
          <input id="file-chart" type="file" accept=".ssc,.sm,.json,application/json,${audioAccept}" multiple hidden>
          <input id="file-audio" type="file" accept="${audioAccept}" hidden>
          <input id="file-vrm" type="file" accept=".vrm" hidden>
        </header>

        <main class="workspace">
          <section class="panel chart-panel" aria-labelledby="chart-heading">
            <div class="panel-heading">
              <h2 id="chart-heading">谱面</h2>
              <div class="foot-actions">
                <button id="quick-edit" class="tool" type="button" aria-pressed="false" aria-controls="highway" aria-describedby="quick-hint">快捷编辑</button>
                <button id="foot-open" class="tool" type="button">编辑脚法</button>
              </div>
            </div>
            <div class="chart-summary"><strong id="chart-title"></strong><span id="chart-meta"></span>
              <select id="focus-player" aria-label="编辑玩家" hidden><option value="0">全部玩家</option><option value="1">1P</option><option value="2">2P</option></select></div>
            <div class="highway-frame">
              <canvas id="highway" aria-label="由下至上滚动的谱面"></canvas>
              <div id="quick-hint"><span>左键 · 左脚</span><span>右键 · 右脚</span></div>
            </div>
            <div class="scroll-controls">
              <div class="scroll-control"><label for="scroll-rate">左侧谱面流速<output id="scroll-rate-value" for="scroll-rate"></output></label><input id="scroll-rate" aria-label="谱面流速" type="range" min="${scrollRange.min}" max="${scrollRange.max}" step="0.05" value="${display.scrollRate}"></div>
              <div class="scroll-control"><label for="arcade-scroll-rate">街机屏流速<output id="arcade-scroll-rate-value" for="arcade-scroll-rate"></output></label><input id="arcade-scroll-rate" aria-label="街机屏流速" type="range" min="${scrollRange.min}" max="${scrollRange.max}" step="0.05" value="${display.arcadeScrollRate}"></div>
            </div>
            <div class="legend">
              <span><i></i><b class="solo-key">左脚 L</b><b class="duo-key">1P</b></span><span><i></i><b class="solo-key">右脚 R</b><b class="duo-key">2P</b></span>
              <label class="scroll-mode">
                <select id="scroll-mode" aria-label="谱面流速模式">
                  <option value="constant">恒定流速</option>
                  <option value="bpm">跟随原谱 BPM</option>
                </select>
              </label>
            </div>
          </section>

          <section class="panel viewport" aria-label="3D 角色舞台">
            <div id="stage"></div>
            <div id="multi-view" hidden>
              <div class="angle rear"><span>后侧</span></div>
              <div class="angle front"><span>正面</span></div>
              <div class="angle steps"><span>脚部俯视</span></div>
              <div class="score-view"><canvas id="multi-score" aria-label="街机谱面"></canvas></div>
              <div class="feet-view">
                <div class="multi-legend"><span><b class="solo-key">左脚 L</b><b class="duo-key">1P</b></span><span><b class="solo-key">右脚 R</b><b class="duo-key">2P</b></span><span id="multi-tempo"></span></div>
                <canvas id="multi-feet" aria-label="脚法谱面"></canvas>
              </div>
            </div>
            <div id="stage-error" class="stage-error" hidden></div>
          </section>

          <aside class="panel debug-panel">
            <details open class="scene-settings">
              <summary><h2>场景与显示</h2><span aria-hidden="true"></span></summary>
              <div class="stage-display-controls">
                <label for="coop">游玩人数</label>
                <select id="coop"><option value="solo">单人</option><option value="duo">Co-op · 双人</option></select>
                <div id="coop-info" hidden></div>
                <div id="partner-controls" hidden>
                  <label for="rig-2">2P</label>
                  <select id="rig-2"></select>
                  <button type="button" class="tool" id="open-vrm-2">导入 VRM</button>
                  <input id="file-vrm-2" type="file" accept=".vrm" hidden>
                </div>
                <label for="stage-style">场景风格</label>
                <select id="stage-style" aria-label="场景风格">
                  <option value="dark">深色舞台</option><option value="bright">明亮演播室</option><option value="arcade">街机厅</option>
                </select>
                <label for="quality">渲染质量</label>
                <select id="quality">
                  <option value="eco">节能 · 30 FPS</option>
                  <option value="balanced">均衡 · 60 FPS</option>
                  <option value="high">高画质</option>
                </select>
                <div id="gpu-info" hidden></div>
                <label for="chart-theme">谱面明暗</label>
                <select id="chart-theme"><option value="dark">深色</option><option value="light">浅色</option></select>
                <label for="arrow-palette">箭头配色</label>
                <select id="arrow-palette" aria-label="箭头配色"><option value="keys">键位色</option><option value="feet">左右脚色</option></select>
                <span class="duo-key"><b>1P</b> / <b>2P</b></span>
                <div class="screen-actions">
                  <button id="toggle-arcade" class="tool" type="button" aria-pressed="true">街机屏</button>
                  ${layoutPanel}
                </div>
                <label for="arcade-style">街机屏预览</label>
                <select id="arcade-style" aria-label="街机屏预览样式"><option value="classic">经典街机</option><option value="dancer-studio">Dancer Studio</option></select>
                <div id="ds-profile-row"${display.arcadeStyle === 'dancer-studio' ? '' : ' hidden'}>
                  <button type="button" id="ds-profile-open" class="tool" popovertarget="ds-profile-popover">玩家资料</button>
                  <section id="ds-profile-popover" popover aria-labelledby="ds-profile-heading">
                    <header><h2 id="ds-profile-heading">Dancer Studio 玩家资料</h2>
                      <button type="button" class="tool" aria-label="关闭" popovertarget="ds-profile-popover" popovertargetaction="hide">×</button>
                    </header>
                    ${([1, 2] as const).map(side => `
                      <div class="ds-player-card">
                        <strong>${side}P 玩家</strong>
                        <div class="ds-avatar-row">
                          <div class="ds-avatar-preview" data-side="${side}">
                            <img id="ds-avatar-img-${side}" alt="" hidden>
                            <span id="ds-avatar-fallback-${side}">${side}P</span>
                          </div>
                          <div class="ds-avatar-actions">
                            <button type="button" id="ds-avatar-pick-${side}" class="tool">选择头像</button>
                            <button type="button" id="ds-avatar-clear-${side}" class="tool">清除头像</button>
                            <input id="ds-avatar-file-${side}" type="file" accept="image/*" hidden>
                          </div>
                        </div>
                        <input id="ds-name-${side}" type="text" maxlength="40" placeholder="输入玩家名" aria-label="${side}P 玩家名">
                      </div>
                    `).join('')}
                  </section>
                </div>
                <label for="arcade-side">谱道位置</label>
                <select id="arcade-side" aria-label="街机谱道位置"><option value="left">谱道靠左</option><option value="right">谱道靠右</option><option value="center">谱道居中</option><option value="custom" hidden>自定义</option></select>
                <div class="tuning">
                  <label title="以踏板中心为基准"><span>街机屏距离<output></output></span><input type="range" id="arcade-distance" aria-label="街机屏距离" min="${arcadeDistanceRange.min}" max="${arcadeDistanceRange.max}" step="0.01" value="${display.arcadeDistance}"></label>
                </div>
                <div class="camera-actions">
                  <button id="reset-camera" class="tool camera-button" type="button"><span aria-hidden="true">⟲</span> 重置镜头</button>
                  <button id="expand-view" class="tool camera-button" type="button" aria-controls="multi-view" aria-expanded="false">
                    <span class="enter-view">⛶ 多机位</span><span class="leave-view">退出多机位</span>
                  </button>
                </div>
                <div class="stage-info"><span id="stage-mode"></span><span>拖动旋转 · 滚轮缩放</span></div>
              </div>
            </details>
            <details open>
              <summary><h2>动作调校</h2><span aria-hidden="true"></span></summary>
              <div class="debug-body">
                <div class="tuning" id="tuning"></div>
                <fieldset class="tuning e5-tuning" id="model-tuning">
                  <legend>角色调校</legend>
                  <div id="tuning-player" hidden>
                    <button type="button" class="tool" id="tune-1" aria-pressed="true">1P</button>
                    <button type="button" class="tool" id="tune-2" aria-pressed="false">2P</button>
                  </div>
                  <label><span>模型亮度<output></output></span><input type="range" id="model-brightness" min="${brightnessRange.min}" max="${brightnessRange.max}" step="1"></label>
                  <label><span>手臂外展<output></output></span><input type="range" id="arm-abduction" min="0" max="${relaxedArmLimit.abduction}" step="0.5"></label>
                  <label><span>手腕外倾<output></output></span><input type="range" id="wrist-tilt" min="0" max="${relaxedArmLimit.wristTilt}" step="0.5"></label>
                </fieldset>
                <fieldset class="tuning e5-tuning" id="e5-tuning" disabled>
                  <legend>E舞</legend>
                  <label><span>中键大小<output></output></span><input type="range" id="e5-center-scale" min="${e5CenterRange.min}" max="${e5CenterRange.max}" step="0.01" value="${display.e5CenterScale}"></label>
                </fieldset>
                <section class="pad-section"><h3>踏板测试</h3><div id="pad-buttons"></div></section>
                <section class="source-section">
                  <h3>素材</h3>
                  <button id="reset-demo" class="tool demo-button" type="button">载入内置 Demo <span aria-hidden="true">↗</span></button>
                  <div class="audio-row"><span id="audio-status" title="未加载音频">内部时钟</span><button id="clear-audio" class="text-button" type="button" hidden aria-label="移除音频">移除</button></div>
                </section>
              </div>
            </details>
          </aside>
        </main>

        <section class="panel player" aria-label="播放控制">
          <button id="play" type="button" aria-label="播放" title="播放／暂停（空格）"><span aria-hidden="true">▶</span><b>播放</b></button>
          <div class="timeline">
            <div class="times"><output id="current-time">00:00.00</output><output id="duration">00:00.00</output></div>
            <div class="seek-track">
              <input id="seek" type="range" min="0" max="1" step="0.001" value="0" aria-label="播放进度">
              <div id="loop-rail">
                <span id="loop-band" hidden></span>
                <div id="loop-a" class="loop-marker" role="slider" tabindex="0" aria-label="循环起点 A" hidden>A</div>
                <div id="loop-b" class="loop-marker" role="slider" tabindex="0" aria-label="循环终点 B" hidden>B</div>
              </div>
            </div>
            <div class="loop-tools" role="group" aria-label="循环与提示音">
              <button id="loop-toggle" type="button" aria-pressed="false">A/B 循环</button>
              <button id="set-loop-a" type="button" aria-label="将 A 设为当前进度" title="将 A 设为当前进度">A <span id="loop-a-time">设定</span></button>
              <button id="set-loop-b" type="button" aria-label="将 B 设为当前进度" title="将 B 设为当前进度">B <span id="loop-b-time">设定</span></button>
              <button id="hit-sound" type="button" aria-pressed="${display.hitSound}" title="踩键时播放短提示音"><span aria-hidden="true">♪</span> 键位提示音</button>
            </div>
          </div>
          <div class="rates" aria-label="播放速度">${rates.map(rate => `<button type="button" data-rate="${rate}" aria-pressed="${rate === 1}">${rate === 1 ? '1.0' : rate}×</button>`).join('')}</div>
          <div class="combo"><output id="combo">0</output><span>连击</span></div>
        </section>

        <footer><span id="status" role="status">内置 Demo 已就绪</span><span class="drop-hint">可拖入 SSC / SM / JSON、音频、VRM</span></footer>
      </div>
      <div id="drop-overlay" hidden><strong>松开以加载文件</strong><span>SSC / SM / JSON · MP3 / OGG / WAV · VRM</span></div>
      <dialog id="recent-dialog" aria-labelledby="recent-heading">
        <header><h2 id="recent-heading">最近导入</h2><button class="tool" type="button" id="recent-close">关闭</button></header>
        <div id="recent-list"></div>
      </dialog>
      <dialog id="ssc-dialog" aria-labelledby="ssc-heading">
        <form id="ssc-form">
          <header><h2 id="ssc-heading">选择 SSC 难度</h2><p id="ssc-song"></p></header>
          <div id="ssc-choices" role="group" aria-label="可用谱面"></div>
          <div class="ssc-actions">
            <button type="button" class="tool" id="ssc-cancel">取消</button>
            <button type="submit" class="tool primary">载入并播放</button>
          </div>
        </form>
      </dialog>
      <dialog id="folder-choice"><form method="dialog">
        <h2></h2><select size="7" required></select>
        <div class="ssc-actions"><button class="tool primary" value="ok">确定</button>
          <button class="tool" value="cancel" formnovalidate>取消</button></div>
      </form></dialog>
      <dialog id="foot-dialog" aria-labelledby="foot-heading">
        <header><div><h2 id="foot-heading">编辑脚法</h2><p id="foot-context"></p></div><button id="foot-close" class="tool" type="button">完成</button></header>
        <div class="foot-nav"><select id="foot-player" aria-label="编辑玩家" hidden></select><button id="foot-prev" class="tool" type="button" aria-label="上一页">‹</button><output id="foot-page"></output><button id="foot-next" class="tool" type="button" aria-label="下一页">›</button><button id="foot-follow" class="tool" type="button">定位播放头</button></div>
        <div id="foot-rows"></div>
        <footer>
          <output id="batch-status" role="status"></output>
          <button id="foot-export" class="tool" type="button">当前难度 JSON</button>
          <button id="batch-folder" class="tool" type="button" hidden>另选目录</button>
          <button id="batch-export" class="tool primary" type="button" hidden>导出全部 LR + JSON</button>
        </footer>
      </dialog>
      ${avatarCropDialogMarkup}
    `;
    this.stage = byId(root, 'stage');
    this.highway = byId(root, 'highway');
    const theme = byId<HTMLSelectElement>(root, 'chart-theme');
    theme.value = display.lightChart ? 'light' : 'dark';
    this.highway.dataset.theme = theme.value;
    theme.addEventListener('change', () => {
      this.highway.dataset.theme = theme.value;
      callbacks.lightChart(theme.value === 'light');
    });
    const quality = byId<HTMLSelectElement>(root, 'quality');
    quality.value = display.quality;
    quality.onchange = () => callbacks.quality(quality.value as ViewerPreferences['quality']);
    const style = byId<HTMLSelectElement>(root, 'stage-style');
    style.value = display.stageStyle;
    style.addEventListener('change', () => callbacks.stageStyle(style.value as StageStyle));
    this.quickEdit = byId(root, 'quick-edit');
    this.slider = byId(root, 'seek');
    this.loopControls = new LoopControls(root, callbacks.setLoopPoint, callbacks.toggleLoop, stamp);
    this.footEditor = new FootEditor(root, stamp, callbacks.time, callbacks.seek, callbacks.editFootwork, callbacks.exportFootwork);
    this.playButton = byId(root, 'play');
    this.status = byId(root, 'status');
    this.mode = byId(root, 'mode');
    this.preview = byId(root, 'preview');
    this.rig = byId(root, 'rig');
    const rig2 = byId<HTMLSelectElement>(root, 'rig-2');
    rig2.innerHTML = this.rig.innerHTML;
    rig2.onchange = () => callbacks.partner(rig2.value as AvatarSelection);
    const file2 = byId<HTMLInputElement>(root, 'file-vrm-2');
    byId(root, 'open-vrm-2').onclick = () => file2.click();
    file2.onchange = () => {
      const file = file2.files?.[0];
      file2.value = '';
      if (file) callbacks.partner('vrm', file);
    };
    const focus = byId<HTMLSelectElement>(root, 'focus-player');
    const filter = byId<HTMLSelectElement>(root, 'foot-player');
    filter.innerHTML = focus.innerHTML;
    for (const select of [focus, filter]) select.onchange = () => {
      callbacks.focusPlayer(Number(select.value));
      if (select === filter) this.footEditor.follow();
    };
    this.clock = byId(root, 'current-time');
    this.duration = byId(root, 'duration');
    this.combo = byId(root, 'combo');
    this.padButtons = byId(root, 'pad-buttons');
    this.loadVrm = byId(root, 'open-vrm');
    this.audioStatus = byId(root, 'audio-status');
    const hitSound = byId<HTMLButtonElement>(root, 'hit-sound');
    hitSound.addEventListener('click', () => {
      const enabled = hitSound.getAttribute('aria-pressed') !== 'true';
      this.callbacks.hitSound(enabled);
      hitSound.setAttribute('aria-pressed', String(enabled));
    });
    this.sscDialog = byId(root, 'ssc-dialog');
    this.sscForm = byId(root, 'ssc-form');
    this.sscDifficulty = byId(root, 'ssc-difficulty');
    this.sscDifficultyControl = byId(root, 'ssc-difficulty-control');
    this.sscForm.addEventListener('submit', event => {
      event.preventDefault();
      const choice = new FormData(this.sscForm).get('ssc-choice');
      if (typeof choice === 'string') this.finishSscChoice(Number(choice));
    });
    this.sscDialog.addEventListener('cancel', event => {
      event.preventDefault();
      this.cancelSscChoice();
    });
    byId(root, 'ssc-cancel').addEventListener('click', () => this.cancelSscChoice());
    if (window.matchMedia('(max-width: 760px)').matches) this.root.querySelector<HTMLDetailsElement>('.debug-panel > details:last-child')!.open = false;
    this.layoutEditor = new ArcadeLayoutEditor(root, display.arcadeLayouts, callbacks.arcadeLayouts);
    this.avatarCropper = new AvatarCropDialog(root);
    const arcadeStyle = byId<HTMLSelectElement>(root, 'arcade-style');
    const dsProfileRow = byId(root, 'ds-profile-row');
    arcadeStyle.value = display.arcadeStyle;
    dsProfileRow.hidden = display.arcadeStyle !== 'dancer-studio';
    arcadeStyle.addEventListener('change', () => {
      const nextStyle = arcadeStyle.value as ArcadeStyle;
      dsProfileRow.hidden = nextStyle !== 'dancer-studio';
      callbacks.arcadeStyle(nextStyle);
    });
    this.bindDancerStudioProfile();
    byId<HTMLSelectElement>(root, 'scroll-mode').value = display.scrollMode;
    this.bindControls(tuning);
    this.bindDrop();
    bindLanguage(root, () => {
      this.refreshChartLabels?.();
      this.refreshSource?.();
      this.setAudio(this.audioName);
      this.setLocalAvatar(this.avatarName);
      this.status.textContent = feedback(this.statusMessage);
      if (this.stageMessage) this.stageError(this.stageMessage);
      this.updatePlayButton();
      this.loopControls.draw();
      this.updateDifficultyLabel();
      this.stage.querySelector('canvas')?.setAttribute('aria-label', t('可旋转缩放的 3D 踏板舞台'));
    });
  }

  private bindDancerStudioProfile(): void {
    const sync = () => {
      for (const side of [1, 2] as const) {
        const nameKey = side === 1 ? 'p1Name' : 'p2Name';
        const avatarKey = side === 1 ? 'p1Avatar' : 'p2Avatar';
        const nameInput = byId<HTMLInputElement>(this.root, `ds-name-${side}`);
        if (document.activeElement !== nameInput) nameInput.value = this.dsProfile[nameKey];
        const avatarUrl = this.dsProfile[avatarKey];
        const img = byId<HTMLImageElement>(this.root, `ds-avatar-img-${side}`);
        const fallback = byId(this.root, `ds-avatar-fallback-${side}`);
        const clearBtn = byId<HTMLButtonElement>(this.root, `ds-avatar-clear-${side}`);
        if (avatarUrl) {
          if (img.src !== avatarUrl) img.src = avatarUrl;
          img.hidden = false;
          fallback.hidden = true;
          clearBtn.disabled = false;
        } else {
          img.removeAttribute('src');
          img.hidden = true;
          fallback.hidden = false;
          clearBtn.disabled = true;
        }
      }
    };
    const commit = (patch: Partial<DancerStudioProfile>) => {
      this.dsProfile = { ...this.dsProfile, ...patch };
      this.callbacks.dancerStudioProfile(this.dsProfile);
      sync();
    };
    for (const side of [1, 2] as const) {
      const nameKey = side === 1 ? 'p1Name' : 'p2Name';
      const avatarKey = side === 1 ? 'p1Avatar' : 'p2Avatar';
      const fallbackName = side === 1 ? defaultDancerStudioProfile.p1Name : defaultDancerStudioProfile.p2Name;
      const nameInput = byId<HTMLInputElement>(this.root, `ds-name-${side}`);
      nameInput.addEventListener('input', () => {
        const raw = nameInput.value.trim().slice(0, 40);
        commit({ [nameKey]: raw || fallbackName });
      });
      nameInput.addEventListener('blur', () => {
        const clean = nameInput.value.trim().slice(0, 40) || fallbackName;
        nameInput.value = clean;
        commit({ [nameKey]: clean });
      });
      const fileInput = byId<HTMLInputElement>(this.root, `ds-avatar-file-${side}`);
      const dsPopover = byId<HTMLElement>(this.root, 'ds-profile-popover');
      byId(this.root, `ds-avatar-pick-${side}`).addEventListener('click', () => fileInput.click());
      fileInput.addEventListener('change', () => {
        const file = fileInput.files?.[0];
        fileInput.value = '';
        if (!file) return;
        void this.avatarCropper.open(file, side).then(dataUrl => {
          if (dataUrl) commit({ [avatarKey]: dataUrl });
          try { if (!dsPopover.matches(':popover-open')) dsPopover.showPopover(); } catch { /* Popover API guard. */ }
        });
      });
      byId(this.root, `ds-avatar-clear-${side}`).addEventListener('click', () => commit({ [avatarKey]: undefined }));
    }
    sync();
  }

  private bindControls(tuning: Tuning): void {
    byId(this.root, 'open-folder').addEventListener('click', this.callbacks.openFolder);
    byId(this.root, 'batch-folder').addEventListener('click', () => this.callbacks.exportAll(true));
    byId(this.root, 'batch-export').addEventListener('click', () => this.callbacks.exportAll(false));
    byId(this.root, 'open-recent').addEventListener('click', () => { void this.showRecent(); });
    byId(this.root, 'recent-close').addEventListener('click', () => byId<HTMLDialogElement>(this.root, 'recent-dialog').close());
    for (const type of ['chart', 'audio', 'vrm']) {
      const input = byId<HTMLInputElement>(this.root, `file-${type}`);
      byId(this.root, `open-${type}`).addEventListener('click', () => input.click());
      input.addEventListener('change', () => {
        if (input.files?.length) this.callbacks.files(Array.from(input.files));
        input.value = '';
      });
    }
    this.mode.addEventListener('change', () => this.callbacks.mode(this.mode.value as Mode));
    this.preview.addEventListener('change', () => this.callbacks.preview(this.preview.value as Preview));
    const coop = byId<HTMLSelectElement>(this.root, 'coop');
    coop.addEventListener('change', () => this.callbacks.coop(coop.value === 'duo'));
    const palette = byId<HTMLSelectElement>(this.root, 'arrow-palette');
    palette.addEventListener('change', () => this.callbacks.palette(palette.value as ArrowPalette));
    const arcade = byId<HTMLButtonElement>(this.root, 'toggle-arcade');
    arcade.addEventListener('click', () => {
      const enabled = arcade.getAttribute('aria-pressed') !== 'true';
      arcade.setAttribute('aria-pressed', String(enabled));
      this.callbacks.showArcade(enabled);
    });
    const readKnob = (id: string, format: (value: number) => string, apply: (value: number) => void) => {
      const input = byId<HTMLInputElement>(this.root, id);
      input.addEventListener('input', () => {
        const value = input.valueAsNumber;
        this.syncKnob(id, value, format);
        apply(value);
      });
    };
    const scrollMode = byId<HTMLSelectElement>(this.root, 'scroll-mode');
    scrollMode.addEventListener('change', () => this.callbacks.scrollMode(scrollMode.value === 'bpm' ? 'bpm' : 'constant'));
    const speedText = (speed: number) => `${speed.toFixed(2).replace(/0$/, '')}×`;
    readKnob('scroll-rate', speedText, this.callbacks.scrollRate);
    readKnob('arcade-scroll-rate', speedText, this.callbacks.arcadeScrollRate);
    for (const id of ['scroll-rate', 'arcade-scroll-rate']) {
      this.syncKnob(id, byId<HTMLInputElement>(this.root, id).valueAsNumber, speedText);
    }
    const distanceText = (value: number) => `${value.toFixed(2)} m`;
    readKnob('arcade-distance', distanceText, this.callbacks.arcadeDistance);
    this.syncKnob('arcade-distance', byId<HTMLInputElement>(this.root, 'arcade-distance').valueAsNumber, distanceText);
    byId(this.root, 'tune-1').onclick = () => this.callbacks.tuningPlayer(1);
    byId(this.root, 'tune-2').onclick = () => this.callbacks.tuningPlayer(2);
    readKnob('model-brightness', value => value + '%', value => this.callbacks.modelTuning('brightness', value));
    readKnob('arm-abduction', value => `${value}°`, value => this.callbacks.modelTuning('abduction', value));
    readKnob('wrist-tilt', value => `${value}°`, value => this.callbacks.modelTuning('wristTilt', value));
    const percent = (value: number) => `${Math.round(value * 100)}%`;
    readKnob('e5-center-scale', percent, this.callbacks.e5CenterScale);
    this.syncKnob('e5-center-scale', byId<HTMLInputElement>(this.root, 'e5-center-scale').valueAsNumber, percent);
    this.sscDifficulty.addEventListener('change', () => this.callbacks.difficulty(Number(this.sscDifficulty.value)));
    this.rig.addEventListener('change', () => this.callbacks.character(this.rig.value as AvatarSelection));
    this.playButton.addEventListener('click', this.callbacks.play);
    byId(this.root, 'reset-camera').addEventListener('click', this.callbacks.resetCamera);
    const expand = byId(this.root, 'expand-view');
    const views = byId(this.root, 'multi-view');
    const cameraActions = expand.parentElement!;
    const toggleView = () => {
      const open = Boolean(views.hidden);
      views.hidden = !open;
      document.body.classList.toggle('multi-camera', open);
      (open ? views.parentElement! : cameraActions).append(expand);
      expand.setAttribute('aria-expanded', String(open));
      expand.blur();
    };
    expand.addEventListener('click', toggleView);
    window.addEventListener('keydown', event => {
      if (event.key === 'Escape' && !views.hidden && !document.querySelector('dialog[open]')) toggleView();
    });
    byId(this.root, 'reset-demo').addEventListener('click', this.callbacks.demo);
    byId(this.root, 'clear-audio').addEventListener('click', this.callbacks.clearAudio);

    for (const button of this.root.querySelectorAll<HTMLButtonElement>('button[data-rate]')) {
      button.addEventListener('click', () => {
        const rate = Number(button.dataset.rate) as Speed;
        this.callbacks.rate(rate);
        this.setRate(rate);
      });
    }

    this.slider.addEventListener('input', () => this.callbacks.seek(this.slider.valueAsNumber));
    this.slider.addEventListener('pointerdown', () => {
      this.scrubbing = true;
      this.callbacks.scrub(true);
    });
    const finishScrub = () => {
      if (!this.scrubbing) return;
      this.scrubbing = false;
      this.callbacks.scrub(false);
    };
    window.addEventListener('pointerup', finishScrub);
    window.addEventListener('pointercancel', finishScrub);
    this.slider.addEventListener('change', finishScrub);
    window.addEventListener('keydown', event => {
      if (event.code === 'Space' && !event.repeat && !(event.target instanceof HTMLElement
        && event.target.closest('button, input, select, summary, textarea, a, [contenteditable], [role="slider"]'))) {
        event.preventDefault();
        this.callbacks.play();
      }
    });

    const knobs = [
      { key: 'lift', label: '抬脚高度', max: 0.42, step: 0.01, format: (v: number) => `${Math.round(v * 100)} cm` },
      { key: 'smoothing', label: '重心平滑', max: 1, step: 0.01, format: (v: number) => `${Math.round(v * 100)}%` },
      { key: 'twist', label: '扭胯幅度', max: 1.3, step: 0.01, format: (v: number) => `${Math.round(v * 100)}%` },
    ] as const;
    const field = byId(this.root, 'tuning');
    for (const { key, label, max, step, format } of knobs) {
      const wrapper = document.createElement('label');
      wrapper.innerHTML = `<span>${label}<output>${format(tuning[key])}</output></span>`;
      const input = document.createElement('input');
      input.type = 'range';
      input.min = '0';
      input.max = String(max);
      input.step = String(step);
      input.value = String(tuning[key]);
      input.setAttribute('aria-label', label);
      const change = () => {
        tuning[key] = input.valueAsNumber;
        wrapper.querySelector('output')!.textContent = format(tuning[key]);
        input.style.setProperty('--progress', `${tuning[key] / max * 100}%`);
      };
      change();
      input.addEventListener('input', change);
      wrapper.append(input);
      field.append(wrapper);
    }
  }

  private syncKnob(id: string, value: number, format: (value: number) => string): void {
    const input = byId<HTMLInputElement>(this.root, id);
    input.valueAsNumber = value;
    const output = input.parentElement!.querySelector('output')!;
    output.value = format(input.valueAsNumber);
    input.setAttribute('aria-valuetext', output.value);
    const min = Number(input.min);
    input.style.setProperty('--progress', `${(input.valueAsNumber - min) / (Number(input.max) - min) * 100}%`);
  }

  setModelTuning(owner: 1 | 2, values: ModelTuning, coop: boolean): void {
    byId(this.root, 'tuning-player').hidden = !coop;
    byId(this.root, 'tune-1').setAttribute('aria-pressed', String(owner === 1));
    byId(this.root, 'tune-2').setAttribute('aria-pressed', String(owner === 2));
    this.syncKnob('model-brightness', values.brightness, value => value + '%');
    this.syncKnob('arm-abduction', values.abduction, value => `${value}°`);
    this.syncKnob('wrist-tilt', values.wristTilt, value => `${value}°`);
  }

  private async showRecent(): Promise<void> {
    const dialog = byId<HTMLDialogElement>(this.root, 'recent-dialog');
    const list = byId(this.root, 'recent-list');
    list.textContent = t('正在读取…');
    dialog.showModal();
    const recent = await this.callbacks.recentImports();
    if (!dialog.open) return;
    if (!recent.length) {
      list.textContent = t('还没有保存的谱面。');
      return;
    }
    const rows = recent.map(song => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'recent-song';
      const title = document.createElement('strong');
      title.textContent = song.title;
      const detail = document.createElement('span');
      detail.textContent = [song.difficulty, song.time === undefined ? undefined : stamp(song.time), song.audio ?? t('未配音频')]
        .filter(Boolean).join(' · ');
      button.append(title, detail);
      button.addEventListener('click', () => {
        dialog.close();
        this.callbacks.openRecent(song.id);
      });
      return button;
    });
    list.replaceChildren(...rows);
  }

  private bindDrop(): void {
    const overlay = byId(this.root, 'drop-overlay');
    let depth = 0;
    const isFile = (event: DragEvent) => event.dataTransfer?.types.includes('Files');
    window.addEventListener('dragenter', event => {
      if (!isFile(event)) return;
      event.preventDefault();
      depth++;
      overlay.hidden = false;
    });
    window.addEventListener('dragover', event => {
      if (!isFile(event)) return;
      event.preventDefault();
      if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy';
    });
    window.addEventListener('dragleave', event => {
      if (!isFile(event)) return;
      depth = Math.max(0, depth - 1);
      overlay.hidden = depth === 0;
    });
    window.addEventListener('drop', event => {
      if (!isFile(event)) return;
      event.preventDefault();
      overlay.hidden = true;
      depth = 0;
      this.callbacks.files(Array.from(event.dataTransfer?.files ?? []));
    });
  }

  chooseFile(files: FileSystemFileHandle[], label: string): Promise<FileSystemFileHandle | undefined> {
    const dialog = byId<HTMLDialogElement>(this.root, 'folder-choice');
    dialog.querySelector('h2')!.textContent = label;
    const select = dialog.querySelector('select')!;
    select.replaceChildren(...files.map((file, i) => new Option(file.name, String(i))));
    select.selectedIndex = 0;
    dialog.returnValue = '';
    dialog.showModal();
    return new Promise(resolve => dialog.addEventListener('close', () =>
      resolve(dialog.returnValue === 'ok' ? files[select.selectedIndex] : undefined), { once: true }));
  }

  private batchBusy = false;
  batchStatus(message: string, busy = false): void {
    this.batchBusy = busy;
    byId(this.root, 'batch-status').textContent = message;
    for (const id of ['batch-export', 'batch-folder']) {
      byId<HTMLButtonElement>(this.root, id).disabled = busy || byId<HTMLButtonElement>(this.root, 'foot-export').disabled;
    }
  }

  chooseSscChart(title: string, choices: readonly SscDifficulty[], format = 'SSC'): Promise<number | undefined> {
    byId(this.root, 'ssc-heading').textContent = english ? `Choose ${t(format)} difficulty` : `选择 ${format} 难度`;
    byId(this.root, 'ssc-song').textContent = title;
    const options = byId(this.root, 'ssc-choices');
    options.replaceChildren();
    for (const [index, difficulty] of choices.entries()) {
      const option = document.createElement('label');
      option.className = 'ssc-choice';
      const radio = document.createElement('input');
      radio.type = 'radio';
      radio.name = 'ssc-choice';
      radio.value = String(index);
      radio.checked = index === 0;
      const level = document.createElement('strong');
      level.textContent = difficulty.level;
      const detail = document.createElement('span');
      const mode = difficulty.mode === 'single' ? 'Single · 5 键' : 'Double · 10 键';
      detail.textContent = [t(mode), difficulty.name].filter(Boolean).join(' · ');
      option.append(radio, level, detail);
      options.append(option);
    }
    // Focus the preselected difficulty so the arrow keys work immediately.
    return new Promise(resolve => {
      this.sscSelection = resolve;
      this.sscDialog.showModal();
      options.querySelector<HTMLInputElement>('input:checked')?.focus();
    });
  }

  cancelSscChoice(): void {
    this.finishSscChoice();
  }

  private finishSscChoice(index?: number): void {
    const selected = this.sscSelection;
    this.sscSelection = undefined;
    if (!selected) return;
    this.sscDialog.close();
    selected(index);
  }

  private updateDifficultyLabel(): void {
    this.sscDifficulty.setAttribute('aria-label', english ? t(this.format) + ' difficulty' : this.format + ' 难度');
  }

  setSscDifficulty(choices?: readonly SscDifficulty[], index = 0, format = 'SSC'): void {
    this.sscDifficultyControl.hidden = !choices;
    byId(this.root, 'batch-export').hidden = !choices;
    byId(this.root, 'batch-folder').hidden = !choices || !canPickFolder;
    if (!this.batchBusy) this.batchStatus('');
    this.format = format;
    this.updateDifficultyLabel();
    if (choices !== this.sscDifficulties) {
      this.sscDifficulties = choices;
      const options = choices?.map((difficulty, index) => {
        const label = [difficulty.level, difficulty.name].filter(Boolean).join(' · ');
        return new Option(label, String(index));
      });
      this.sscDifficulty.replaceChildren(...(options ?? []));
      this.sscDifficulty.disabled = (choices?.length ?? 0) < 2;
    }
    if (choices) this.sscDifficulty.value = String(index);
  }

  setMode(mode: Mode): void {
    this.mode.value = mode;
    this.layoutEditor.setMode(this.root.classList.contains('coop') ? 'double' : mode);
  }

  setRate(rate: Speed): void {
    for (const item of this.root.querySelectorAll<HTMLButtonElement>('button[data-rate]')) {
      item.setAttribute('aria-pressed', String(Number(item.dataset.rate) === rate));
    }
  }

  setFootwork(chart: Chart, preview: Preview, focus: number, demoRoutine = false): void {
    this.root.classList.toggle('coop', !!chart.coop);
    this.layoutEditor.setMode(chart.coop ? 'double' : chart.mode);
    byId<HTMLSelectElement>(this.root, 'coop').value = chart.coop ? 'duo' : 'solo';
    byId<HTMLSelectElement>(this.root, 'coop').disabled = !!chart.routine && !demoRoutine;
    byId(this.root, 'partner-controls').hidden = !chart.coop;
    this.root.classList.toggle('focus-player', !!focus);
    for (const id of ['focus-player', 'foot-player']) {
      const select = byId<HTMLSelectElement>(this.root, id);
      select.hidden = !chart.coop;
      select.value = String(focus);
    }
    byId(this.root, 'coop-info').hidden = !chart.coop;
    byId(this.root, 'stage-mode').hidden = !!chart.coop;
    for (const id of ['arm-abduction', 'wrist-tilt']) {
      byId<HTMLInputElement>(this.root, id).disabled = preview === 'piu' && !chart.routine;
    }
    this.footEditor.setChart(chart, preview);
  }

  setFootworkSource(source: 'existing' | 'loading' | 'model' | 'hybrid' | 'fallback', error?: string): void {
    const element = byId(this.root, 'chart-meta');
    element.dataset.footwork = source;
    const exportButton = byId<HTMLButtonElement>(this.root, 'foot-export');
    exportButton.disabled = source === 'loading';
    for (const id of ['batch-export', 'batch-folder']) {
      byId<HTMLButtonElement>(this.root, id).disabled = this.batchBusy || exportButton.disabled;
    }
    this.refreshSource = () => {
      exportButton.title = source === 'loading' ? t('正在推断脚法…') : '';
      element.title = {
        existing: '', loading: t('正在推断脚法…'), model: t('脚法来自 SM 分析的上下文模型，手动锁定优先。'),
        hybrid: t('混合脚法 · PIU-annotate 分析单键，SM 分析封键和长按。手动锁定优先。'),
        fallback: [error && feedback(error), t('当前采用基础脚法。')].filter(Boolean).join(' '),
      }[source];
    };
    this.refreshSource();
  }

  setChart(chart: Chart, demo: boolean, preview: Preview): void {
    this.setMode(chart.mode);
    this.preview.value = preview;
    byId<HTMLFieldSetElement>(this.root, 'e5-tuning').disabled = preview !== 'e5';
    byId(this.root, 'chart-title').textContent = chart.title;
    const names = preview === 'e5' ? ['左后', '左前', '中心', '右前', '右后'] : PAD_NAMES;
    this.refreshChartLabels = () => {
      byId(this.root, 'coop-info').textContent = chart.routine ? t('原谱协作 · 1P 红色，2P 蓝色，跨板换位')
        : chart.mode === 'single'
        ? t('双板同步 · 两人各跳同一张单板谱')
        : t('双板分工 · 1P 左板，2P 右板');
      const notes = chart.notes.length + ' ' + (english && chart.notes.length === 1 ? 'note' : t('音符'));
      const meta = byId(this.root, 'chart-meta');
      let last = '';
      this.updateTempo = time => {
        const tempo = bpmLabel(chart, time);
        if (last === tempo) return;
        last = tempo;
        byId(this.root, 'multi-tempo').textContent = tempo;
        meta.textContent = [demo ? 'DEMO' : chart.difficulty, tempo, notes].filter(Boolean).join(' · ');
      };
      this.updateTempo(this.callbacks.time());
      byId(this.root, 'stage-mode').textContent = preview === 'e5'
        ? t(chart.mode === 'single' ? 'E舞成名 / 单板' : 'E舞成名 / 双板')
        : (chart.mode === 'single' ? 'SINGLE / 5 KEYS' : 'DOUBLE / 10 KEYS');
      this.debugButtons.forEach((button, index) => {
        const deck = chart.mode === 'double' ? (index >= 5 ? 'P2 ' : 'P1 ') : '';
        button.setAttribute('aria-label', deck + t(names[index % 5]) + (english ? ' pad' : '踏板'));
      });
    };
    this.padButtons.replaceChildren();
    this.debugButtons.length = 0;
    const count = chart.mode === 'single' ? 5 : 10;
    for (let start = 0; start < count; start += 5) {
      const group = document.createElement('div');
      group.className = 'pad-grid';
      if (count === 10) {
        const label = document.createElement('span');
        label.className = 'deck-label';
        label.textContent = start ? 'P2' : 'P1';
        group.prepend(label);
      }
      for (let i = 0; i < 5; i++) {
        const button = document.createElement('button');
        const index = start + i;
        button.type = 'button';
        button.textContent = ARROWS[i];
        button.setAttribute('aria-pressed', 'false');
        button.addEventListener('click', () => this.callbacks.pad(index));
        this.debugButtons.push(button);
        group.append(button);
      }
      this.padButtons.append(group);
    }
    this.refreshChartLabels();
  }

  setPad(index: number, active: boolean): void {
    this.debugButtons[index]?.setAttribute('aria-pressed', String(active));
  }

  setPartner(selection: AvatarSelection, filename?: string): void {
    const rig = byId<HTMLSelectElement>(this.root, 'rig-2');
    rig.options[1].disabled = !filename;
    rig.value = selection;
    byId(this.root, 'open-vrm-2').title = filename ?? t('导入本地 VRM');
  }

  setVrm(selection: AvatarSelection, filename?: string): void {
    this.setLocalAvatar(filename);
    this.rig.value = selection;
  }

  setLocalAvatar(filename?: string): void {
    this.avatarName = filename;
    this.rig.options[1].disabled = !filename;
    this.loadVrm.title = filename ?? t('导入本地 VRM');
  }

  setAudio(filename?: string): void {
    this.audioName = filename;
    this.audioStatus.textContent = filename ?? t('内部时钟');
    this.audioStatus.title = filename ?? t('未加载音频');
    byId(this.root, 'clear-audio').hidden = !filename;
  }

  message(message: string, error = false): void {
    this.statusMessage = message;
    this.status.textContent = feedback(message);
    this.status.classList.toggle('error', error);
  }

  stageError(message: string): void {
    const element = byId(this.root, 'stage-error');
    element.hidden = false;
    this.stageMessage = message;
    element.textContent = feedback(message);
  }

  private updatePlayButton(): void {
    const label = t(this.wasPlaying ? '暂停' : '播放');
    this.playButton.querySelector('span')!.textContent = this.wasPlaying ? 'Ⅱ' : '▶';
    this.playButton.querySelector('b')!.textContent = label;
    this.playButton.setAttribute('aria-label', label);
  }

  render(time: number, start: number, end: number, count: number, playing: boolean, loop: LoopSelection): void {
    if (playing !== this.wasPlaying) {
      this.wasPlaying = playing;
      this.updatePlayButton();
    }
    this.clock.textContent = stamp(time);
    this.duration.textContent = stamp(end);
    this.combo.textContent = String(count);
    this.slider.min = String(start);
    this.slider.max = String(end);
    if (!this.scrubbing) this.slider.value = String(time);
    this.slider.setAttribute('aria-valuetext', stamp(time));
    this.slider.style.setProperty('--progress', `${(time - start) / (end - start) * 100}%`);
    this.updateTempo?.(time);
    this.loopControls.render(loop, start, end);
  }
}
