import { upperBound } from './chart';
import type { Chart } from './chart';
import type { LoopSelection } from './LoopRange';

// Schedule against the audio clock, independent of the render frame rate.
export class HitSounds {
  private buffer?: AudioBuffer;
  private readonly sources = new Set<AudioBufferSourceNode>();
  private through = -Infinity;

  stop(): void {
    this.through = -Infinity;
    for (const source of this.sources) {
      source.stop();
      source.disconnect();
    }
    this.sources.clear();
  }

  queue(context: AudioContext, chart: Chart, raw: number, rate: number, loop: LoopSelection): void {
    if (context.state !== 'running' || !chart.notes.length) return;
    // Use unwrapped chart time so the same note at A plays once per pass.
    const end = raw + 0.18 * rate;
    const start = Math.max(raw - 0.000001, this.through);
    if (end <= start) return;
    const now = context.currentTime;
    const period = loop.enabled ? loop.b - loop.a : Infinity;
    const first = loop.enabled ? Math.max(0, Math.floor((start - loop.a) / period)) : 0;
    const last = loop.enabled ? Math.floor((end - loop.a + 1e-9) / period) : 0;
    for (let cycle = first; cycle <= last; cycle++) {
      const shift = cycle ? cycle * period : 0;
      // Compare in the same coordinates as the end test to avoid replaying A on rounding.
      let index = upperBound(chart.notes, start, note => note.time + shift);
      while (index < chart.notes.length) {
        const time = chart.notes[index].time;
        if (time + shift > end || (loop.enabled && time >= loop.b)) break;
        if (!loop.enabled || time >= loop.a) {
          this.click(context, now + Math.max(0, time + shift - raw) / rate);
        }
        // A chord (including two players) shares a single transient.
        do { index++; } while (chart.notes[index]?.time === time);
      }
    }
    this.through = end;
  }

  private click(context: AudioContext, when: number): void {
    if (!this.buffer) {
      const sampleRate = context.sampleRate;
      this.buffer = context.createBuffer(1, Math.ceil(sampleRate * 0.045), sampleRate);
      const samples = this.buffer.getChannelData(0);
      for (let i = 0; i < samples.length; i++) {
        const t = i / sampleRate;
        const wave = Math.sin(2 * Math.PI * 1150 * t) + 0.4 * Math.sin(2 * Math.PI * 1870 * t);
        samples[i] = 0.24 * wave * Math.min(1, t * 1500) * Math.exp(-145 * t);
      }
    }
    const source = context.createBufferSource();
    source.buffer = this.buffer;
    source.connect(context.destination);
    source.onended = () => {
      this.sources.delete(source);
      source.disconnect();
    };
    this.sources.add(source);
    source.start(when);
  }
}
