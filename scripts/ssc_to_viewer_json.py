#!/usr/bin/env python3
"""Convert one five- or ten-panel Pump chart to timed viewer JSON."""

import argparse
import json
import math
import re
import sys
from bisect import bisect_right
from collections import defaultdict
from fractions import Fraction
from itertools import groupby
from pathlib import Path

MODES = {"pump-single": "single", "pump-double": "double"}
LOCAL_PADS = [(-0.34, 0.34), (-0.34, -0.34), (0, 0), (0.34, -0.34), (0.34, 0.34)]
DECK_HALF_SPACING = 0.5325
TAG = re.compile(r"#([A-Z0-9_]+)\s*:((?:\\.|[^;\\])*)\s*;", re.IGNORECASE | re.DOTALL)
DECORATION = re.compile(r"\[[^\]]*\]|\{[^}]*\}|<[^>]*>|\([^)]*\)")
COMPOUND = re.compile(r"\{([0-9A-Z])\|[^}]*\}", re.IGNORECASE)


def read_ssc(path):
    source = path.read_text(encoding="utf-8-sig")
    source = re.sub(r"(?m)^[ \t]*//[^\r\n]*", "", source)
    song, charts = {}, []
    fields = song
    for name, value in TAG.findall(source):
        key = name.upper()
        if key == "NOTEDATA":
            fields = {}
            charts.append(fields)
        else:
            fields[key] = re.sub(r"\\([;:#\\])", r"\1", value.strip())
    return song, [chart for chart in charts if chart.get("STEPSTYPE", "").lower() in MODES]


def timing_values(fields, key):
    values = {}
    for row in fields.get(key, "").split(","):
        if not row.strip():
            continue
        try:
            beat, value = row.split("=", 1)
            raw = beat.strip().lower()
            position = Fraction(raw[:-1]) / 48 if raw.endswith("r") else Fraction(raw)
            if key in ("BPMS", "STOPS", "DELAYS"):
                row = Fraction(round(position * 48), 48)
                if abs(position - row) <= Fraction(51, 100000):
                    position = row
            values[position] = Fraction(value.strip())
        except (ValueError, ZeroDivisionError) as exc:
            raise ValueError(f"Invalid #{key} entry: {row.strip()}") from exc
    return values


def merged_ranges(values):
    result = []
    for start, length in sorted(values.items()):
        if length <= 0:
            continue
        end = start + length
        if result and start <= result[-1][1]:
            result[-1] = (result[-1][0], max(end, result[-1][1]))
        else:
            result.append((start, end))
    return result


def note_rows(data, lanes):
    # Each comma-delimited note measure occupies four beats in SSC storage.
    for index, measure in enumerate(data.split(",")):
        rows = []
        for line in measure.splitlines():
            line = line.partition("//")[0].strip().upper()
            line = DECORATION.sub("", COMPOUND.sub(r"\1", line))
            if line:
                rows.append(line)
        for row_index, row in enumerate(rows):
            if len(row) != lanes or not row.isalnum() or not row.isascii():
                raise ValueError(f"Measure {index + 1}, row {row_index + 1}: expected {lanes} note columns, got {row!r}")
            if row != "0" * lanes:
                yield index * 4 + Fraction(4 * row_index, len(rows)), row


def timed_rows(fields, rows, timeline=None):
    bpms = timing_values(fields, "BPMS")
    if not bpms or any(bpm <= 0 for bpm in bpms.values()):
        raise ValueError("#BPMS must contain positive tempos. Convert legacy negative BPM segments to #WARPS first.")
    initial_bpm = next((bpms[key] for key in sorted(bpms, reverse=True) if key <= 0), bpms[min(bpms)])
    stops = timing_values(fields, "STOPS")
    delays = timing_values(fields, "DELAYS")
    if any(value < 0 for value in (*stops.values(), *delays.values())):
        raise ValueError("Negative stops/delays require explicit #WARPS before conversion.")
    warps = merged_ranges(timing_values(fields, "WARPS"))
    fakes = merged_ranges(timing_values(fields, "FAKES"))
    events = set(rows) | set(bpms) | set(stops) | set(delays)
    events.update(beat for interval in warps for beat in interval)
    events.add(Fraction(0))
    starts = [start for start, _ in warps]
    fake_starts = [start for start, _ in fakes]
    seconds = -Fraction(fields.get("OFFSET") or "0")
    bpm, previous = initial_bpm, Fraction(0)

    def covered(beat, ranges, boundaries):
        i = bisect_right(boundaries, beat) - 1
        return i >= 0 and beat < ranges[i][1]

    for beat in sorted(beat for beat in events if beat >= 0):
        if not covered(previous, warps, starts):
            seconds += (beat - previous) * 60 / bpm
        bpm = bpms.get(beat, bpm)
        warped = covered(beat, warps, starts)
        if not warped:
            paused = delays.get(beat, 0) + stops.get(beat, 0) > 0
            if timeline is not None and (beat == 0 or beat in bpms or covered(previous, warps, starts) or paused):
                timeline.append({"time": round(float(seconds), 6), "beat": float(beat), "bpm": 0 if paused else float(bpm)})
            seconds += delays.get(beat, 0)
        if beat in rows:
            yield beat, round(float(seconds), 6), rows[beat], not warped and not covered(beat, fakes, fake_starts)
        if not warped:
            seconds += stops.get(beat, 0)
            if timeline is not None and paused:
                timeline.append({"time": round(float(seconds), 6), "beat": float(beat), "bpm": float(bpm)})
        previous = beat


