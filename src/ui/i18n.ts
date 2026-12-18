const key = 'piu-viewer:language';
function initialLanguage(): boolean {
  if (typeof location === 'undefined') return false;
  try {
    const saved = localStorage.getItem(key);
    if (saved === 'en' || saved === 'zh') return saved === 'en';
  } catch { /* Browser storage is optional. */ }
  const lang = new URLSearchParams(location.search).get('lang');
  if (lang === 'en' || lang === 'zh') return lang === 'en';
  const preferred = navigator.languages?.[0] || navigator.language || 'zh';
  return !/^zh(?:-|$)/i.test(preferred);
}
export let english = initialLanguage();

const labels: Record<string, string> = {
  '确定': 'OK', '导入文件夹': 'Open folder', '当前难度 JSON': 'Current JSON', '另选目录': 'Save to…',
  '导出全部 LR + JSON': 'Export all LR + JSON', '选择谱面': 'Choose a simfile', '选择配套音频': 'Choose audio',
  '准备导出…': 'Preparing…', '正在导出': 'Exporting', '已导出': 'Exported', '已取消': 'Cancelled',
  '该目录中没有 SM 或 SSC。': 'No SM or SSC files in this folder.', 'LR 校验失败': 'LR verification failed',
  '脚法已变化，请重新导出。': 'Footwork changed. Export again.', '脚法分析超时': 'Footwork analysis timed out',
  '布局': 'Layout', '街机谱道布局': 'Screen layout', '恢复默认': 'Reset', '自定义': 'Custom',
  '拖动色块移动谱道，拖动右下角缩放。': 'Drag to move. Resize from the bottom right.',
  '缩小宽度或高度后，可沿对应方向移动。': 'Reduce width or height to make room to move.',
  '宽度': 'Width', '高度': 'Height', '水平位置': 'Horizontal position', '垂直位置': 'Vertical position',
  '导入与视图': 'Import and view', '导入谱面＋音频': 'Chart + audio', '最近导入': 'Recent',
  '可同时选择谱面和一份配套音频': 'Select charts and one matching audio file together',
  '导入音频': 'Import audio', '导入 VRM': 'Import VRM', '导入本地 VRM': 'Import a local VRM',
  '模式': 'Mode', '踏板模式': 'Play mode', 'Single · 5 键': 'Single · 5', 'Double · 10 键': 'Double · 10',
  '踏板': 'Pad', '踏板预览方式': 'Pad layout', 'PIU · 有栏杆': 'PIU · Bar', 'E舞成名 · 无栏杆': 'E5 · No bar',
  '编辑玩家': 'Edit player', '全部玩家': 'All players',
  '难度': 'Difficulty', '角色': 'Avatar', '角色模型': 'Avatar model', '程序化人偶': 'Mannequin', '本地 VRM': 'Local VRM',
  '宵崎奏 · kyrevoir': 'Kanade Yoisaki · kyrevoir',
  '晓山瑞希 · Sakura yaoyao': 'Mizuki Akiyama · Sakura yaoyao',
  '晓山瑞希 · なな / seisei': 'Mizuki Akiyama · なな / seisei',
  'Exe · 异环/矩阵映画': 'Exe · NTE / 矩阵映画',
  '谱面': 'Chart', '编辑脚法': 'Footwork', '由下至上滚动的谱面': 'Upward scrolling chart',
  '快捷编辑': 'Quick edit', '左键 · 左脚': 'Left click · L', '右键 · 右脚': 'Right click · R',
  '渲染质量': 'Rendering', '节能 · 30 FPS': 'Eco · 30 FPS', '均衡 · 60 FPS': 'Balanced · 60 FPS', '高画质': 'High quality',
  '场景风格': 'Scene', '深色舞台': 'Dark stage', '明亮演播室': 'Bright studio', '街机厅': 'Arcade',
  '游玩人数': 'Players', '单人': 'Solo', 'Co-op · 双人': 'Co-op · 2P',
  '原谱协作 · 1P 红色，2P 蓝色，跨板换位': 'Routine · 1P red, 2P blue, shared decks',
  '双板同步 · 两人各跳同一张单板谱': 'Unison · Both players follow the Single chart.',
  '双板分工 · 1P 左板，2P 右板': 'Shared · P1 left deck, P2 right deck.',
  '场景与显示': 'Scene & display', '谱面明暗': 'Chart theme', '深色': 'Dark', '浅色': 'Light', '谱道位置': 'Lanes',
  '谱面流速模式': 'Scroll mode', '恒定流速': 'Constant speed', '跟随原谱 BPM': 'Follow chart BPM',
  '变速信息无效，已使用固定 BPM。': 'Invalid timing data. Using a fixed BPM.',
  '左侧谱面流速': 'Chart speed', '谱面流速': 'Chart scroll speed', '街机屏流速': 'Screen speed',
  '左脚 L': 'Left L', '右脚 R': 'Right R', '3D 角色舞台': '3D stage', '可旋转缩放的 3D 踏板舞台': '3D dance stage with orbit and zoom',
  '箭头配色': 'Note colors', '键位色': 'By pad', '左右脚色': 'By foot', '街机屏': 'Screen',
  '街机屏预览': 'Screen style', '街机屏预览样式': 'Arcade screen preview style', '经典街机': 'Classic', 'Dancer Studio': 'Dancer Studio',
  '玩家资料': 'Players', 'Dancer Studio 玩家资料': 'Dancer Studio profiles',
  '1P 玩家': '1P Player', '2P 玩家': '2P Player', '1P 玩家名': '1P name', '2P 玩家名': '2P name',
  '输入玩家名': 'Player name', '选择头像': 'Avatar', '清除头像': 'Clear',
  '裁剪头像': 'Crop avatar', '拖动图片调整位置，滚轮或滑块缩放。': 'Drag to reposition. Scroll or use the slider to zoom.',
  '缩放': 'Zoom', '重置位置': 'Reset', '确认裁剪': 'Apply crop',
  '街机谱道位置': 'Screen lane position', '谱道靠左': 'Left', '谱道靠右': 'Right', '谱道居中': 'Center',
  '重置镜头': 'Reset view', '拖动旋转 · 滚轮缩放': 'Drag to orbit · Scroll to zoom',
  '⛶ 多机位': '⛶ Multiview', '退出多机位': 'Exit multiview',
  '后侧': 'Rear', '正面': 'Front', '脚部俯视': 'Footwork',
  '街机谱面': 'Arcade chart', '脚法谱面': 'Foot assignments',
  '动作调校': 'Motion', '以踏板中心为基准': 'Measured from the center of the platform', '街机屏距离': 'Screen distance',
  '角色调校': 'Avatar settings', '模型亮度': 'Brightness',
  'E舞': 'E5', '手臂外展': 'Arm spread', '手腕外倾': 'Wrist tilt', '中键大小': 'Center size',
  '踏板测试': 'Test pads', '素材': 'Media', '载入内置 Demo': 'Load demo', '内部时钟': 'Internal clock',
  '未加载音频': 'No audio loaded', '移除音频': 'Remove audio', '移除': 'Remove',
  '播放控制': 'Playback controls', '播放': 'Play', '暂停': 'Pause', '播放／暂停（空格）': 'Play / pause (Space)',
  '播放进度': 'Playback position', '循环起点 A': 'Loop start A', '循环终点 B': 'Loop end B',
  '键位提示音': 'Hit sound', '踩键时播放短提示音': 'Play a click on each step',
  '循环与提示音': 'Loop and hit sound', 'A/B 循环': 'A/B loop', '设定': 'Set', '播放速度': 'Playback speed', '连击': 'Combo',
  '将 A 设为当前进度': 'Set A to current position', '将 B 设为当前进度': 'Set B to current position',
  '内置 Demo 已就绪': 'Demo ready', '可拖入 SSC / SM / JSON、音频、VRM': 'Drop SSC / SM / JSON, audio or VRM files',
  '松开以加载文件': 'Drop files to load', '关闭': 'Close', '可用谱面': 'Available charts', '取消': 'Cancel',
  '载入并播放': 'Load and play', '完成': 'Done', '上一页': 'Previous page', '下一页': 'Next page',
  '定位播放头': 'Go to playhead', '导出当前难度与脚法': 'Current difficulty and footwork', '导出 JSON': 'Export JSON',
  '抬脚高度': 'Foot lift', '重心平滑': 'Smoothing', '扭胯幅度': 'Hip rotation', '正在读取…': 'Loading…',
  '还没有保存的谱面。': 'No saved charts yet.', '未配音频': 'No audio', 'E舞原谱': 'E5',
  '正在推断脚法…': 'Estimating footwork…',
  '混合脚法 · PIU-annotate 分析单键，SM 分析封键和长按。手动锁定优先。': 'Hybrid · PIU-annotate for free taps, SM for chords and holds. Manual overrides take priority.',
  '脚法来自 SM 分析的上下文模型，手动锁定优先。': 'SM model predictions with manual overrides.',
  '当前采用基础脚法。': 'Using basic footwork estimation.', '音符': 'notes',
  'E舞成名 / 单板': 'E5 / SINGLE', 'E舞成名 / 双板': 'E5 / DOUBLE',
  '左后': 'Back left', '左前': 'Front left', '中心': 'Center', '右前': 'Front right', '右后': 'Back right',
  '左下': 'Down left', '左上': 'Up left', '右上': 'Up right', '右下': 'Down right',
  '左脚封键': 'L bracket', '右脚封键': 'R bracket', '双脚同踩': 'Both feet', '定位到': 'Seek to',
  '长按': 'Hold', '结束于': 'Ends at', '自动': 'Auto', '左脚': 'Left foot', '右脚': 'Right foot',
  '恢复自动脚法': 'Restore automatic assignment', '封键': 'Bracket', '同拍': 'Same beat',
  '这两个踏板无法用一只脚封键': 'One foot cannot cover this pair',
  '同拍其他键或持续长按与此脚法冲突': 'Conflicts with another note or an active hold',
};

