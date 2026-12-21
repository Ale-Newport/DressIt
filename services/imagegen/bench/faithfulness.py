"""Offline-only ablations on completed studio outputs. Never calls a provider.

Run with services/vision/.venv/bin/python services/imagegen/bench/faithfulness.py
    alta29 runs/final [id ...]
Also accepts runs/cf-q-current, ../mac-study/before and heldout runs/final.
Provide a cached <dataset>/matte/<id>.png (alpha) per original.
Alternatively pass --cutouts DIR with the actual RGBA <id>.png references.
Use --columns for the experimental deskewed three-column transfer.
Use --relight to test illumination correction of the real cutout without redrawing.
Use --compare DIR for a blind comparison with a second run instead of ablations.
Use --out NAME to save another randomization, without overwriting votes.
The key is separate. Judge original | A | B before opening it.
"""

import argparse
import json
from pathlib import Path
import secrets
import sys
import time

import cv2 as cv
import numpy as np
from PIL import Image

ROOT = Path(__file__).resolve().parents[3] / "bench-data"
cv.setNumThreads(1)


sys.path.insert(0, str(ROOT.parent / "services/vision"))
from app.pipeline import catalog_check as checks  # noqa: E402


def rgba(im):
    return Image.fromarray(cv.cvtColor(im, cv.COLOR_BGRA2RGBA))


def measure_colour(real, before, after):
    """Report the same palette distance as the service and check texture preservation."""
    ref, old, new = map(rgba, (real, before, after))
    palette = checks.palette(ref)
    lightness = checks.median_lightness(ref)

    def distance(image):
        aligned = checks.shift_lightness(
            palette, checks.median_lightness(image) - lightness
        )
        return round(checks.palette_distance(aligned, checks.palette(image)), 3)

    return {
        "emd_before": distance(old),
        "emd_after": distance(new),
        "texture_change_chi2": round(
            checks.chi2(checks.texture_hist(old), checks.texture_hist(new)), 6
        ),
    }


def muted(real, studio):
    original = rgba(studio)
    result = checks.reduce_excess_chroma(original, rgba(real))
    if result is original:
        return studio
    return cv.cvtColor(np.asarray(result), cv.COLOR_RGBA2BGRA)


def relit(real, _studio):
    """Keep the original pixels and silhouette. Remove broad gradients in L* only."""
    lab = cv.cvtColor(real[:, :, :3].astype(np.float32) / 255, cv.COLOR_BGR2LAB)
    weight = (real[:, :, 3] > 200).astype(np.float32)
    if not weight.any():
        return real
    # Masked, low-frequency illumination estimate. Clip changes so stripes,
    # dark prints and bright trims retain their local contrast.
    side = max(real.shape[:2]) // 4 | 1

    def blur(a):
        return cv.boxFilter(a, -1, (side, side))

    luminance = lab[:, :, 0]
    low = blur(luminance * weight) / np.maximum(blur(weight), 1e-4)
    target = np.median(low[weight > 0])
    luminance += np.clip((target - low) * 0.75, -10, 10)
    out = real.copy()
    out[:, :, :3] = np.rint(cv.cvtColor(lab, cv.COLOR_LAB2BGR) * 255).clip(0, 255)
    return out


def ink_panel(im):
    """Recover the entire dark print against a light knit, including unreadable marks."""
    gray = cv.cvtColor(im, cv.COLOR_BGRA2GRAY)
    h, w = gray.shape
    valid = cv.erode(im[:, :, 3], np.ones((21, 21), np.uint8)) > 200
    if not valid.any() or np.median(gray[valid]) < 120:
        return None
    bg = cv.morphologyEx(gray, cv.MORPH_CLOSE, np.ones((39, 39), np.uint8))
    ink = (
        np.clip((bg.astype(np.float32) - gray) / np.maximum(bg, 50) - 0.33, 0, 0.55)
        / 0.55
    )
    ink[~valid] = 0
    ink[: int(0.19 * h)] = ink[int(0.84 * h) :] = 0
    ink[:, : int(0.11 * w)] = ink[:, int(0.89 * w) :] = 0
    y, x = np.where(ink > 0.45)
    if len(x) < 0.008 * h * w:
        return None
    x0, x1 = np.percentile(x, [0.2, 99.8]).astype(int)
    y0, y1 = np.percentile(y, [0.2, 99.8]).astype(int)
    if x1 - x0 < 0.24 * w or y1 - y0 < 0.2 * h:
        return None
    return ink, (x0 - 6, y0 - 6, x1 + 7, y1 + 7)


