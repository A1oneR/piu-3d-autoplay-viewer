"""Pack the selected contextual limb models without retraining or rounding their trees."""

import argparse
import base64
import hashlib
import json
from pathlib import Path
import re
import struct


MODELS = {
    "singles": (15, "258e9b88be17a94cda22d7286384304d1f01555740fc6dcd451290c2ae27e776"),
    "doubles": (20, "dd9c012c7f58641cc7322351806737189d589951edf13b1c26931cfd96b7a3cb"),
}


def pack(source, width, expected_sha256):
    text = source.read_bytes()
    if hashlib.sha256(text).hexdigest() != expected_sha256:
        raise ValueError(f"Unexpected model checksum: {source}")
    parts = re.split(r"^Tree=\d+\s*\r?\n", text.decode("utf-8"), flags=re.MULTILINE)
    assert f"max_feature_idx={17 * width - 1}" in parts[0]
    assert "objective=binary sigmoid:1" in parts[0]
    roots, nodes, leaves = [], bytearray(), bytearray()
    for part in parts[1:]:
        fields = dict(line.split("=", 1) for line in part.splitlines() if "=" in line)
        assert fields["num_cat"] == "0" and fields.get("is_linear", "0") == "0"
        count = int(fields["num_leaves"])
        columns = [fields.get(key, "").split() for key in (
            "split_feature", "decision_type", "left_child", "right_child", "threshold"
        )]
        values = fields["leaf_value"].split()
        assert all(len(column) == count - 1 for column in columns) and len(values) == count
        roots.append(len(nodes) // 16)
        for feature, flags, left, right, threshold in zip(*columns):
            nodes.extend(struct.pack("<HHhhd", int(feature), int(flags), int(left), int(right), float(threshold)))
        leaves.extend(struct.pack(f"<{count}d", *map(float, values)))
    return (
        struct.pack("<4sIII", b"LMB1", width, len(roots), len(nodes) // 16)
        + struct.pack(f"<{len(roots)}I", *roots) + nodes + leaves
    )


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("limb_models", type=Path, help="The v4 analysis limb-models folder")
    options = parser.parse_args()
    target = Path(__file__).resolve().parents[1] / "src" / "engine" / "models"
    target.mkdir(exist_ok=True)
    for mode, (width, digest) in MODELS.items():
        packed = pack(options.limb_models / f"{mode}-leaves63.txt", width, digest)
        path = target / f"{mode}.json"
        encoded = base64.b64encode(packed).decode("ascii")
        path.write_text(json.dumps({"data": encoded}) + "\n", encoding="utf-8")
        print(f"{path.name}: {len(packed)} bytes of model data")


if __name__ == "__main__":
    main()