export function t(text: string): string {
  return english && Object.hasOwn(labels, text) ? labels[text] : text;
}

// Capture only the original UI template. Never translate chart titles or filenames.
export function bindLanguage(root: HTMLElement, update: () => void): void {
  const toggle = root.querySelector<HTMLButtonElement>('#language')!;
  const bindings: Array<() => void> = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const text = node as Text;
    const original = text.data;
    const label = original.trim();
    if (Object.hasOwn(labels, label)) bindings.push(() => { text.data = original.replace(label, t(label)); });
  }
  for (const el of root.querySelectorAll('[aria-label], [title]')) {
    for (const attr of ['aria-label', 'title']) {
      const value = el.getAttribute(attr);
      if (value && Object.hasOwn(labels, value)) bindings.push(() => el.setAttribute(attr, t(value)));
    }
  }
  const apply = () => {
    document.documentElement.lang = english ? 'en' : 'zh-CN';
    toggle.textContent = english ? '中文' : 'English';
    toggle.lang = english ? 'zh-CN' : 'en';
    for (const render of bindings) render();
  };
  apply();
  toggle.addEventListener('click', () => {
    english = !english;
    try { localStorage.setItem(key, english ? 'en' : 'zh'); } catch { /* Session only. */ }
    const url = new URL(location.href);
    if (url.searchParams.has('lang')) {
      url.searchParams.delete('lang');
      history.replaceState(history.state, '', url);
    }
    apply();
    update();
  });
}

