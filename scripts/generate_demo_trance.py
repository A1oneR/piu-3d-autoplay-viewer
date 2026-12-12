import math
import subprocess
import wave
from pathlib import Path

import numpy as np
from scipy.signal import butter, sosfilt

SR = 44100
BPM = 140.0
BEAT = 60.0 / BPM
STEP16 = BEAT / 4.0
DURATION = 32.2
N_SAMPLES = int(DURATION * SR)

ROOT = Path(__file__).resolve().parent.parent
FFMPEG = ROOT / ".verification" / "node_modules" / "@ffmpeg-installer" / "win32-x64" / "ffmpeg.exe"
OUT_WAV = ROOT / ".verification" / "neon-footwork-demo.wav"
OUT_MP3 = ROOT / "src" / "assets" / "neon-footwork-demo.mp3"

RNG = np.random.default_rng(1402026)


def midi_to_hz(midi: float) -> float:
    return 440.0 * (2.0 ** ((midi - 69.0) / 12.0))


def b2s(beat: float) -> int:
    return int(round(beat * BEAT * SR))


def add_stereo(buf: np.ndarray, start_idx: int, sig: np.ndarray):
    if start_idx >= N_SAMPLES or start_idx + len(sig) <= 0:
        return
    src_s = max(0, -start_idx)
    dst_s = max(0, start_idx)
    length = min(len(sig) - src_s, N_SAMPLES - dst_s)
    if length > 0:
        buf[dst_s : dst_s + length] += sig[src_s : src_s + length]


def lp_filter(sig: np.ndarray, cutoff: float, order: int = 2) -> np.ndarray:
    cutoff = max(40.0, min(SR * 0.45, cutoff))
    sos = butter(order, cutoff / (SR * 0.5), btype="low", output="sos")
    return sosfilt(sos, sig, axis=0)


def hp_filter(sig: np.ndarray, cutoff: float, order: int = 2) -> np.ndarray:
    cutoff = max(25.0, min(SR * 0.45, cutoff))
    sos = butter(order, cutoff / (SR * 0.5), btype="high", output="sos")
    return sosfilt(sos, sig, axis=0)


def bp_filter(sig: np.ndarray, lo: float, hi: float, order: int = 2) -> np.ndarray:
    lo = max(30.0, min(SR * 0.42, lo))
    hi = max(lo + 40.0, min(SR * 0.46, hi))
    sos = butter(order, [lo / (SR * 0.5), hi / (SR * 0.5)], btype="band", output="sos")
    return sosfilt(sos, sig, axis=0)


def bandlimited_saw(phase: np.ndarray, harmonics: int = 12) -> np.ndarray:
    out = np.zeros_like(phase, dtype=np.float64)
    for k in range(1, harmonics + 1):
        out += ((-1) ** (k + 1)) * np.sin(2.0 * np.pi * k * phase) / k
    return out * (2.0 / np.pi)


def make_kick(muted: bool = False) -> np.ndarray:
    dur = 0.24
    n = int(dur * SR)
    t = np.arange(n, dtype=np.float64) / SR
    freq = 47.0 + 135.0 * np.exp(-t / 0.022)
    phase = np.cumsum(freq) / SR
    body = np.sin(2.0 * np.pi * phase) * np.exp(-t / (0.11 if not muted else 0.075))
    click = bp_filter(RNG.standard_normal(n), 900.0, 4200.0) * np.exp(-t / 0.0045) * 0.45
    mono = np.tanh((body + click) * (1.55 if not muted else 0.95))
    if muted:
        mono = lp_filter(mono, 320.0, order=2) * 0.65
    mono *= np.minimum(1.0, t / 0.002)
    return np.column_stack([mono, mono]) * 0.88


def make_clap() -> np.ndarray:
    dur = 0.22
    n = int(dur * SR)
    t = np.arange(n, dtype=np.float64) / SR
    noise = RNG.standard_normal((n, 2))
    env = (
        np.exp(-np.maximum(0, t) / 0.012) * 0.55
        + np.exp(-np.maximum(0, t - 0.010) / 0.014) * 0.50
        + np.exp(-np.maximum(0, t - 0.021) / 0.055) * 0.85
    )
    env[t < 0] = 0
    clap = bp_filter(noise * env[:, None], 950.0, 5200.0, order=2)
    return clap * 0.48


