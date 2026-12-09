"""Subject masks from Apple Vision (VNGenerateForegroundInstanceMaskRequest) for studio photos.

A small Swift helper (services/vision/macos/subject-mask, built with `swiftc -O subject-mask.swift -o
subject-mask`) runs on the Neural Engine with the operating system's own model: ~0.06-0.08 s per studio
photo on an M2 Max (~0.7 s with `refine`) against 4-7 s for BiRefNet-lite on the CPU, and no third-party
weights (so no training data licence question). It is kept running and fed one image path per line.

Off by default (VISION_STUDIO_MATTE_APPLE): the mask is coarse, so light garments get stair-stepped grey
edges and white parts can still be lost (docs/evidence/alta-benchmark-2026-12.md).

Apple's mask is not used when it misses part of the item: on a studio photo the background is a smooth
light grey, so whatever is neither background (connected to the border with the border's colour) nor in
the mask, yet touches the mask, is garment that was left out (the white toe of a sneaker on light grey).
Then the caller falls back to its own matting model.
"""

from __future__ import annotations

import os
import shutil
import subprocess
import sys
import tempfile
import threading

import numpy as np
from PIL import Image
from scipy import ndimage

HELPER = os.path.join(os.path.dirname(__file__), "..", "..", "macos", "subject-mask")
# Garment pixels the mask left out, as a share of the mask's area, above which the mask is not trusted.
MAX_MISSED = 0.01
_lock = threading.Lock()
_proc: subprocess.Popen[str] | None = None


_built = False


def available() -> bool:
    """The helper is ready, building it once from its Swift source on a Mac that has swiftc."""
    global _built
    if os.path.isfile(HELPER) and os.access(HELPER, os.X_OK):
        return True
    source = HELPER + ".swift"
    if _built or sys.platform != "darwin" or not os.path.isfile(source) or not shutil.which("swiftc"):
        return False
    _built = True  # one attempt per process
    subprocess.run(["swiftc", "-O", source, "-o", HELPER], capture_output=True, timeout=300, check=False)
    return os.path.isfile(HELPER) and os.access(HELPER, os.X_OK)


def _helper() -> subprocess.Popen[str]:
    global _proc
    if _proc is None or _proc.poll() is not None:
        _proc = subprocess.Popen([HELPER], stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, text=True, bufsize=1)
    return _proc


def subject_mask(image: Image.Image) -> np.ndarray | None:
    """Apple Vision's subject mask (0-1, the image's size), or None if the helper is missing or fails."""
    if not available():
        return None
    with tempfile.TemporaryDirectory() as tmp, _lock:
        path = os.path.join(tmp, "studio.png")
        image.convert("RGB").save(path)
        try:
            proc = _helper()
            assert proc.stdin and proc.stdout
            proc.stdin.write(path + "\n")
            proc.stdin.flush()
            answer = proc.stdout.readline().strip()
        except (OSError, AssertionError):
            return None
        if not answer.startswith("ok") or not os.path.exists(path + ".mask.png"):
            return None
        mask = Image.open(path + ".mask.png").convert("L")
        if mask.size != image.size:
            mask = mask.resize(image.size, Image.Resampling.BILINEAR)
        return np.asarray(mask, dtype=np.float32) / 255.0


def background(rgb: np.ndarray, tolerance: float = 18.0) -> np.ndarray:
    """The studio background: pixels close to the border's median colour and connected to the border
    (the tolerance takes the studio grey's gentle light falloff)."""
    border = np.concatenate([rgb[:4].reshape(-1, 3), rgb[-4:].reshape(-1, 3), rgb[:, :4].reshape(-1, 3), rgb[:, -4:].reshape(-1, 3)])
    ref = np.median(border, axis=0)
    close = np.abs(rgb.astype(np.int16) - ref.astype(np.int16)).max(axis=2) <= tolerance
    labels, _ = ndimage.label(close)
    edge = np.unique(np.concatenate([labels[0], labels[-1], labels[:, 0], labels[:, -1]]))
    return np.isin(labels, edge[edge > 0])


# How much lighter than the studio grey a left-out region must be to count as garment: Apple's model leaves
# out white parts on light grey (a sneaker's white toe), while shadows and the grey's falloff are darker.
LIGHTER = 14.0


def missed_share(rgb: np.ndarray, mask: np.ndarray) -> float:
    """Share (of the mask's area) of clearly lighter-than-background pixels next to the mask that it left out."""
    inside = mask > 0.5
    if inside.sum() < 100:
        return 1.0
    lum = rgb.astype(np.float32).mean(axis=2)
    bg = background(rgb)
    bg_l = float(np.median(lum[bg])) if bg.any() else float(np.median(lum))
    # Only what touches the item (within ~2 % of the image): a stray speck in a corner is not garment.
    near = ndimage.binary_dilation(inside, iterations=max(3, int(0.02 * max(rgb.shape[:2]))))
    left_out = ~inside & near & (lum > bg_l + LIGHTER)
    labels, n = ndimage.label(left_out)
    if n == 0:
        return 0.0
    sizes = ndimage.sum(np.ones_like(labels), labels, index=np.arange(1, n + 1))
    big = sizes[sizes >= max(50, 0.001 * inside.sum())].sum()
    return float(big / inside.sum())