const messages: Record<string, string> = {
  '浏览器中找不到这张谱面，请重新导入。': 'Chart unavailable. Import it again.',
  '无法启动脚法分析。': 'Could not start footwork analysis.', '脚法分析未完成。': 'Footwork analysis did not finish.',
  '脚法已修改，但浏览器未能自动保存。': 'Footwork changed, but autosave failed.',
  '已恢复之前的脚法编辑': 'Footwork edits restored', '正在恢复上次导入的 VRM…': 'Restoring VRM…',
  '找不到浏览器中保存的 VRM，请重新导入。': 'Saved VRM unavailable. Import it again.',
  '同时导入多个谱面文件时，请选择 #MUSIC 相同的同一首歌曲。': 'Choose charts for one song with matching #MUSIC tags.',
  '每次可导入一份音频，请重新选择谱面和对应的音频。': 'Choose charts and one audio file at a time.',
  '正在恢复上次的谱面和音频…': 'Restoring chart and audio…', '正在加载本地文件…': 'Loading local files…',
  'JSON 谱面请单独导入；同曲的 SM／SSC 文件可以一起导入。': 'Import one JSON chart at a time. You can combine SM and SSC files for the same song.',
  '调校已生效，但浏览器未能保存设置。': 'Settings applied but could not be saved.',
  '浏览器无法解码音频。': 'Could not decode audio.', '浏览器未能保存该 VRM，刷新后需重新导入。': 'VRM storage failed. Import again after reloading.',
  '浏览器未能保存这次播放会话。': 'Could not save this session.', '已恢复上次的播放进度': 'Playback position restored',
  '已恢复上次导入的文件': 'Files restored', '点击播放开始。': 'Press Play to start.', '没有可加载的文件。': 'No files to load.',
  '当前构建未包含上下文模型。': 'No context model in this build.', '脚法模型文件格式无效。': 'Invalid footwork model.',
  '脚法模型文件不完整。': 'Incomplete footwork model.', '模型存在长度无效的手臂或腿骨。': 'Invalid arm or leg length.',
  '无法从 VRM 骨骼测量腿长。': 'Could not measure VRM leg length.',
  'VRM 必须将引用的纹理和缓冲区嵌入文件。': 'Embed textures and buffers in the VRM file.',
  '文件没有可用的 VRM 0.x / 1.0 人形扩展。': 'No compatible VRM 0.x or 1.0 humanoid extension.',
  '内置模型资源无法加载，请检查站点的模型资源后刷新页面。': 'Check the built-in avatar files and reload the page.',
  '找不到 notes 数组或 piu-annotate 的箭头／长按数组。': 'Missing notes or piu-annotate arrow and hold arrays.',
  '缺少有效 BPM，界面以 140 BPM 标示，音符秒数保持原值。': 'Invalid BPM. Showing 140 BPM with original note times.',
  '谱面没有可用音符，请检查时间、踏板索引和长按结束时间。': 'No playable notes. Check times, pad indices and hold ends.',
  'SSC 文件里没有可用的 Single（5 键）或 Double（10 键）谱面。': 'No Single or Double charts in this SSC file.',
  '这个 E 舞文件只有情侣谱。当前预览支持单人单板和双板。': 'This E5 file only contains couples charts. Choose Single or Double.',
  'SM 文件里没有可用的 Pump 5 键、10 键或 E 舞脚谱。': 'No supported Pump or E5 charts in this SM file.',
  'SSC 跳拍或假音符区域超出范围。': 'SSC warp or fake region out of range.',
};

