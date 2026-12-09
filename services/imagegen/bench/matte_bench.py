"""Studio cutout bench: Apple Vision (refined) against BiRefNet-lite on a run's studio photos.

    cd services/vision && uv run python ../imagegen/bench/matte_bench.py <run> [id ...]

For each <id>-studio.png writes bench-data/alta29/mattes/<run>/<id>-{apple,birefnet}.png (alpha) and a sheet
<id>-sheet.png (both cutouts on the app's grey, plus a 3x crop of where they disagree most), and prints per
photo whether Apple's mask is trusted, how much the two disagree and how long each took.
"""

from __future__ import annotations

import json
import os
import sys
import time

import numpy as np
from PIL import Image

sys.path.insert(0, os.getcwd())  # services/vision
from app.models import apple_mask  # noqa: E402

ROOT = os.path.join(os.path.dirname(__file__), "..", "..", "..", "bench-data", "alta29")
GREY = (86, 86, 86)


def on_grey(rgb: np.ndarray, a: np.ndarray) -> Image.Image:
    a = a[..., None]
    return Image.fromarray((rgb * a + np.array(GREY) * (1 - a)).astype(np.uint8))


def main(run: str, only: list[str]) -> None:
    from rembg import new_session

    session = new_session("birefnet-general-lite", providers=["CPUExecutionProvider"])
    src = os.path.join(ROOT, "runs", run)
    out = os.path.join(ROOT, "mattes", run)
    os.makedirs(out, exist_ok=True)
    report = {}
    for f in sorted(os.listdir(src)):
        if not f.endswith("-studio.png"):
            continue
        cid = f[: -len("-studio.png")]
        if only and cid not in only:
            continue
        image = Image.open(os.path.join(src, f)).convert("RGB")
        rgb = np.asarray(image).astype(np.float32)
        t0 = time.perf_counter()
        apple, info = apple_mask.trusted_mask(image)
        t_apple = time.perf_counter() - t0
        raw = apple_mask.subject_mask(image)
        refined = apple_mask.refine(np.asarray(image), raw) if raw is not None else np.zeros(rgb.shape[:2], np.float32)
        t0 = time.perf_counter()
        bir = session.predict(image)[0]
        bir = np.asarray(bir.resize(image.size, Image.Resampling.BILINEAR) if bir.size != image.size else bir, dtype=np.float32) / 255.0
        t_bir = time.perf_counter() - t0
        diff = np.abs(refined - bir) > 0.5
        share = float(diff.sum() / max(1.0, (bir > 0.5).sum()))
        Image.fromarray((refined * 255).astype(np.uint8)).save(os.path.join(out, f"{cid}-apple.png"))
        Image.fromarray((bir * 255).astype(np.uint8)).save(os.path.join(out, f"{cid}-birefnet.png"))
        # Sheet: Apple | BiRefNet, then a 3x crop around the densest disagreement.
        h, w = rgb.shape[:2]
        a_img, b_img = on_grey(rgb, refined), on_grey(rgb, bir)
        sheet = Image.new("RGB", (w * 2, h + 300), GREY)
        sheet.paste(a_img, (0, 0))
        sheet.paste(b_img, (w, 0))
        if diff.any():
            from scipy import ndimage

            dens = ndimage.uniform_filter(diff.astype(np.float32), 100)
            y, x = np.unravel_index(int(dens.argmax()), dens.shape)
            box = (max(0, x - 50), max(0, y - 50), min(w, x + 50), min(h, y + 50))
            for k, im in enumerate((a_img, b_img)):
                sheet.paste(im.crop(box).resize((300, 300), Image.Resampling.NEAREST), (k * w, h))
        sheet.save(os.path.join(out, f"{cid}-sheet.png"))
        report[cid] = {"trusted": apple is not None, **info, "disagree": round(share, 4), "apple_s": round(t_apple, 3), "birefnet_s": round(t_bir, 2)}
        print(cid, report[cid], flush=True)
    json.dump(report, open(os.path.join(out, "report.json"), "w"), indent=1)


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2:])