def trusted_mask(image: Image.Image) -> tuple[np.ndarray | None, dict[str, float]]:
    """Apple's mask when it holds the whole item; otherwise None (with why, for the timings report)."""
    mask = subject_mask(image)
    if mask is None:
        return None, {"apple": 0.0}
    rgb = np.asarray(image.convert("RGB"))
    mask = refine(rgb, mask)
    missed = missed_share(rgb, mask)
    return (mask if missed <= MAX_MISSED else None), {"apple": 1.0, "apple_missed": round(missed, 4)}


# Colour distance (max over channels) from the studio grey at which an edge pixel is fully garment.
EDGE_FULL = 16.0
# Below this distance a region inside the mask is the background itself.
BG_ALIKE = 7.0


def refine(rgb: np.ndarray, mask: np.ndarray) -> np.ndarray:
    """Apple's mask fitted to the studio photo: its edge drawn from each pixel's distance to the grey
    background (it sat a pixel or two outside the garment and left a light rim), and enclosed gaps filled
    only when they are not background (a white print inside a dark tee, not the gap between arm and body)."""
    inside = mask > 0.5
    k = max(2, int(0.003 * max(rgb.shape[:2])))
    # The background's colour around each point: the studio grey lightens towards the garment (211 at the
    # photo's border, 220-224 beside a sleeve), so it is averaged locally over background pixels only.
    bg = ~ndimage.binary_dilation(inside, iterations=3 * k)
    sigma = max(6.0, 0.015 * max(rgb.shape[:2]))
    weight = ndimage.gaussian_filter(bg.astype(np.float32), sigma)
    local = np.stack([ndimage.gaussian_filter(rgb[..., c].astype(np.float32) * bg, sigma) for c in range(3)], axis=2)
    border = np.concatenate([rgb[:4].reshape(-1, 3), rgb[-4:].reshape(-1, 3), rgb[:, :4].reshape(-1, 3), rgb[:, -4:].reshape(-1, 3)]).astype(np.float32)
    local = np.where(weight[..., None] > 1e-3, local / np.maximum(weight[..., None], 1e-3), np.median(border, axis=0))
    dist = np.abs(rgb.astype(np.float32) - local).max(axis=2)
    # And the garment's own colour near the edge, from pixels safely inside it.
    core = ndimage.binary_erosion(inside, iterations=2 * k)
    wcore = ndimage.gaussian_filter(core.astype(np.float32), sigma)
    fg = np.stack([ndimage.gaussian_filter(rgb[..., c].astype(np.float32) * core, sigma) for c in range(3)], axis=2)
    fg = np.where(wcore[..., None] > 1e-3, fg / np.maximum(wcore[..., None], 1e-3), rgb.astype(np.float32))
    holes, n = ndimage.label(ndimage.binary_fill_holes(inside) & ~inside)
    if n:
        means = ndimage.mean(dist, holes, index=np.arange(1, n + 1))
        keep = np.flatnonzero(means > EDGE_FULL) + 1
        inside = inside | np.isin(holes, keep)
    # Background Apple's mask took in (the gap between an arm and the body): background-coloured pixels
    # inside it that connect to the photo's border through background-coloured pixels. An enclosed region of
    # that colour is the garment's own (the inside of a white tee's neck) and stays.
    alike, m = ndimage.label(dist < BG_ALIKE)
    if m:
        edge = np.unique(np.concatenate([alike[0], alike[-1], alike[:, 0], alike[:, -1]]))
        outside = np.isin(alike, edge[edge > 0])
        gaps, g = ndimage.label(inside & outside)
        if g:
            sizes = ndimage.sum(np.ones_like(gaps), gaps, index=np.arange(1, g + 1))
            drop = np.flatnonzero(sizes >= max(200, 0.002 * inside.sum())) + 1
            inside = inside & ~ndimage.binary_dilation(np.isin(gaps, drop), iterations=1)
    # The edge band: a few pixels either side of the outline.
    band = ndimage.binary_dilation(inside, iterations=k) & ~ndimage.binary_erosion(inside, iterations=k)
    alpha = inside.astype(np.float32)
    # Known-background matting on the band: how far each pixel sits from the local background towards the
    # local garment colour (a pixel half grey, half garment is half opaque); where the two colours are too
    # close to tell apart (a white tee on light grey) the distance rule decides.
    p, b, f = rgb.astype(np.float32)[band], local[band], fg[band]
    d = f - b
    denom = (d * d).sum(axis=1)
    proj = np.clip(((p - b) * d).sum(axis=1) / np.maximum(denom, 1e-3), 0.0, 1.0)
    by_dist = np.clip((dist[band] - 4.0) / (EDGE_FULL - 4.0), 0.0, 1.0)
    alpha[band] = np.where(denom > 30.0**2, proj, by_dist)
    return alpha