// Parser and worker diagnostics arrive in the same format in both languages.
export function feedback(value: string): string {
  if (!english) return value;
  return value.split(' · ').map(part => {
    const text = part.trim();
    if (Object.hasOwn(messages, text)) return messages[text];
    const split = text.indexOf('：');
    if (split >= 0) return text.split('：').map(feedback).join(' — ');
    return t(text)
      .replace(/^已加载 /, 'Loaded ').replace(/^已恢复 /, 'Restored ').replace(/^已切换到 /, 'Switched to ')
      .replace(/^(Loaded |正在加载 )宵崎奏$/, '$1Kanade Yoisaki')
      .replace(/^正在加载 /, 'Loading ').replace(/^不支持 /, 'Unsupported file ').replace(/^无法播放$/, 'Playback failed')
      .replace(/^3D 启动失败，请检查浏览器的 WebGL 2 支持。/, '3D startup failed. Check WebGL 2 support.')
      .replace(/^VRM 缺少必需的人形骨骼 (.+)。$/, 'Missing VRM bone $1.')
      .replace(/^已取消导入 (.+)。$/, '$1 import canceled.').replace(/^E舞原谱/, 'E5')
      .replace(/^跳过 (\d+) 个无效或重复音符。$/, 'Skipped $1 invalid or duplicate notes.')
      .replace(/^(\d+) 个音符使用脚法推断(?:，其中 (\d+) 个为手或其他肢体标注)?。$/, (_, count, hands) =>
        'Estimated footwork for ' + count + ' notes' + (hands ? ' including ' + hands + ' non-foot annotations.' : '.'))
      .replace(/^(.+) 的 #(.+) 缺少分号结束标记。$/, 'Missing semicolon after $1 #$2.')
      .replace(/^(.+) 的 #(.+) 难度字段不完整。$/, 'Incomplete $1 #$2 difficulty fields.')
      .replace(/^(.+) 的 #(.+) 项无效$/, 'Invalid $1 #$2 entry')
      .replace(/^第 (\d+) 小节第 (\d+) 行应有 (\d+) 个(?:原谱|踏板)列。$/, 'Measure $1, row $2 requires $3 columns.')
      .replace(/ 需要正数 BPM。旧式负 BPM 需要先改写为 #WARPS。$/, ' requires positive BPM. Convert negative BPM to #WARPS.')
      .replace(/ 中的负停顿或延迟需要先改写为 #WARPS。$/, ' requires converting negative stops and delays to #WARPS.')
      .replace(/ 的 #OFFSET 无效。$/, ' has an invalid #OFFSET.').replace(/ 计算出的音符时间超出范围。$/, ' note time out of range.')
      .replace(/^踏板 (\d+) 在 (.+) 秒有重叠的长按起点。$/, 'Overlapping holds on pad $1 at $2 s.')
      .replace(/^所选 (.+) 难度存在缺少结束点的长按。$/, 'Missing hold end in $1.')
      .replace(/^所选 (.+) 难度没有可播放的脚键音符。$/, 'No playable steps in $1.')
      .replace(/^跳过 (\d+) 个缺少起点的长按结束标记。$/, 'Skipped $1 unmatched hold ends.')
      .replace(/^此脚法预览滤除了 (\d+) 个手感应或其他非脚键音符。$/, 'Filtered out $1 non-foot notes.');
  }).join(' · ');
}