def fine_print(im):
    full = ink_panel(im)
    if full is None:
        return None
    ink, (x, y, r, b) = full
    roi = ink[y:b, x:r]
    # Dense small connected components between the large graphics. Split
    # at gaps in the vertical projection so a distant label never joins in.
    h, w = roi.shape
    _, labels, stats, _ = cv.connectedComponentsWithStats((roi > 0.35).astype(np.uint8))
    _, ys, widths, heights, sizes = stats.T
    valid = (heights <= h * 0.055) & (widths <= w * 0.19) & (sizes >= 4)
    if valid.sum() < 45:
        return None
    density = np.bincount(ys[valid], minlength=h)
    dense = np.convolve(density, np.ones(max(1, round(0.05 * h))), mode="same") >= 7
    lines = np.sort(ys[valid & dense[ys]])
    groups = np.split(lines, np.flatnonzero(np.diff(lines) > 0.04 * h) + 1)
    group = max(groups, key=len)
    if len(group) < 40:
        return None
    valid &= (ys >= group.min()) & (ys <= group.max())
    sy, sx = np.where(valid[labels])
    if np.ptp(sy) < 0.15 * h or np.ptp(sx) < 0.35 * w:
        return None
    return ink, (x + sx.min() - 3, y + sy.min() - 3, x + sx.max() + 4, y + sy.max() + 4)


def table(real, studio):
    return panel(real, studio, fine_print)


def panel(real, studio, extract=ink_panel):
    """Transfer optical density, not an OCR transcription or rectangular RGB patches."""
    a, b = extract(real), extract(studio)
    if not a or not b:
        return studio
    source, (left, t, r, d) = a
    target, (x, y, u, v) = b
    if min(left, t, x, y) < 0 or r - left < u - x or d - t < v - y:
        return studio
    if abs((r - left) * (v - y) / ((d - t) * (u - x)) - 1) > 0.3:
        return studio
    region = studio[y:v, x:u]
    if region[:, :, 3].min() < 220:
        return studio
    ink = cv.resize(source[t:d, left:r], (u - x, v - y), interpolation=cv.INTER_AREA)
    old = target[y:v, x:u]
    if not 0.45 < ink.mean() / max(old.mean(), 0.001) < 2:
        return studio
    # Inpaint only the generated ink, with normalized convolution of clean fabric.
    # Closing RGB patches leaks bright edges into the result.
    full = studio[:, :, :3].astype(np.float32)
    weights = (cv.dilate(target, np.ones((7, 7), np.uint8)) < 0.04).astype(np.float32)
    weights *= studio[:, :, 3] > 220

    def smooth(a):
        return cv.boxFilter(a, -1, (55, 55))[y:v, x:u]

    denom = smooth(weights)
    if denom.min() < 0.02:
        return studio
    cloth = smooth(full * weights[:, :, None]) / denom[:, :, None]
    base = np.where(weights[y:v, x:u, None] < 0.5, cloth, region[:, :, :3])
    out = studio.copy()
    out[y:v, x:u, :3] = np.rint(base * (1 - ink[:, :, None]) + 18 * ink[:, :, None])
    return out