def make_hihat(open_hat: bool = False) -> np.ndarray:
    dur = 0.16 if open_hat else 0.05
    n = int(dur * SR)
    t = np.arange(n, dtype=np.float64) / SR
    noise = RNG.standard_normal((n, 2))
    env = np.exp(-t / (0.048 if open_hat else 0.013))
    hat = hp_filter(noise, 6800.0 if open_hat else 8200.0, order=2) * env[:, None]
    return hat * (0.28 if open_hat else 0.16)


def make_snare(cutoff: float = 4200.0) -> np.ndarray:
    dur = 0.16
    n = int(dur * SR)
    t = np.arange(n, dtype=np.float64) / SR
    tone = np.sin(2.0 * np.pi * 195.0 * t) * np.exp(-t / 0.032) * 0.45
    noise = lp_filter(hp_filter(RNG.standard_normal((n, 2)), 1100.0), cutoff) * np.exp(-t / 0.055)[:, None]
    sig = noise * 0.6 + tone[:, None]
    return sig * 0.46


def make_crash() -> np.ndarray:
    dur = 1.9
    n = int(dur * SR)
    t = np.arange(n, dtype=np.float64) / SR
    noise = RNG.standard_normal((n, 2))
    env = np.exp(-t / 0.58) * np.minimum(1.0, t / 0.004)
    crash = bp_filter(noise, 3200.0, 12500.0, order=2) * env[:, None]
    return crash * 0.34


def make_pluck(freq: float, dur: float, cutoff: float) -> np.ndarray:
    n = int(dur * SR)
    t = np.arange(n, dtype=np.float64) / SR
    p1 = (freq * 0.996 * t) % 1.0
    p2 = (freq * 1.004 * t) % 1.0
    s1 = bandlimited_saw(p1, harmonics=10)
    s2 = bandlimited_saw(p2, harmonics=10)
    raw = np.column_stack([s1 * 0.7 + s2 * 0.3, s1 * 0.3 + s2 * 0.7])
    env = np.exp(-t / 0.115) * np.minimum(1.0, t / 0.003)
    body = lp_filter(raw, cutoff, order=2) * env[:, None]
    # Bright transient pluck
    snap = lp_filter(raw, min(9500.0, cutoff * 2.2), order=1) * np.exp(-t / 0.025)[:, None] * 0.45
    return (body + snap) * 0.24


def make_bass_16th(freq: float, dur: float) -> np.ndarray:
    n = int(dur * SR)
    t = np.arange(n, dtype=np.float64) / SR
    sub = np.sin(2.0 * np.pi * freq * t)
    saw = bandlimited_saw((freq * t) % 1.0, harmonics=8)
    upper = lp_filter(saw, 620.0, order=2) * np.exp(-t / 0.075)
    mono = (sub * 0.65 + upper * 0.55) * np.exp(-t / 0.14) * np.minimum(1.0, t / 0.003)
    mono *= np.minimum(1.0, (dur - t) / 0.008)
    return np.column_stack([mono, mono]) * 0.48


def make_supersaw_chord(freqs: list[float], dur: float, cutoff: float = 4200.0, fade_in: float = 0.04) -> np.ndarray:
    n = int(dur * SR)
    t = np.arange(n, dtype=np.float64) / SR
    detunes = [-0.015, -0.009, -0.004, 0.0, 0.004, 0.009, 0.015]
    pans = [-0.85, -0.55, -0.25, 0.0, 0.25, 0.55, 0.85]
    acc = np.zeros((n, 2), dtype=np.float64)
    for f in freqs:
        for d, p in zip(detunes, pans):
            ph = ((f * (1.0 + d)) * t + RNG.random()) % 1.0
            osc = bandlimited_saw(ph, harmonics=9)
            l_gain = math.sqrt(0.5 * (1.0 - p))
            r_gain = math.sqrt(0.5 * (1.0 + p))
            acc[:, 0] += osc * l_gain
            acc[:, 1] += osc * r_gain
    acc /= len(freqs) * 3.2
    env = np.minimum(1.0, t / fade_in) * np.minimum(1.0, (dur - t) / 0.08)
    filtered = hp_filter(lp_filter(acc, cutoff, order=2), 180.0, order=1)
    return filtered * env[:, None] * 0.56


