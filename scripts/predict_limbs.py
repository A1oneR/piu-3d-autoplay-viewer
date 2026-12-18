"""Local JSON-lines bridge to piu-annotate's 120524 prediction pipeline."""
import contextlib
import json
import math
import os
from pathlib import Path
import sys
import traceback

ROOT = Path(__file__).resolve().parents[1] / ".local-limbs"
sys.path.insert(0, str(ROOT))
os.environ["OMP_NUM_THREADS"] = "2"

import pandas as pd
import yaml
from hackerargs import args
from loguru import logger
from piu_annotate.formats.chart import ChartStruct
from piu_annotate.ml.models import ModelSuite
from piu_annotate.ml.predictor import predict

logger.remove()
config = yaml.safe_load((ROOT / "models/model-config.yaml").read_text(encoding="utf8"))
config["model.dir"] = str(ROOT / "models")
for key, value in config.items():
    args[key] = value
models = {}


def analyze(request):
    width = request["width"]
    if width not in (5, 10) or not 1 <= len(request["rows"]) <= 40000:
        raise ValueError("Invalid chart dimensions")
    mode = "single" if width == 5 else "double"
    events, coords = [], []
    for i, (time, beat, press, heads, tails, held) in enumerate(request["rows"]):
        if not math.isfinite(time) or not math.isfinite(beat):
            raise ValueError("Invalid timing")
        if any(type(m) is not int or not 0 <= m < 1 << width for m in (press, heads, tails, held)):
            raise ValueError("Invalid panels")
        if heads & ~press or tails & (press | held) or press & held:
            raise ValueError("Overlapping notes")
        line, active = "`", "`"
        for j in range(width):
            bit = 1 << j
            char = "2" if heads & bit else "1" if press & bit else "3" if tails & bit else "0"
            line += char
            active += "4" if held & bit else char
            if press & bit:
                coords.append((i, j))
        events.append([float(time), float(beat), line, active, ""])
    frame = pd.DataFrame(events, columns=["Time", "Beat", "Line", "Line with active holds", "Limb annotation"])
    chart = ChartStruct(frame)
    chart.metadata = {"METER": str(int(request["level"])), "TITLE": "Local", "STEPSTYPE": "pump-" + mode}
    if mode not in models:
        models[mode] = ModelSuite(mode + "s")
    _, features, labels = predict(chart, models[mode])
    if ([(c.row_idx, c.arrow_pos) for c in features.pred_coords] != coords
            or len(labels) != len(coords) or not set(labels) <= {0, 1}):
        raise ValueError("Prediction order mismatch")
    return "".join("LR"[int(label)] for label in labels)


if __name__ == "__main__":
    for message in sys.stdin:
        try:
            with contextlib.redirect_stdout(sys.stderr):
                response = analyze(json.loads(message))
        except Exception:
            traceback.print_exc(file=sys.stderr)
            response = None
        print(json.dumps(response), flush=True)
