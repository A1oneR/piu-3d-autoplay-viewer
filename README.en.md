# PIU 3D Autoplay Viewer

[简体中文](README.md) · **English**

[Open the English demo](https://a1oner.github.io/piu-3d-autoplay-viewer/?lang=en) and press **Play**. The built-in **Neon Footwork** track runs at 140 BPM. Try the Single and Double charts to see alternating runs, jumps, crossovers and holds.

Watch a dancer perform a five-panel or ten-panel chart, compare footwork across difficulties, then edit and export the steps. Choose between Pump It Up (PIU) with bars and E5 (E舞成名) without bars. Use **English** or **中文** next to the logo to switch languages during playback. Your manual choice takes priority on future visits. Until you choose, the viewer uses the link’s `?lang=en` or `?lang=zh` setting if present. Otherwise, it uses Chinese for Chinese browser locales and English for all others.

## Run locally

Use Node.js 20.19+, 22.12+ or a newer supported release, and a browser with WebGL 2 and Web Audio. For offline SSC conversion, install Python 3.8+.

From the project root, run

```sh
npm ci
npm run dev
```

On Windows with Chrome installed, double-click `Start-GPU.cmd` or run `npm run dev:gpu` to request the high-performance GPU. Keep the server window open and check the GPU name in the scene settings. This launcher uses a separate Chrome profile. Import your exported footwork JSON, audio and custom VRMs again on first use.

Balanced mode adapts resolution at up to 60 FPS. Eco mode caps playback at 30 FPS and disables dynamic shadows. High quality keeps the original resolution policy. Rendering stops when the paused scene settles.

Open the URL printed in the terminal, usually `http://localhost:5173/`. To check types, build and preview the production site, run

```sh
npx tsc --noEmit
npm run build
npm run preview
```

You can serve `dist/` with any static HTTP server. Read [Optional local assets](#optional-local-assets) before publishing a build.

## Play and compare charts

1. **Load a song.** Drop an SM or SSC chart and one MP3, OGG or WAV file onto the page. You can also select them together with **Chart + audio**. Use **Import audio** to replace just the soundtrack. If the browser blocks autoplay, press **Play**.
2. **Choose a difficulty.** If a song spans several SM or SSC files with the same `#MUSIC` tag, select them together. Pick a chart when prompted. The **Difficulty** menu lets you switch charts while keeping the audio, position, playback speed and A/B loop.
3. **Slow down a passage.** Press Space to play or pause, drag the timeline to seek, and choose 0.25×, 0.5× or 1.0×. The combo counts note heads, so a two-panel jump adds two.
4. **Repeat a section.** Press **A** and **B** at the desired times or drag their markers. **A/B loop** starts a two-second loop if neither endpoint is set. Turn it off to keep the markers for later. Loading a new chart clears them.
5. **Change the layout.** Switch between **PIU · Bar** and **E5 · No bar** to view the same passage with the same manual assignments. Single and Double each recall the last chart imported for that mode, falling back to the corresponding demo. **Load demo** restores the built-in chart and music for the current mode.

The viewer reads files in the browser. It supports StepMania `pump-single` and `pump-double`, native E5 `single`, `hard` and `double` sections, [viewer JSON](#chart-json) and `piu-annotate` JSON. For native E5 charts it extracts the foot panels and selects the barless layout unless you have already chosen a layout manually.

Chart time is relative to the start of the audio. Negative note times play during pre-roll. Web Audio keeps the music, note displays, combo and 3D motion in sync. Without audio, the viewer uses a high-resolution monotonic clock.

## Export footwork for all difficulties

Use **Open folder** to select a song folder and choose an SM or SSC file. The viewer matches audio in that folder. In the footwork editor, select **Export all LR + JSON** and allow writes. This creates a `.LR.sm` or `.LR.ssc` copy and a numbered `.footwork.json` for every supported difficulty in the active source file. Unopened difficulties are analyzed automatically. Manual assignments and brackets take priority.

The viewer reads the `// PIU-LR-V1` comments in the copy. Keep the JSON files because other editors may discard these comments. The original chart and audio stay untouched. Repeat exports use new names. For file uploads or drag and drop, choose the destination on first export. **Save to…** changes it later. Browsers without directory access download a ZIP. **Current JSON** downloads just the displayed chart.

## Read and edit footwork

A **bracket** is a pair of panels pressed with one foot. A line in that foot’s color connects the two arrows, including when the dancer adds a second panel during a hold. E5 supports PIU brackets plus four outer pairs on each platform — front, back, left and right.

- Open **Footwork** beside the chart. Click a timestamp to seek or **Go to playhead** to find the current step. Each page shows about 24 notes and keeps simultaneous notes together.
- Choose **L** or **R** to lock a note to one foot. **Auto** restores the estimated assignment.
- For a pair, choose **L bracket**, **R bracket** or **Both feet**. The editor disables choices that conflict with an active hold, another note or the panel layout.
- The dancer and both note displays update together. **Export JSON** saves the current difficulty and footwork for later editing or use in another browser.

The viewer estimates unmarked steps from travel distance and alternating feet. If local model weights are available, it uses the appropriate Single or Double context model. Manual assignments take priority. The dancer can land near a panel edge to shorten a step. For a bracket, the viewer approximates contact between the panels. All notes and panel hits remain visible even if a step exceeds the avatar’s reach.

## Camera, motion and note displays

- Drag the stage to orbit and scroll to zoom. PIU Double has separate bars for P1 and P2. E5 has a diamond-shaped center and four surrounding panels. The dancer’s arms swing with each turn and weight shift. Platform dimensions are scaled for animation.
- Open **Motion** to adjust foot lift, smoothing and hip rotation, or test individual panels. E5 also offers arm spread, wrist tilt and center size. The browser stores arm settings per built-in avatar and shares the center size across Single and Double.
- **By pad** colors the rear arrows blue and the center yellow, with L/R labels. **By foot** uses a different color for each foot. Both displays share the palette. **Screen** toggles the arcade display independently.
- By default, Single uses the left third of the screen and Double uses the middle three quarters. Both modes offer left, center and right alignment. Open **Layout** to drag the lanes in the preview, resize from the bottom right or fine-tune the rectangle with sliders. Reduce the height first to move vertically. Single and Double save layouts separately. **Reset** affects only the current mode. Adjust **Screen distance** from 0.90 to 2.20 m from the center of the platform.
- **Chart speed** and **Screen speed** independently control scrolling from 0.25× to 8.0×. At 1.0× the arcade screen shows about 4.8 seconds ahead. Use the bottom player to change the speed of the music and animation.

- Choose **Constant speed** (default) or **Follow chart BPM** below the chart. Both displays share this setting and keep their own multipliers. Beat-based scrolling follows BPM changes, stops, delays and warps. At 140 BPM it matches constant speed. At 70 BPM it runs half as fast, and at 280 BPM twice as fast. The browser remembers your choice. Audio, footwork and A/B loops keep their original timing.
- Web and Python exports include a `timing` array with `time` in seconds, `beat` and `bpm` for each segment. If an older JSON only has a single BPM, import the original SM or SSC to recover tempo changes.

## Avatars and saved sessions

The default dancer is a procedural mannequin. Use **Import VRM** or drop a VRM 0.x or 1.0 file with a humanoid skeleton and embedded textures and buffers. The adapter scales the model by leg length, measures the skinned feet for sole contact and updates SpringBone physics each frame when available.

**Recent** reopens songs with their own audio, difficulty, position, playback speed and A/B loop. Separately imported SM or SSC files with matching title, artist and `#MUSIC` share one entry. Reloading the same site in the same browser restores the last imported session paused at its saved position, along with the avatar, layout, screen settings, scroll speeds and E5 adjustments.

The browser saves manual edits by chart content and difficulty, so renaming a file does not lose the edits. Clearing site data removes preferences, edits and cached files. Use **Export JSON** to back up your work.

## Optional local assets

- **Built-in avatars.** Put a `.vrm` file you have permission to use in `assets/avatars/`. Edit an existing entry in [builtinAvatars](src/character/avatars.ts) to set the display name and module filename. For `dancer.vrm`, set `module` to `dancer.js`. Restart the dev server or rebuild. Follow the model’s attribution and redistribution terms.
- **Footwork models.** If you have the v4 LightGBM context weights, run `python3 scripts/pack_limb_models.py <limb-model-directory>` to populate `src/engine/models/`. A clean checkout uses the built-in heuristic.
- **Local hybrid analysis.** With SM weights installed, copy `piu_annotate/` and `artifacts/models/120524/` from [piu-annotate](https://github.com/maxwshen/piu-annotate/tree/3549940b4d02c83545c01933182753ce10c19c6a) to `.local-limbs/piu_annotate/` and `.local-limbs/models/`. Create a Python 3.12 virtual environment at `.local-limbs/env` and install `lightgbm numpy<2.3 pandas<3 scikit-learn loguru tqdm pyyaml hackerargs`. Restart `npm run dev` or rebuild and run `npm run preview`. Open localhost or 127.0.0.1. Vite starts Python on demand.
- The viewer shows SM results first. PIU-annotate then handles single taps without an active hold. SM resolves chords, brackets and holds using the selected pad layout. Manual locks take priority. Hover over the chart metadata to check the source. Only times, beats, panel states, lane count and level go to the local process. Static hosting cannot run Python. If inference fails, the viewer keeps the SM results.
- **Public builds.** Git ignores VRM files, optional weights and test materials under `.verification/`. A local build can still bundle optional models and weights. Build from a clean checkout before publishing.

GitHub Actions installs locked dependencies, checks TypeScript, builds the site and checks Python syntax on pushes and pull requests. Passing builds on the main repository’s `main` branch deploy to GitHub Pages.

## Chart JSON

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

`time` and `endTime` are in seconds. Note times determine hits. BPM provides a beat reference.

| Platform | Back left | Front left | Center | Front right | Back right |
| --- | --- | --- | --- | --- | --- |
| Single or Double P1 | 0 | 1 | 2 | 3 | 4 |
| Double P2 | 5 | 6 | 7 | 8 | 9 |

The [piu-annotate ChartJsStruct exporter](https://github.com/maxwshen/piu-annotate/blob/main/piu_annotate/formats/jsplot.py) uses `[arrows, holds, metadata?]`. Each arrow is `[pad, time, limb]` and each hold is `[pad, start, end, limb]`. The viewer estimates footwork for notes without an L/R assignment.

## Convert SSC offline

The optional converter uses only the Python standard library. On Windows, replace `python3` with `py -3` or the path to your Python 3 executable.

```sh
python3 scripts/ssc_to_viewer_json.py song.ssc --list
python3 scripts/ssc_to_viewer_json.py song.ssc --chart 0 -o song.viewer.json
python3 scripts/ssc_to_viewer_json.py song.ssc --chart 0 --annotations song.chartjs.json -o song.viewer.json
python3 -m py_compile scripts/ssc_to_viewer_json.py
```

`--chart` takes a zero-based index from `--list`. The converter supports `pump-single`, `pump-double`, BPM changes, OFFSET, STOPS, DELAYS, WARPS, FAKES, holds and rolls. Convert legacy negative BPM or negative stops to explicit WARPS first.

Optional annotations match by panel index and audio time. The default tolerance is 0.015 seconds. Change it with `--annotation-tolerance`. Unmatched notes and non-L/R annotations use the distance and alternation heuristic.

## Project layout

| Directory | Contents |
| --- | --- |
| `src/scene/` | Stage, panel and bar coordinates, lighting, shadows and OrbitControls |
| `src/engine/` | Chart types, importers, demo charts, audio and playback clock |
| `src/character/` | Skeleton, two-bone IK, foot paths, weight shifts, grips and VRM support |
| `src/ui/` | File controls, playback, canvas chart, footwork editor, translations and motion settings |
| `src/storage/` | Browser preferences, edits and saved sessions |
| `scripts/` | Offline chart conversion, asset preparation and demo music generation |

## License

The source code and documentation use the [MIT License](LICENSE). Local VRM files, footwork weights and test materials retain their own license terms.