def make_lead_note(freq: float, dur: float, vibrato: float = 0.003) -> np.ndarray:
    n = int(dur * SR)
    t = np.arange(n, dtype=np.float64) / SR
    vib = 1.0 + vibrato * np.sin(2.0 * np.pi * 5.8 * t) * np.minimum(1.0, t / 0.12)
    acc = np.zeros((n, 2), dtype=np.float64)
    for det, pan, wt in [(-0.006, -0.55, 0.35), (0.0, 0.0, 0.45), (0.006, 0.55, 0.35), (0.002, 0.15, 0.25)]:
        f_inst = freq * (1.0 + det) * vib * (1.0 if wt != 0.25 else 2.0)
        ph = np.cumsum(f_inst) / SR
        osc = bandlimited_saw(ph % 1.0, harmonics=10)
        acc[:, 0] += osc * wt * math.sqrt(0.5 * (1.0 - pan))
        acc[:, 1] += osc * wt * math.sqrt(0.5 * (1.0 + pan))
    env = np.minimum(1.0, t / 0.012) * np.minimum(1.0, (dur - t) / 0.035)
    sig = hp_filter(lp_filter(acc, 6200.0, order=2), 240.0, order=1)
    return sig * env[:, None] * 0.36


def apply_ping_pong_delay(sig: np.ndarray, delay_sec: float, feedback: float = 0.42, mix: float = 0.34) -> np.ndarray:
    d = int(delay_sec * SR)
    wet = np.zeros_like(sig)
    cur = sig.copy()
    gain = mix
    for tap in range(1, 7):
        off = d * tap
        if off >= len(sig):
            break
        if tap % 2 == 1:
            wet[off:, 0] += cur[:-off, 1] * gain
            wet[off:, 1] += cur[:-off, 0] * (gain * 0.55)
        else:
            wet[off:, 1] += cur[:-off, 0] * gain
            wet[off:, 0] += cur[:-off, 1] * (gain * 0.55)
        gain *= feedback
    return sig + lp_filter(wet, 4200.0, order=1)


def apply_stereo_reverb(sig: np.ndarray, mix: float = 0.28) -> np.ndarray:
    taps = [
        (0.029, 0.50, 0.30),
        (0.047, 0.32, 0.48),
        (0.073, 0.42, 0.26),
        (0.109, 0.22, 0.39),
        (0.157, 0.31, 0.19),
        (0.223, 0.16, 0.28),
        (0.311, 0.21, 0.14),
        (0.419, 0.11, 0.17),
    ]
    wet = np.zeros_like(sig)
    for dt, gl, gr in taps:
        off = int(dt * SR)
        if off < len(sig):
            wet[off:, 0] += sig[:-off, 0] * gl + sig[:-off, 1] * (gl * 0.35)
            wet[off:, 1] += sig[:-off, 1] * gr + sig[:-off, 0] * (gr * 0.35)
    wet = hp_filter(lp_filter(wet, 4800.0, order=1), 160.0, order=1)
    return sig + wet * mix


