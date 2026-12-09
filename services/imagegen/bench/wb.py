"""Experiment A1: neutralise the room's light before generating (ALTA renders garments as under neutral
studio light; home photos carry a warm or cool cast that the editor copies).

    python3 services/imagegen/bench/wb.py [<method> ...]

For each of the 29 benchmark photos: the subject matte from the vision service (cached), the illuminant
estimated from the background (walls, doors, sheets: mostly neutral surfaces), von Kries gains in linear
RGB, and how far the garment's median colour moves towards ALTA's reading (ΔE2000 before → after).
Writes bench-data/alta29/wb/<method>/<id>.jpg and a summary.
"""

import base64
import io
import json
import os
import sys
import urllib.request
import uuid

import numpy as np
from PIL import Image, ImageOps

sys.path.insert(0, os.path.dirname(__file__))
from alta import BG, ROOT, framed, items  # noqa: E402

import colours as colors  # noqa: E402


def vision_url() -> str:
    env = os.path.join(ROOT, "..", "..", ".env")
    for line in open(env):
        if line.startswith("VISION_SERVICE_URL="):
            return line.split("=", 1)[1].strip()
    return "http://127.0.0.1:8001"


def matte(cid: str) -> np.ndarray:
    """Subject alpha (0-1) of the original photo, from the vision service's /v1/matte (cached)."""
    cache = os.path.join(ROOT, "matte", f"{cid}.png")
    if not os.path.exists(cache):
        os.makedirs(os.path.dirname(cache), exist_ok=True)
        data = open(os.path.join(ROOT, "orig", f"{cid}.jpg"), "rb").read()
        b = uuid.uuid4().hex
        body = (f"--{b}\r\nContent-Disposition: form-data; name=\"file\"; filename=\"p.jpg\"\r\nContent-Type: image/jpeg\r\n\r\n").encode() + data + f"\r\n--{b}--\r\n".encode()
        req = urllib.request.Request(vision_url() + "/v1/matte", data=body, headers={"content-type": f"multipart/form-data; boundary={b}"})
        out = json.loads(urllib.request.urlopen(req, timeout=300).read())
        Image.open(io.BytesIO(base64.b64decode(out["png_base64"]))).split()[-1].save(cache)
    return np.asarray(Image.open(cache)).astype(np.float64) / 255.0


def gains_for(rgb: np.ndarray, alpha: np.ndarray, method: str) -> np.ndarray:
    lin = colors.srgb_to_linear(rgb)
    bg = alpha < 0.05
    px = lin[bg] if bg.sum() > 0.05 * bg.size else lin.reshape(-1, 3)
    y = px @ np.array([0.2126, 0.7152, 0.0722])
    if method == "greyworld":
        est = px.mean(0)
    elif method == "whitepatch":
        # The brightest background surfaces that are not blown out: walls, doors, sheets.
        lo, hi = np.percentile(y, 70), np.percentile(y, 99)
        sel = px[(y >= lo) & (y <= hi)]
        est = np.median(sel, 0) if len(sel) > 50 else px.mean(0)
    elif method == "shades":  # shades of grey, Minkowski p = 6, background only
        est = np.power(np.mean(np.power(px, 6), 0), 1 / 6)
    else:
        raise ValueError(method)
    g = est.mean() / np.maximum(est, 1e-6)
    return np.clip(g, 0.7, 1.4)


def main(methods: list[str]) -> None:
    methods = methods or ["whitepatch", "shades", "greyworld"]
    summary = {}
    for it in items():
        cid = it["id"]
        rgb = np.asarray(ImageOps.exif_transpose(Image.open(os.path.join(ROOT, "orig", f"{cid}.jpg"))).convert("RGB")).astype(np.float64)
        alpha = matte(cid)
        if alpha.shape != rgb.shape[:2]:
            alpha = np.asarray(Image.fromarray((alpha * 255).astype(np.uint8)).resize((rgb.shape[1], rgb.shape[0]))).astype(np.float64) / 255
        g_mask = alpha > 0.5
        alta = np.asarray(framed(os.path.join(ROOT, "alta", f"{cid}.png"), 337)).astype(np.int16)
        a_mask = np.abs(alta - np.array(BG)).sum(2) > 18
        a_lab = np.median(colors.rgb_to_lab(alta[a_mask].astype(np.float64)), 0)
        before = float(colors.delta_e2000(a_lab[None], np.median(colors.rgb_to_lab(rgb[g_mask]), 0)[None])[0])
        row = {"before": round(before, 1)}
        for m in methods:
            g = gains_for(rgb, alpha, m)
            out = colors.linear_to_srgb(colors.srgb_to_linear(rgb) * g).clip(0, 255)
            os.makedirs(os.path.join(ROOT, "wb", m), exist_ok=True)
            Image.fromarray(out.round().astype(np.uint8)).save(os.path.join(ROOT, "wb", m, f"{cid}.jpg"), quality=93)
            after = float(colors.delta_e2000(a_lab[None], np.median(colors.rgb_to_lab(out[g_mask]), 0)[None])[0])
            row[m] = {"deltaE": round(after, 1), "gains": [round(float(v), 3) for v in g]}
        summary[cid] = row
        print(cid, row["before"], {m: row[m]["deltaE"] for m in methods})
    json.dump(summary, open(os.path.join(ROOT, "wb", "summary.json"), "w"), indent=1)
    print("median ΔE to ALTA's garment colour: before", np.median([r["before"] for r in summary.values()]),
          {m: float(np.median([r[m]["deltaE"] for r in summary.values()])) for m in methods})


if __name__ == "__main__":
    main(sys.argv[1:])
