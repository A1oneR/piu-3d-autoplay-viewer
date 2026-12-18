import { HitSounds } from './HitSounds';
import { noteEnd, upperBound } from './chart';
import type { Chart } from './chart';
import { clampTime, loopPointBounds, loopSelection } from './LoopRange';
import type { LoopPoint, LoopSelection } from './LoopRange';

export type Speed = 0.25 | 0.5 | 1;
export interface PlaybackSnapshot {
  time: number;
  startTime: number;
  chartEnd: number;
  rate: Speed;
  loop: LoopSelection;
}
type Window = { start: number; end: number };

export class PlaybackEngine {
  playing = false;
  rate: Speed = 1;
  startTime = 0;
  private offset = 0;
  private anchor = 0;
  private context?: AudioContext;
  private readonly clicks = new HitSounds();
  private hitSound = false;
  private audio?: AudioBuffer;
  private readonly sources = new Set<AudioBufferSourceNode>();
  private partialLoop?: { nextStart: number; period: number; a: number; b: number };
  private chartEnd = 0;
  private playRequest = 0;
  private windows: Window[][] = [];
  private loopState: LoopSelection = { enabled: false };
  private cycle = 0;
  private jumpedToA = false;

  constructor(public chart: Chart) {
    this.setChart(chart);
  }

  get duration(): number {
    return Math.max(this.chartEnd, this.audio?.duration ?? 0);
  }

  get hasAudio(): boolean {
    return Boolean(this.audio);
  }

  setHitSound(enabled: boolean): void {
    this.hitSound = enabled;
    this.clicks.stop();
    if (enabled && this.playing) {
      this.context ??= new AudioContext();
      if (this.context.state !== 'running') void this.context.resume();
      this.queueClicks();
    }
  }

  private queueClicks(raw = this.elapsedTime(this.clock())): void {
    if (this.hitSound && this.playing && this.context) {
      this.clicks.queue(this.context, this.chart, raw, this.rate, this.loopState);
    }
  }

  get canAutoplay(): boolean {
    return (!this.audio && !this.hitSound) || this.context?.state === 'running' || navigator.userActivation?.hasBeenActive === true;
  }

  get time(): number {
    return this.position(this.elapsedTime(this.clock()));
  }

  get loop(): LoopSelection {
    return this.loopState;
  }

  comboAt(time: number): number {
    return upperBound(this.chart.notes, time, note => note.time);
  }

  setChart(chart: Chart, keepTimeline = false): void {
    const start = Math.min(0, chart.notes[0]?.time ?? 0);
    const end = chart.notes.reduce((last, note) => Math.max(last, noteEnd(note)), 0) + 0.8;
    if (keepTimeline) {
      // A difficulty change only swaps note data. Keep the clock and audio source running.
      this.startTime = Math.min(this.startTime, start);
      this.chartEnd = Math.max(this.chartEnd, end);
    } else {
      this.pause();
      this.loopState = { enabled: false };
      this.jumpedToA = false;
      this.startTime = this.offset = start;
      this.chartEnd = end;
    }
    this.chart = chart;
    this.clicks.stop();
    this.queueClicks();
    this.windows = Array.from({ length: chart.mode === 'single' ? 5 : 10 }, () => []);
    for (const note of chart.notes) {
      const lane = this.windows[note.pad];
      const end = note.type === 'hold' ? note.endTime : note.time + 0.105;
      const last = lane.at(-1);
      if (last && last.end >= note.time) last.end = Math.max(last.end, end);
      else lane.push({ start: note.time, end });
    }
  }

  async decodeAudio(source: File | ArrayBuffer): Promise<AudioBuffer> {
    this.context ??= new AudioContext();
    const bytes = source instanceof ArrayBuffer ? source.slice(0) : await source.arrayBuffer();
    const buffer = await this.context.decodeAudioData(bytes);
    if (this.playing && this.context.state !== 'running') await this.context.resume();
    return buffer;
  }

  setAudio(buffer?: AudioBuffer): void {
    const wasPlaying = this.playing;
    this.pause();
    this.audio = buffer;
    this.offset = Math.min(this.offset, this.duration);
    this.loopState = this.boundedLoop(this.loopState);
    if (wasPlaying && (this.loopState.enabled || this.offset < this.duration)) this.begin();
  }

  snapshot(): PlaybackSnapshot {
    return { time: this.time, startTime: this.startTime, chartEnd: this.chartEnd, rate: this.rate, loop: this.loop };
  }

  restore(snapshot: PlaybackSnapshot): void {
    this.pause();
    this.startTime = Math.min(this.startTime, snapshot.startTime);
    this.chartEnd = Math.max(this.chartEnd, snapshot.chartEnd);
    this.rate = snapshot.rate;
    this.loopState = this.boundedLoop(snapshot.loop);
    this.seek(snapshot.time);
  }

  async play(): Promise<void> {
    if (this.playing) return;
    const request = ++this.playRequest;
    if (this.hitSound) this.context ??= new AudioContext();
    if ((this.audio || this.hitSound) && this.context?.state !== 'running') await this.context?.resume();
    if (request !== this.playRequest) return;
    if (this.offset >= this.duration) this.offset = this.startTime;
    this.begin();
  }

  pause(): void {
    ++this.playRequest;
    this.offset = this.time;
    this.playing = false;
    this.stopAudio();
  }

  seek(time: number): void {
    if (!Number.isFinite(time)) return;
    this.offset = Math.max(this.startTime, Math.min(time, this.duration));
    if (this.playing) this.begin();
  }

  setRate(rate: Speed): void {
    this.offset = this.time;
    this.rate = rate;
    if (this.playing) this.begin();
  }

