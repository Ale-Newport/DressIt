"""Summarises absolute judgements (from the judges/absolute-judge.js workflow): mean of each rubric dimension
(N/A excluded) and how many items some judge, or every judge, would accept as the catalogue photo.

    python3 services/imagegen/bench/absolute_table.py <absolute.json> <label> [<absolute.json> <label> ...]

<absolute.json>: {"verdicts": [{"id", "judge", "colour", ..., "overall", "acceptable", ...}]}.
"""

import json
import sys

DIMS = ["overall", "colour", "text_logos", "shape", "details", "texture", "pattern", "realism", "presentation"]


def row(path: str, label: str) -> str:
    verdicts = json.load(open(path))["verdicts"]
    cells = []
    for d in DIMS:
        xs = [v[d] for v in verdicts if v[d] >= 0]
        cells.append(f"{sum(xs) / len(xs):.2f}" if xs else "—")
    ids = sorted({v["id"] for v in verdicts})
    by_id = {i: [v["acceptable"] for v in verdicts if v["id"] == i] for i in ids}
    some = sum(any(a) for a in by_id.values())
    every = sum(all(a) for a in by_id.values())
    return f"| {label} | " + " | ".join(cells) + f" | {some} of {len(ids)} (all judges: {every}) |"


def main(args: list[str]) -> None:
    if len(args) < 2 or len(args) % 2:
        sys.exit(__doc__)
    print("| | " + " | ".join(DIMS) + " | acceptable to some judge |")
    print("|---" * (len(DIMS) + 2) + "|")
    for path, label in zip(args[::2], args[1::2]):
        print(row(path, label))


if __name__ == "__main__":
    main(sys.argv[1:])
