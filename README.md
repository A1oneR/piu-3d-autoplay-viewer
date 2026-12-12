# PIU 3D Autoplay Viewer

在浏览器中观看 Pump It Up 或 E舞成名踏板上的 5 键和 10 键谱面。支持导入 SM／SSC 和音频、切换难度、用 A/B 循环对照脚法，以及手动修改左右脚和封键后导出。打开网页即可播放原创的 **Neon Footwork** Demo，速度 140 BPM，包含交替跑动、双踩、Crossover、单脚和双脚长按。

[打开在线 Demo](https://a1oner.github.io/piu-3d-autoplay-viewer/)，点击「播放」即可观看。

## 启动

需要 Node.js 20.19+、22.12+ 或更高受支持版本，以及支持 WebGL 2 和 Web Audio 的现代浏览器。转换 SSC 时另需 Python 3.8+。

在项目根目录运行：

```sh
npm ci
npm run dev
```

打开终端显示的本地地址，默认是 `http://localhost:5173/`。生产版生成在 `dist/`，可用任意静态 HTTP 服务器托管。

```powershell
npx tsc --noEmit
npm run build
npm run preview
```

## 使用

1. 点击「播放」观看 Demo，或用空格播放／暂停。拖动进度条定位，选择 0.25×、0.5×、1.0×观察脚法。点击「A/B 循环」开启循环，未设端点时默认选取两秒。拖动进度条上的 A、B 标记可调整范围，也可将播放头定位后点击 A 或 B 按钮取当前时间。再次点击「A/B 循环」可关闭循环并保留标记。同一 SSC 内切换难度会保留循环，新谱面会清空标记。连击按到达的音符头数量计算，双踩计两个音符。
2. 把 `.ssc` 或 `.sm` 拖进窗口，或点「导入谱面＋音频」选择文件。支持标准 StepMania 的 Pump 单板／双板，以及 E 舞原谱 `single`、`hard`、`double` 段。E 舞格式会提取脚键列。首次使用时，导入 E 舞原谱会自动开启无栏杆预览。手动选过踏板后，导入会沿用该设置。同一首歌拆成多个文件时，可以把 `#MUSIC` 相同的 SM／SSC 一起选中。含多个难度时先选一张，之后可在顶部随时切换，保留音频、秒数、倍速和 A/B 循环。标准 JSON 和 `piu-annotate` JSON 也可以导入。
3. 可在「导入谱面＋音频」的同一个窗口里按住 `Ctrl` 选中谱面和一份对应的 MP3、OGG 或 WAV，也可一起拖进网页。「导入音频」可单独加载或更换音轨。若浏览器限制自动播放，点击「播放」即可。谱面时间以音频零点为基准，负时间的音符进入开场预滚。
4. 默认角色为程序化人偶。点击「导入 VRM」或拖入自己的 VRM 0.x / 1.0 文件可以切换角色。模型须包含标准人形骨骼及内嵌纹理／缓冲区。适配器根据腿长统一缩放，并测量足部蒙皮校准脚底。模型包含 SpringBone 时，运行库会在每帧更新它。已配置的本机内置角色也会出现在顶部「角色」菜单。
5. 在舞台上拖动旋转、滚轮缩放。「动作调校」可折叠，提供抬脚高度、重心平滑、扭胯幅度及踏板测试。E舞模式可边播边调手臂外展、手腕外倾和中键大小。两套严茫熙模型分别记住自己的手臂设置，中键大小在 E舞单板与双板之间共用。切换 Single／Double 会选取该模式最后导入的谱面，没有导入记录时打开对应 Demo。「载入内置 Demo」会切回本模式的 Neon Footwork 谱面和配套音乐。
6. 在顶部「踏板」选择「E舞成名 · 无栏杆」，可用四角加中央的无栏杆踏板查看当前单板或双板谱面。自动脚法会在同一板的前排、后排、左列和右列考虑单脚封键。切换预览会保留音频、秒数和 A/B 循环。E舞角色的手臂会随步伐、重心和转身摆动。PIU 双板的 1P／2P 各有一组栏杆。PIU 和 E舞共用同一套单板、双板 Demo 和 140 BPM 配乐。踏板尺寸采用动画比例。
7. 未标脚法的音符会自动分配左右脚。已安装本机权重时，使用 SM 难度分析的单板／双板上下文模型。两个箭头之间的同脚色连线表示封键，也会显示长按中补踩的封键。点击左侧「编辑脚法」可逐行指定左右脚。「封键」标记列出同拍的两个键，点击「左脚封键」「右脚封键」或「双脚同踩」可同时锁定这两个音符。持续长按或同拍其他键占脚时，冲突选项会禁用。人偶与两块谱面同时更新，导出的 JSON 会保存脚法，重新导入即可继续编辑。单个音符点「自动」可恢复推断。每页最多显示约 24 个音符，同一拍的键保留在同一页，点击时间可定位到音符。
8. 切换 PIU／E舞会沿用当前难度的手动脚法。E舞支持 PIU 封键和四组额外外键封键。两种踏板都可以踩在离上一落点更近的板面上，E舞的四块外键沿切角拼接中央菱形。
9. 舞台左上角可独立切换「键位色／左右脚色」和「街机屏」。街机屏与左侧谱面使用同一配色。键位色中两个后键为蓝色、中心为黄色，箭头附 L／R 标记。街机屏的单板谱道约占屏宽三分之一，可选靠左或靠右。双板的 10 键谱道占屏宽四分之三，两侧等宽留白。右侧「动作调校」的「街机屏距离」可在 0.90–2.20 米之间移动屏幕，以踏板中心为基准。桌面端左侧谱面延伸到播放器底部，播放条放在舞台下方，谱道变高时可看到更多后续音符。「左侧谱面流速」和「街机屏流速」可分别在 0.25×–8.0× 之间调整，作用于各自的箭头，播放速度由底部播放器控制。街机屏 1.0× 时约可见 4.8 秒的后续谱面。
10. 同一浏览器和网址下，刷新后会恢复上次导入的谱面和音频、所选难度、播放位置、播放倍速和 A/B 循环，并暂停在保存的位置。也会恢复角色、踏板、谱道位置、街机屏距离、两路流速及 E舞调校设置。手动左右脚和封键编辑按谱面内容及难度自动保存，重导同一张谱会恢复，文件改名也能识别。清除站点数据会移除这些设置、编辑和本地文件缓存。可继续用「导出 JSON」备份或跨浏览器带走脚法。
11. 顶部「最近导入」可切回保存过的谱面，每首歌分别保留音频、难度、进度、倍速和 A/B 循环。标题、作者和 `#MUSIC` 相同的 SM／SSC 分开导入时会合并到同一条记录。切回后会暂停在该歌曲保存的位置。

文件在浏览器内读取。没有音频时使用单调高精度时钟，加载音频后以 AudioContext 时间驱动音频、Canvas、连击和 3D 动作。

## 本机可选资源

- 已有严茫熙资源的用户可将 `yan_mangxi_regular.vrm`、`yan_mangxi_street.vrm` 放入 `assets/avatars/`，重启开发服务或重新构建后即可在角色菜单中选择。请遵循文件内的署名与再分发设置。[VRM Public License 1.0](https://vrm.dev/en/licenses/1.0/)
- 如果本机已有上下文落脚 v4 的 LightGBM 权重，可运行 `python3 scripts/pack_limb_models.py <limb-models 目录>`，将单板和双板权重写入 `src/engine/models/`。从 GitHub 检出的项目默认使用根据踏板距离、交替偏好等规则计算的基础脚法。
- VRM、可选权重和 `.verification/` 内的测试素材由 Git 忽略。对外部署时，请从干净检出的源码构建，构建过程会把本机可选资源打包进产物。

推送或提交拉取请求后，GitHub Actions 会按锁文件安装依赖，运行 TypeScript 检查、生产构建和 Python 语法检查。主仓库的 `main` 通过检查后会自动部署到 GitHub Pages。

## 许可证

项目源码和文档采用 [MIT 许可证](LICENSE)。本机 VRM、脚法模型权重及测试素材各自遵循原有授权条款。

## 谱面 JSON

```json
{
  "title": "Example",
  "bpm": 140,
  "mode": "single",
  "notes": [
    { "time": 0.75, "pad": 1, "foot": "L", "type": "tap" },
    { "time": 1.25, "pad": 3, "foot": "R", "type": "hold", "endTime": 2.75 }
  ]
}
```

每块踏板按左下、左上、中心、右上、右下编号。Single 对应 0–4，Double 左侧为 0–4，右侧为 5–9。时间与长按结束时间均为秒。BPM 用于显示参考节拍，实际命中以音符秒数为准。

ChartJsStruct 适配器接受 `[arrows, holds, metadata?]`，箭头为 `[pad, time, limb]`，长按为 `[pad, start, end, limb]`。无 L/R 标注时用 SM 分析模型推断脚法，模型加载失败时沿用距离和交替偏好的估算。单脚同时踩相邻踏板时，脚部用踏板间的位置近似；双脚骨架遇到超过人体可达范围的输入时仍会显示所有原始音符与踏板命中。[piu-annotate 导出实现](https://github.com/maxwshen/piu-annotate/blob/main/piu_annotate/formats/jsplot.py)

## 离线转换 SSC

脚本只依赖 Python 标准库。Windows 也可以把命令里的 `python3` 换成已安装的 Python 3 可执行文件或 `py -3`。

```powershell
python3 scripts/ssc_to_viewer_json.py song.ssc --list
python3 scripts/ssc_to_viewer_json.py song.ssc --chart 0 -o song.viewer.json
python3 scripts/ssc_to_viewer_json.py song.ssc --chart 0 --annotations song.chartjs.json -o song.viewer.json
python3 -m py_compile scripts/ssc_to_viewer_json.py
```

`--chart` 是 `--list` 列出的零基编号。转换支持 `pump-single`、`pump-double`、变速 BPM、OFFSET、STOPS、DELAYS、WARPS、FAKES 和普通长按／滚动长按。旧式负 BPM 或负停顿需先转换成显式 WARPS。使用可选脚法标注时，脚本以踏板索引和音频时间匹配，在未匹配或遇到非 L/R 标注时回退至距离和交替启发式。匹配容差默认 0.015 秒，可由 `--annotation-tolerance` 调整。

## 目录

| 目录 | 职责 |
| --- | --- |
| `src/scene/` | 踏板与栏杆世界坐标、舞台、灯光、阴影、OrbitControls |
| `src/engine/` | 谱面类型、JSON 适配器、Demo、音频与播放时钟 |
| `src/character/` | 人偶骨架、解析 IK、脚部轨迹、重心及栏杆联动、VRM 适配 |
| `src/ui/` | 文件导入、播放控制、Canvas 谱面、实时调校面板 |
| `scripts/` | SSC 到查看器 JSON 的离线转换 |