def build_track():
    drums = np.zeros((N_SAMPLES, 2), dtype=np.float64)
    bass = np.zeros((N_SAMPLES, 2), dtype=np.float64)
    synths = np.zeros((N_SAMPLES, 2), dtype=np.float64)
    fx = np.zeros((N_SAMPLES, 2), dtype=np.float64)

    kick_full = make_kick(muted=False)
    kick_muted = make_kick(muted=True)
    clap = make_clap()
    hat_closed = make_hihat(open_hat=False)
    hat_open = make_hihat(open_hat=True)
    crash = make_crash()

    # F#m - D - A - E progression (4 beats each)
    chords = [
        ("F#m", 42, [54, 57, 61, 66, 69]),  # F#2 + F#m
        ("D",   38, [50, 54, 57, 62, 66]),  # D2 + D
        ("A",   45, [57, 61, 64, 69, 73]),  # A2 + A
        ("E",   40, [52, 56, 59, 64, 68]),  # E2 + E
    ]

    def chord_at_beat(b: float):
        bar = int(b // 4) % 4
        return chords[bar]

    # 1. Drums (Beats 4..68)
    for b in range(72):
        # Intro muted kick on 4..7, full kick on 8..23 and 40..63, final kick on 64, 68
        if 4 <= b < 8:
            add_stereo(drums, b2s(b), kick_muted)
        elif (8 <= b < 24) or (40 <= b < 68) or b == 68:
            add_stereo(drums, b2s(b), kick_full)

        # Claps on 2 & 4 (during verse 8..24 and drop 40..68)
        if ((8 <= b < 24) or (40 <= b < 68)) and (b % 2 == 1):
            add_stereo(drums, b2s(b), clap)

        # Offbeat open hats & 16th shakers
        if (4 <= b < 24) or (40 <= b < 68):
            add_stereo(drums, b2s(b + 0.5), hat_open)
        if (8 <= b < 24) or (40 <= b < 68):
            for s, vel in enumerate([0.45, 0.35, 0.70, 0.45]):
                add_stereo(drums, b2s(b + s * 0.25), hat_closed * vel)

    # Build-up snare roll (Beats 32..39.5)
    roll_beats = (
        [32.0, 33.0, 34.0, 35.0]
        + [36.0 + k * 0.5 for k in range(4)]
        + [38.0 + k * 0.25 for k in range(4)]
        + [39.0 + k * 0.125 for k in range(4)]
    )
    for idx, rb in enumerate(roll_beats):
        prog = idx / max(1, len(roll_beats) - 1)
        sn = make_snare(cutoff=2200.0 + 4800.0 * prog) * (0.45 + 0.65 * prog)
        add_stereo(drums, b2s(rb), sn)

    # Noise riser (Beats 32..39.5) + Drop Crash (40) + Finale Crash (64)
    n_rise = b2s(39.5) - b2s(32.0)
    t_rise = np.arange(n_rise, dtype=np.float64) / SR
    p_rise = t_rise / (n_rise / SR)
    raw_rise = RNG.standard_normal((n_rise, 2))
    # Chunked sweeping bandpass riser
    rise_sig = np.zeros_like(raw_rise)
    chunks = 24
    c_len = n_rise // chunks
    for ci in range(chunks):
        s0, s1 = ci * c_len, (ci + 1) * c_len if ci < chunks - 1 else n_rise
        f_mid = 320.0 * ((18.0) ** (ci / chunks))
        seg = bp_filter(raw_rise[s0:s1], f_mid * 0.65, min(11000.0, f_mid * 1.65), order=2)
        rise_sig[s0:s1] = seg * ((0.15 + 0.85 * (ci / chunks)) ** 1.3)
    rise_sig *= np.minimum(1.0, (n_rise - np.arange(n_rise)) / (0.04 * SR))[:, None]
    add_stereo(fx, b2s(32.0), rise_sig * 0.38)
    add_stereo(fx, b2s(40.0), crash)
    add_stereo(fx, b2s(64.0), crash)
    add_stereo(fx, b2s(68.0), crash * 0.65)

    # 2. Rolling 16th Trance Bass (Verse 8..24 & Drop 40..68)
    for b in range(72):
        if not ((8 <= b < 24) or (40 <= b < 68)):
            continue
        _, root_midi, _ = chord_at_beat(b)
        for s in range(4):
            # Classic off-octave trance bass pattern: root, root+12, root, root+12
            note_midi = root_midi + (12 if s % 2 == 1 else 0)
            vel = [0.65, 0.95, 0.88, 1.0][s]
            b_note = make_bass_16th(midi_to_hz(note_midi), STEP16 * 0.92) * vel
            add_stereo(bass, b2s(b + s * 0.25), b_note)

    # 3. 16th Trance Pluck Arpeggio (Intro 0..8, Verse 8..24, Drop 40..64)
    arp_pattern = [0, 2, 3, 4, 2, 3, 4, 1]
    for b in range(64):
        if not ((0 <= b < 24) or (40 <= b < 64)):
            continue
        _, _, triad = chord_at_beat(b)
        for s in range(4):
            step_idx = (b * 4 + s) % len(arp_pattern)
            midi_n = triad[arp_pattern[step_idx]] + (12 if s == 3 else 0)
            if b < 8:
                cutoff = 650.0 + 3600.0 * ((b + s * 0.25) / 8.0)
                gain = 0.55 + 0.45 * ((b + s * 0.25) / 8.0)
            elif b < 24:
                cutoff = 2900.0 + 900.0 * (s / 3.0)
                gain = 0.85
            else:
                cutoff = 4200.0
                gain = 0.72
            plk = make_pluck(midi_to_hz(midi_n), STEP16 * 1.35, cutoff=cutoff) * gain
            add_stereo(synths, b2s(b + s * 0.25), plk)

    # 4. Supersaw Chords (Rising Intro 4..8, Breakdown 24..32, Build 32..39.5, Drop 40..68, Outro 68..71)
    for b_start in range(0, 72, 4):
        _, _, triad = chord_at_beat(b_start)
        if b_start == 4:
            ch = make_supersaw_chord([midi_to_hz(m) for m in triad], 4.0 * BEAT, cutoff=1800.0, fade_in=0.5) * 0.45
            add_stereo(synths, b2s(4), ch)
        elif 24 <= b_start < 32:
            ch = make_supersaw_chord([midi_to_hz(m) for m in triad], 3.95 * BEAT, cutoff=3600.0, fade_in=0.06) * 0.78
            add_stereo(synths, b2s(b_start), ch)
        elif 32 <= b_start < 40:
            dur_b = 4.0 if b_start == 32 else 3.5  # breath cut at 39.5
            cut = 2800.0 if b_start == 32 else 5400.0
            ch = make_supersaw_chord([midi_to_hz(m) for m in triad], dur_b * BEAT, cutoff=cut, fade_in=0.04) * 0.72
            add_stereo(synths, b2s(b_start), ch)
        elif 40 <= b_start < 68:
            ch = make_supersaw_chord([midi_to_hz(m) for m in triad], 3.95 * BEAT, cutoff=5600.0, fade_in=0.03) * 0.92
            add_stereo(synths, b2s(b_start), ch)
        elif b_start == 68:
            ch = make_supersaw_chord([midi_to_hz(m) for m in triad], 3.2 * BEAT, cutoff=4000.0, fade_in=0.03) * 0.72
            add_stereo(synths, b2s(68), ch)

    # 5. Soaring Trance Anthem Lead Melody (Breakdown 24..32 & Drop 40..68)
    # 8-beat motif in F#m (beats relative to 8-beat phrase): F#5, A5, G#5, E5, C#5, D5, E5, F#5 ...
    motif_a = [
        (0.0, 1.5, 78), (1.5, 1.0, 81), (2.5, 1.5, 80),
        (4.0, 1.5, 76), (5.5, 1.0, 73), (6.5, 1.5, 74),
        (8.0, 1.5, 76), (9.5, 1.0, 78), (10.5, 1.5, 81),
        (12.0, 1.5, 80), (13.5, 1.0, 76), (14.5, 1.5, 73),
    ]
    motif_climax = [
        (0.0, 0.75, 78), (0.75, 0.75, 81), (1.5, 1.0, 85), (2.5, 1.5, 83),
        (4.0, 0.75, 81), (4.75, 0.75, 78), (5.5, 1.0, 76), (6.5, 1.5, 78),
        (8.0, 0.75, 81), (8.75, 0.75, 83), (9.5, 1.0, 85), (10.5, 1.5, 88),
        (12.0, 1.5, 85), (13.5, 1.0, 83), (14.5, 1.5, 80),
    ]
    for base_b, notes, gain in [(24.0, motif_a[:6], 0.58), (40.0, motif_a, 0.92), (56.0, motif_climax[:6], 1.00)]:
        for off, dur_b, midi_n in notes:
            ld = make_lead_note(midi_to_hz(midi_n), dur_b * BEAT * 0.95) * gain
            add_stereo(synths, b2s(base_b + off), ld)

    # Final resolution note at 64..71
    add_stereo(synths, b2s(64.0), make_lead_note(midi_to_hz(78), 3.6 * BEAT) * 0.88)
    add_stereo(synths, b2s(68.0), make_lead_note(midi_to_hz(78), 2.8 * BEAT) * 0.72)

    # 6. Apply Sidechain Pumping to Bass & Synths wherever Kick hits
    t_all = np.arange(N_SAMPLES, dtype=np.float64) / SR
    beat_pos = t_all / BEAT
    frac = beat_pos - np.floor(beat_pos)
    kick_active = ((beat_pos >= 8.0) & (beat_pos < 24.0)) | ((beat_pos >= 40.0) & (beat_pos < 69.0))
    sc_env = np.where(kick_active, 1.0 - 0.70 * np.exp(-(frac * BEAT) / 0.088), 1.0)
    bass *= sc_env[:, None]
    synths *= (0.28 + 0.72 * sc_env)[:, None]

    # 7. Delay + Stereo Reverb on Synths & FX
    synths_fx = apply_ping_pong_delay(synths, delay_sec=0.75 * BEAT, feedback=0.40, mix=0.30)
    synths_fx = apply_stereo_reverb(synths_fx, mix=0.26)
    fx_rev = apply_stereo_reverb(fx, mix=0.30)

    # Keep sub-bass < 140Hz mono for clean club punch
    bass_low = lp_filter(bass, 140.0, order=2)
    bass_low_mono = np.mean(bass_low, axis=1, keepdims=True)
    bass = (bass - bass_low) + np.hstack([bass_low_mono, bass_low_mono])

    mix = drums + bass + synths_fx + fx_rev

    # Smooth fade out at very end (31.3s .. 32.15s)
    fade_s = int(31.3 * SR)
    fade_e = int(32.15 * SR)
    mix[fade_s:fade_e] *= np.linspace(1.0, 0.0, fade_e - fade_s)[:, None]
    mix[fade_e:] = 0.0

    # Gentle bus saturation + normalize to -0.8 dBFS
    mix = np.tanh(mix * 1.15)
    peak = float(np.max(np.abs(mix)))
    target_peak = 10.0 ** (-0.8 / 20.0)
    mix *= target_peak / max(peak, 1e-6)
    rms = float(np.sqrt(np.mean(mix ** 2)))
    print(f"Synthesized Trance track: {DURATION:.2f}s | peak={np.max(np.abs(mix)):.4f} | rms={rms:.4f}")

    OUT_WAV.parent.mkdir(parents=True, exist_ok=True)
    OUT_MP3.parent.mkdir(parents=True, exist_ok=True)
    pcm = np.clip(mix * 32767.0, -32767.0, 32767.0).astype("<i2")
    with wave.open(str(OUT_WAV), "wb") as wf:
        wf.setnchannels(2)
        wf.setsampwidth(2)
        wf.setframerate(SR)
        wf.writeframes(pcm.tobytes())

    cmd = [
        str(FFMPEG), "-y", "-i", str(OUT_WAV),
        "-c:a", "libmp3lame", "-b:a", "160k", "-ar", str(SR),
        str(OUT_MP3),
    ]
    res = subprocess.run(cmd, capture_output=True, text=True)
    if res.returncode != 0:
        raise RuntimeError(f"ffmpeg failed: {res.stderr}")
    OUT_WAV.unlink(missing_ok=True)
    print(f"Encoded MP3: {OUT_MP3} ({OUT_MP3.stat().st_size / 1024:.1f} KB)")


if __name__ == "__main__":
    build_track()