def chart_notes(rows, timing, warn, timeline=None):
    notes, holds = [], {}
    skipped_tails = 0
    for _, time, row, playable in timed_rows(timing, rows, timeline):
        for pad, symbol in enumerate(row):
            if symbol in "24":
                if pad in holds:
                    raise ValueError(f"Overlapping hold starts in pad {pad} near {time}s.")
                holds[pad] = time if playable else None
            elif symbol == "3":
                if pad not in holds:
                    skipped_tails += 1
                    continue
                start = holds.pop(pad)
                if start is not None and start < time:
                    notes.append(dict(time=start, pad=pad, type="hold", endTime=time))
            elif symbol == "1" and playable:
                notes.append(dict(time=time, pad=pad, type="tap"))
    orphan_starts = [pad for pad, start in holds.items() if start is not None]
    if orphan_starts:
        raise ValueError(f"Missing hold end in pad(s) {orphan_starts}.")
    if skipped_tails:
        warn(f"Ignored {skipped_tails} hold ends without a start.")
    notes.sort(key=lambda note: (note["time"], note["pad"]))
    return notes


def load_annotations(path):
    data = json.loads(path.read_text(encoding="utf-8-sig"))
    if not isinstance(data, list) or len(data) not in (2, 3) or not all(isinstance(data[i], list) for i in (0, 1)):
        raise ValueError("Expected piu-annotate ChartJsStruct JSON: [arrows, holds, metadata?].")
    taps, holds = defaultdict(list), defaultdict(list)
    for target, entries, is_hold in ((taps, data[0], False), (holds, data[1], True)):
        for entry in entries:
            size = 4 if is_hold else 3
            if not isinstance(entry, list) or len(entry) != size:
                raise ValueError(f"Invalid piu-annotate tuple: {entry!r}")
            pad, *times, limb = entry
            if type(pad) is not int or not 0 <= pad < 10 or any(type(t) not in (int, float) or not math.isfinite(t) for t in times):
                raise ValueError(f"Invalid annotation pad or time: {entry!r}")
            if is_hold and times[0] >= times[1]:
                raise ValueError(f"Invalid annotated hold duration: {entry!r}")
            target[pad].append((*times, str(limb).upper()))
        for entries in target.values():
            entries.sort()
    return taps, holds


def apply_annotations(notes, annotations, tolerance):
    taps, holds = annotations
    starts = [{pad: [entry[0] for entry in group] for pad, group in source.items()} for source in annotations]
    result = []
    for note in notes:
        pad, time = note["pad"], note["time"]
        is_hold = note["type"] == "hold"
        source = holds if is_hold else taps
        group = source.get(pad, [])
        keys = starts[int(is_hold)].get(pad, [])
        first = bisect_right(keys, time - tolerance)
        last = bisect_right(keys, (note["endTime"] if is_hold else time) + tolerance)
        if not is_hold:
            best = min(group[first:last], key=lambda entry: abs(entry[0] - time), default=None)
            if best and best[1] in ("L", "R"):
                note["foot"] = best[1]
            result.append(note)
            continue

        end = note["endTime"]
        sections = []
        cursor = time
        # A piu-annotate hold may have multiple contiguous segments when the foot changes.
        for start, stop, limb in group[first:last]:
            if abs(start - cursor) > tolerance or stop > end + tolerance or stop <= cursor:
                continue
            section_end = end if abs(stop - end) <= tolerance else round(stop, 6)
            if section_end <= cursor:
                continue
            section = {**note, "time": cursor, "endTime": section_end}
            if limb in ("L", "R"):
                section["foot"] = limb
            sections.append(section)
            cursor = section_end
            if cursor == end:
                break
        result.extend(sections if cursor == end else [note])

    return sorted(result, key=lambda note: (note["time"], note["pad"]))