def columns(im):
    """Expand each column to a blank line on both sides to avoid cutting off rows."""
    full = fine_print(im)
    if full is None:
        return
    ink, (x, y, r, b) = full
    mask = ink > 0.30
    w, h = r - x, b - y
    xs = np.flatnonzero(mask[y:b, x:r].sum(axis=0) >= 2) + x
    parts = np.split(xs, np.flatnonzero(np.diff(xs) > 0.07 * w) + 1)
    if len(parts) != 3:
        return
    out = []
    for group in parts:
        left = group.min() - round(0.03 * w)
        u = group.max() + round(0.03 * w)
        if left < 0 or u > ink.shape[1]:
            return
        ys = np.flatnonzero(mask[:, left:u].sum(axis=1) >= 2)
        blocks = np.split(ys, np.flatnonzero(np.diff(ys) > 0.16 * h) + 1)
        if not len(ys):
            return None
        main = max(blocks, key=lambda rows: np.sum((rows >= y) & (rows < b)))
        t, d = main[0] - 2, main[-1] + 3
        if t < 0 or d > ink.shape[0] or not 0.72 * h < d - t < 1.6 * h:
            return
        cols = np.flatnonzero(mask[t:d, left:u].sum(axis=0) > 0) + left
        if cols.min() < 2 or cols.max() + 3 > ink.shape[1]:
            return None
        out.append((cols.min() - 2, t, cols.max() + 3, d))
    return ink, out


def straighten(a):
    # Align columns by the slopes that concentrate ink on the baselines.
    y, x = np.where(a > 0.15)
    if len(y) < 10 or np.ptp(y) < 2:
        return a
    dx = x - x.mean()

    def angle(proj, offset):
        def variance(slope):
            bins = np.rint(proj - slope * offset).astype(np.int32)
            return np.sum(np.bincount(bins - bins.min()) ** 2)

        return max(np.arange(-0.32, 0.321, 0.01), key=variance)

    slope = angle(y, dx)
    ybins = np.array_split(np.argsort(y), 5)
    centres = np.array([np.median(x[row]) for row in ybins])
    drift = np.polyfit([np.mean(y[row]) for row in ybins], centres, 1)[0]
    drift = np.clip(drift, -0.25, 0.25)
    trans = np.float32([[1, -drift, 0], [-slope, 1, 0]])
    dots = trans[:, :2] @ np.array([x, y])
    trans[:, 2] = 2 - dots.min(axis=1)
    return cv.warpAffine(
        a, trans, tuple((np.ptp(dots, axis=1) + 5).astype(int)), flags=cv.INTER_CUBIC
    ).clip(0, 1)


def aligned(real, studio):
    """Experimental three-column print transfer. Never called by the service."""
    a = columns(real)
    b = columns(studio)
    if a is None or b is None:
        return studio
    source, src = a
    target, dst = b
    result = studio.copy()
    weights = (cv.dilate(target, np.ones((5, 5), np.uint8)) < 0.04).astype(np.float32)
    weights *= studio[:, :, 3] > 220

    def blur(matrix):
        return cv.boxFilter(matrix, -1, (39, 39))

    cloth = blur(studio[:, :, :3] * weights[:, :, None]) / np.maximum(
        0.05, blur(weights)[:, :, None]
    )
    for (left, t, r, d), (x, y, u, v) in zip(src, dst):
        if r - left < 0.80 * (u - x) or d - t < 0.75 * (v - y):
            return studio
        if studio[y:v, x:u, 3].min() < 220:
            return studio
        region = source[t:d, left:r]
        ink = cv.resize(straighten(region), (u - x, v - y), interpolation=cv.INTER_AREA)
        if not 0.48 < ink.mean() / max(target[y:v, x:u].mean(), 0.001) < 2:
            return studio
        base = np.where(
            weights[y:v, x:u, None] < 0.5, cloth[y:v, x:u], studio[y:v, x:u, :3]
        )
        result[y:v, x:u, :3] = np.rint(
            base * (1 - ink[:, :, None]) + 18 * ink[:, :, None]
        ).clip(0, 255)
    return result


