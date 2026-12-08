"""Per-stage p50/p95 of end-to-end runs (latency-e2e.ts output), as a Markdown table:

    python3 services/imagegen/bench/latency_table.py <run> [<run> ...]     # runs of bench-data/alta29/runs/
    python3 services/imagegen/bench/latency_table.py path/to/latency.json  # or any latency.json

Stages over every photo (ready or not): upload, first studio photo on screen, final photo (or the question
to the user), and per attempt the generation, the vision
check, the VLM's naming of the result (identify, in parallel with the check) and its verification.
"""

import json
import math
import os
import sys

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", "..", "bench-data", "alta29", "runs"))


def pct(xs: list[float], q: float) -> float:
    """Nearest rank, as latency-e2e.ts computes its summary."""
    xs = sorted(xs)
    if not xs:
        return float("nan")
    return xs[min(len(xs) - 1, max(0, math.ceil(q * len(xs)) - 1))]


def load(arg: str) -> tuple[str, list[dict]]:
    path = arg if arg.endswith(".json") else os.path.join(ROOT, arg, "latency.json")
    data = json.load(open(path))
    rows = data["rows"] if isinstance(data, dict) else data
    return (arg if not arg.endswith(".json") else os.path.basename(os.path.dirname(path))), rows


def main(args: list[str]) -> None:
    stages = [("upload", lambda r: [r.get("uploadMs")]), ("first photo", lambda r: [r.get("firstPhotoMs")]), ("final photo", lambda r: [r.get("finalMs")])]
    for key, label in (("generateMs", "generate"), ("checkMs", "check"), ("identifyMs", "identify"), ("verifyMs", "verify")):
        stages.append((f"{label} (per attempt)", lambda r, k=key: [a.get("timings", {}).get(k) for a in r.get("attempts", [])]))
    runs = [load(a) for a in args]
    print("| stage | " + " | ".join(f"{n} p50 | {n} p95" for n, _ in runs) + " |")
    print("|---|" + "---|---|" * len(runs))
    for label, get in stages:
        cells = []
        for _, rows in runs:
            xs = [x / 1000 for r in rows for x in get(r) if isinstance(x, (int, float))]
            cells += [f"{pct(xs, 0.5):.1f} s", f"{pct(xs, 0.95):.1f} s"] if xs else ["-", "-"]
        print(f"| {label} | " + " | ".join(cells) + " |")
    for name, rows in runs:
        ready = [r for r in rows if r.get("status") == "ready"]
        attempts = [len(r.get("attempts", [])) for r in rows]
        print(f"{name}: {len(ready)}/{len(rows)} ready, {sum(attempts) / max(1, len(attempts)):.2f} attempts per photo")


if __name__ == "__main__":
    main(sys.argv[1:])