def assign_feet(notes, mode):
    pads = LOCAL_PADS if mode == "single" else [
        (x + offset, z) for offset in (-DECK_HALF_SPACING, DECK_HALF_SPACING) for x, z in LOCAL_PADS
    ]
    position = {"L": (-0.23, 0.2), "R": (0.23, 0.2)}
    occupied = {"L": -math.inf, "R": -math.inf}
    last = "R"
    for time, row in groupby(notes, key=lambda note: note["time"]):
        group = list(row)
        used = {note["foot"] for note in group if "foot" in note}
        for note in group:
            x, z = pads[note["pad"]]

            def cost(foot):
                other = "R" if foot == "L" else "L"
                crossing = x - position[other][0] if foot == "L" else position[other][0] - x
                return (math.hypot(x - position[foot][0], z - position[foot][1])
                        + max(0, crossing) * 0.72 + (0.30 if last == foot else 0)
                        + (2 if foot in used else 0) + (4 if occupied[foot] > time else 0))

            foot = note.get("foot") or min(("L", "R"), key=cost)
            note["foot"] = foot
            used.add(foot)
            position[foot] = (x, z)
            last = foot
            if note["type"] == "hold":
                occupied[foot] = max(occupied[foot], note["endTime"])


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("ssc", type=Path, help="Local .ssc source (UTF-8)")
    parser.add_argument("-o", "--output", type=Path, help="Destination JSON (default: same stem as the .ssc)")
    parser.add_argument("--chart", type=int, default=0, help="Zero-based supported chart index; see --list")
    parser.add_argument("--list", action="store_true", help="List available Single/Double charts and exit")
    parser.add_argument("--annotations", type=Path, help="Optional piu-annotate ChartJsStruct JSON")
    parser.add_argument("--annotation-tolerance", type=float, default=0.015,
                        help="Maximum annotation time mismatch in seconds (default: 0.015)")
    args = parser.parse_args()

    def warn(message):
        print(f"Warning: {message}", file=sys.stderr)

    try:
        song, charts = read_ssc(args.ssc)
        if not charts:
            raise ValueError("No pump-single or pump-double charts found.")
        if args.list:
            for index, chart in enumerate(charts):
                description = chart.get("CHARTNAME") or chart.get("DESCRIPTION") or chart.get("DIFFICULTY", "")
                print(f"{index}: {chart['STEPSTYPE']}  {chart.get('METER', '?')}  {description}")
            return
        if not 0 <= args.chart < len(charts):
            raise ValueError("Chart index out of range; use --list.")
        if not math.isfinite(args.annotation_tolerance) or args.annotation_tolerance <= 0:
            raise ValueError("--annotation-tolerance must be positive.")
        chart = charts[args.chart]
        fields = {**song, **chart}
        mode = MODES[chart["STEPSTYPE"].lower()]
        rows = dict(note_rows(chart.get("NOTES", ""), 5 if mode == "single" else 10))
        timeline = []
        notes = chart_notes(rows, fields, warn, timeline)
        if not notes:
            raise ValueError("Selected chart contains no playable notes.")
        if args.annotations:
            notes = apply_annotations(notes, load_annotations(args.annotations), args.annotation_tolerance)
            missing = sum("foot" not in note for note in notes)
            if missing:
                warn(f"Used estimated feet for {missing} notes without a matching L/R annotation.")
        assign_feet(notes, mode)
        bpms = timing_values(fields, "BPMS")
        bpm_beat = max((beat for beat in bpms if beat <= 0), default=min(bpms))
        result = {
            "title": song.get("TITLE") or args.ssc.stem,
            "bpm": float(bpms[bpm_beat]),
            "timing": timeline,
            "mode": mode,
            "notes": notes,
        }
        output = args.output or args.ssc.with_suffix(".json")
        if output.resolve() in {args.ssc.resolve(), args.annotations.resolve() if args.annotations else None}:
            raise ValueError("The output cannot overwrite the source SSC or annotations.")
        output.write_text(json.dumps(result, ensure_ascii=False, indent=2, allow_nan=False) + "\n", encoding="utf-8")
        print(f"{len(notes)} notes written to {output}")
    except (OSError, UnicodeError, ValueError, OverflowError, ZeroDivisionError) as error:
        parser.exit(1, f"Error: {error}\n")


if __name__ == "__main__":
    main()
