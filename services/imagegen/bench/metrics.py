"""Automatic measures of a run against ALTA's results (bench-data/alta29), next to the visual judging:

    python3 services/imagegen/bench/metrics.py <run> [<run> ...]

Per case and run:
* colour ΔE2000 between the garment's median CIELAB colour in the run's image and in ALTA's (ALTA renders
  the garment as under neutral studio light, so this measures how close our colour is to that reading;
  it is not the garment's true colour, which no one measured);
* palette distance: mean ΔE2000 from each of ALTA's 3 main colours to the nearest of ours (catches a
  lost second colour: stripes, trims, soles);
* silhouette IoU after both are framed the same way (how close the presentation is to ALTA's).
Writes bench-data/alta29/metrics-<runs>.json and prints a table with medians.
"""

import json
import os
import sys

import numpy as np
from PIL import Image

sys.path.insert(0, os.path.dirname(__file__))
from alta import BG, ROOT, framed, items, run_image  # noqa: E402

import colours as colors  # noqa: E402

SIDE = 337


def garment(img: Image.Image) -> tuple[np.ndarray, np.ndarray]:
    a = np.asarray(img.convert("RGB")).astype(np.int16)
    mask = np.abs(a - np.array(BG)).sum(axis=2) > 18
    return a.astype(np.float64), mask


def palette(lab: np.ndarray, k: int = 3) -> np.ndarray:
    rng = np.random.default_rng(0)
    pts = lab[rng.choice(len(lab), size=min(len(lab), 6000), replace=False)]
    centres = pts[rng.choice(len(pts), size=k, replace=False)]
    for _ in range(15):
        d = ((pts[:, None, :] - centres[None]) ** 2).sum(-1)
        lbl = d.argmin(1)
        centres = np.array([pts[lbl == i].mean(0) if (lbl == i).any() else centres[i] for i in range(k)])
    share = np.bincount(lbl, minlength=k) / len(lbl)
    return centres[share >= 0.08]


def measure(run: str, cid: str) -> dict | None:
    p = run_image(run, cid)
    if not p:
        return None
    alta = framed(os.path.join(ROOT, "alta", f"{cid}.png"), SIDE)
    ours = framed(p, SIDE)
    a_rgb, a_m = garment(alta)
    o_rgb, o_m = garment(ours)
    if a_m.sum() < 200 or o_m.sum() < 200:
        return None
    a_lab = colors.rgb_to_lab(a_rgb[a_m])
    o_lab = colors.rgb_to_lab(o_rgb[o_m])
    de = float(colors.delta_e2000(np.median(a_lab, 0)[None], np.median(o_lab, 0)[None])[0])
    pa, po = palette(a_lab), palette(o_lab)
    pal = float(np.mean([colors.delta_e2000(c[None].repeat(len(po), 0), po).min() for c in pa]))
    iou = float((a_m & o_m).sum() / max(1, (a_m | o_m).sum()))
    return {"deltaE": round(de, 2), "paletteDeltaE": round(pal, 2), "silhouetteIoU": round(iou, 3)}


def main(runs: list[str]) -> None:
    table: dict[str, dict] = {}
    for it in items():
        cid = it["id"]
        table[cid] = {r: measure(r, cid) for r in runs}
    out = os.path.join(ROOT, f"metrics-{'+'.join(runs)}.json")
    json.dump(table, open(out, "w"), indent=1)
    print("case  " + "  ".join(f"{r[:18]:>18s} ΔE pal IoU" for r in runs))
    for cid, row in table.items():
        cells = []
        for r in runs:
            m = row[r]
            cells.append(f"{m['deltaE']:6.1f} {m['paletteDeltaE']:5.1f} {m['silhouetteIoU']:5.2f}" if m else "      —")
        print(f"{cid}    " + "   ".join(f"{c:>26s}" for c in cells))
    for r in runs:
        ms = [row[r] for row in table.values() if row[r]]
        if ms:
            med = {k: float(np.median([m[k] for m in ms])) for k in ms[0]}
            print(f"{r}: n={len(ms)} median ΔE {med['deltaE']:.1f}, palette ΔE {med['paletteDeltaE']:.1f}, IoU {med['silhouetteIoU']:.2f}")
    print(out)


if __name__ == "__main__":
    main(sys.argv[1:])