  setLoopPoint(point: LoopPoint, time = this.time): void {
    if (!Number.isFinite(time)) return;
    const value = clampTime(time, ...loopPointBounds(this.loopState, point, this.startTime, this.duration));
    if (value === this.loopState[point]) return;
    const { a, b, enabled } = this.loopState;
    this.updateLoop(loopSelection(point === 'a' ? value : a, point === 'b' ? value : b, enabled));
  }

  toggleLoop(): void {
    const { a, b, enabled } = this.loopState;
    if (enabled) {
      this.updateLoop({ a, b, enabled: false });
      return;
    }
    const span = Math.min(2, this.duration - this.startTime);
    const start = a ?? (b === undefined ? Math.min(this.time, this.duration - span) : Math.max(this.startTime, b - span));
    this.updateLoop(loopSelection(start, b ?? Math.min(this.duration, start + span), true));
  }

  tick(): { time: number; looped: boolean } {
    const clock = this.clock();
    const raw = this.elapsedTime(clock);
    const loop = this.loopState;
    const time = this.position(raw);
    const cycle = this.playing && loop.enabled && raw >= loop.b ? 1 + Math.floor((raw - loop.b) / (loop.b - loop.a)) : 0;
    const looped = this.jumpedToA || cycle > this.cycle;
    this.jumpedToA = false;
    this.cycle = cycle;
    if (this.partialLoop) this.queuePartialLoop(clock);
    this.queueClicks(raw);
    if (time >= this.duration && this.playing) this.pause();
    return { time, looped };
  }

  isPadActive(pad: number, time: number): boolean {
    const lane = this.windows[pad];
    const window = lane[upperBound(lane, time, item => item.start) - 1];
    return Boolean(window && time < window.end);
  }

  private clock(): number {
    return this.audio && this.context ? this.context.currentTime : performance.now() / 1000;
  }

  private elapsedTime(clock: number): number {
    return this.playing ? this.offset + (clock - this.anchor) * this.rate : this.offset;
  }

  private position(raw: number): number {
    const loop = this.loopState;
    if (this.playing && loop.enabled && raw >= loop.b) return loop.a + (raw - loop.b) % (loop.b - loop.a);
    return Math.min(raw, this.duration);
  }

  private updateLoop(next: LoopSelection): void {
    const restart = this.playing && (this.loopState.enabled || next.enabled);
    if (restart) this.offset = this.time;
    this.loopState = next;
    if (restart) this.begin();
  }

  private boundedLoop(loop: LoopSelection): LoopSelection {
    const { a, b, enabled } = loop;
    const start = a === undefined ? undefined : clampTime(a, ...loopPointBounds({ enabled: false }, 'a', this.startTime, this.duration));
    const end = b === undefined ? undefined : clampTime(b, ...loopPointBounds({ enabled: false, a: start }, 'b', this.startTime, this.duration));
    return loopSelection(start, end, enabled);
  }

  private begin(): void {
    this.stopAudio();
    this.anchor = this.clock();
    this.playing = true;
    this.cycle = 0;
    const loop = this.loopState;
    if (loop.enabled && (this.offset < loop.a || this.offset >= loop.b)) {
      this.offset = loop.a;
      this.jumpedToA = true;
    }
    this.queueClicks(this.offset);
    if (!this.audio || !this.context) return;
    if (!loop.enabled) {
      this.scheduleAudio(this.anchor, this.offset, this.audio.duration, this.anchor);
    } else if (loop.a >= 0 && loop.b <= this.audio.duration) {
      // In-buffer loops run on the audio rendering clock, independent of animation frames.
      const source = this.createSource(this.audio, this.context);
      source.loop = true;
      source.loopStart = loop.a;
      source.loopEnd = loop.b;
      source.start(this.anchor, this.offset);
    } else if (loop.a < this.audio.duration && loop.b > 0) {
      // Schedule the audible slice and leave the negative pre-roll or chart tail silent.
      this.scheduleAudio(this.anchor, this.offset, loop.b, this.anchor);
      this.partialLoop = {
        a: loop.a, b: loop.b,
        nextStart: this.anchor + (loop.b - this.offset) / this.rate,
        period: (loop.b - loop.a) / this.rate,
      };
      this.queuePartialLoop(this.anchor);
    }
  }

  private createSource(buffer: AudioBuffer, context: AudioContext): AudioBufferSourceNode {
    const source = context.createBufferSource();
    source.buffer = buffer;
    source.playbackRate.value = this.rate;
    source.connect(context.destination);
    source.onended = () => {
      source.disconnect();
      this.sources.delete(source);
    };
    this.sources.add(source);
    return source;
  }

  private scheduleAudio(when: number, start: number, end: number, now: number): void {
    if (!this.audio || !this.context) return;
    const from = Math.max(0, start + Math.max(0, now - when) * this.rate);
    const to = Math.min(end, this.audio.duration);
    if (from >= to) return;
    const audibleAt = when + (from - start) / this.rate;
    const source = this.createSource(this.audio, this.context);
    source.start(audibleAt, from);
    if (to < this.audio.duration) source.stop(audibleAt + (to - from) / this.rate);
  }

  private queuePartialLoop(now: number): void {
    const loop = this.partialLoop;
    if (!loop) return;
    if (loop.nextStart < now) loop.nextStart += Math.floor((now - loop.nextStart) / loop.period) * loop.period;
    const horizon = now + Math.max(loop.period, 0.24);
    while (loop.nextStart <= horizon) {
      this.scheduleAudio(loop.nextStart, loop.a, loop.b, now);
      loop.nextStart += loop.period;
    }
  }

  private stopAudio(): void {
    this.clicks.stop();
    this.partialLoop = undefined;
    for (const source of this.sources) {
      source.stop();
      source.disconnect();
    }
    this.sources.clear();
  }
}