def frame(im, side, native=False, centre=(0.5, 0.5)):
    h, w = im.shape[:2]
    s = 1 if native else side / max(h, w)
    if s != 1:
        im = cv.resize(im, (round(w * s), round(h * s)), interpolation=cv.INTER_AREA)
    h, w = im.shape[:2]
    x, y = round(w * centre[0] - side / 2), round(h * centre[1] - side / 2)
    tile = np.full((side, side, 3), 205, np.uint8)
    part = im[max(y, 0) : y + side, max(x, 0) : x + side]
    bgr = part[:, :, :3]
    if part.shape[2] == 4:
        alpha = part[:, :, 3:] / 255
        bgr = bgr * alpha + 205 * (1 - alpha)
    j, k = max(-y, 0), max(-x, 0)
    tile[j : j + part.shape[0], k : k + part.shape[1]] = bgr
    return tile


def load(folder, i):
    path = folder / (i + "-final.png")
    if not path.exists():
        path = folder / (i + ".png")
    if not path.exists():
        return None
    image = cv.imread(str(path), -1)
    if image is None or image.ndim != 3 or image.shape[2] != 4:
        raise ValueError(f"Expected RGBA image at {path}")
    return image


def main(dataset, run, only, out, cutouts, compare, relight, columns):
    root = ROOT / dataset
    folder = root / run
    out = ROOT / "mac-study" / (out or dataset + "-v4-" + folder.name)
    out.mkdir(exist_ok=False, parents=True)
    experiments = (None,) if compare else (relit,) if relight else (muted, panel, table)
    if columns:
        experiments = (aligned,)
    count = 0
    results, key, colour = {}, {}, {}
    for orig in sorted((root / "orig").glob("*.jpg")):
        i = orig.stem
        if only and i not in only:
            continue
        before = load(folder, i)
        if before is None:
            continue
        rgb = cv.imread(str(orig))
        if compare:
            paired = load(compare, i)
            if paired is None:
                continue
        elif cutouts:
            real = load(cutouts, i)
            if real is None:
                raise FileNotFoundError(f"Missing cutout for {i}")
        else:
            mask = cv.imread(str(root / "matte" / (i + ".png")), 0)
            if mask is None:
                raise FileNotFoundError(f"Missing matte for {i}")
            real = np.dstack((rgb, cv.resize(mask, rgb.shape[1::-1])))
        count += 1
        for fn in experiments:
            label = (fn.__name__ if fn else "run") + "-" + i
            start = time.perf_counter()
            after = fn(real, before) if fn else paired
            ms = (time.perf_counter() - start) * 1000
            changed = not np.array_equal(before, after)
            results[label] = [round(ms, 2), changed]
            if not changed:
                continue
            if not compare:
                base = real if relight else before
                assert np.array_equal(base[:, :, 3], after[:, :, 3])
            if fn is muted:
                colour[i] = measure_colour(real, before, after)
            swap = secrets.randbits(1)
            key[label] = "A" if swap else "B"
            pair = [after, before] if swap else [before, after]
            images = [rgb, *pair]
            top = np.hstack([frame(im, 384) for im in images])
            detail = np.hstack([frame(im, 384, True) for im in images])
            cv.imwrite(str(out / (label + ".png")), np.vstack((top, detail)))
            cv.imwrite(str(out / (label + "-candidate.png")), after)
    if colour:
        (out / "colour.json").write_text(json.dumps(colour, indent=2))
    (out / "key.json").write_text(json.dumps(key))
    (out / "results.json").write_text(json.dumps(results, indent=1))
    print(out, count, list(key))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("dataset")
    parser.add_argument("run")
    parser.add_argument("only", nargs="*")
    parser.add_argument("--out")
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--cutouts", type=Path)
    mode.add_argument("--compare", type=Path)
    parser.add_argument("--relight", action="store_true")
    parser.add_argument("--columns", action="store_true")
    args = parser.parse_args()
    if sum(map(bool, (args.relight, args.compare, args.columns))) > 1:
        parser.error("choose only one of --relight, --columns or --compare")
    main(**vars(args))
