"""Experiment C1: lettering copied from the user's photo onto the generated studio photo.

klein redraws small lettering approximately ("Workflow" → "Wcrkflow"). Where the OCR reads a line of
text confidently in the original photo AND finds the same line (fuzzily) in the generated one, the
generated strokes are erased (inpainted with the fabric around them) and the original strokes are drawn
in their place: same glyphs, scaled to the generated line's height, their colour relit like the fabric
(the generated photo is lit as a studio photo, the original is not).

    python3 services/imagegen/bench/transfer.py <run> [<id> ...]   # writes runs/<run>+tx/<id>.png

Library use: transfer_text(original_rgb, studio_rgba, vision_url) -> (rgba, report).
"""

import base64
import difflib
import io
import json
import os
import sys
import urllib.request
import uuid

import cv2
import numpy as np
from PIL import Image, ImageOps

sys.path.insert(0, os.path.dirname(__file__))
import colours  # noqa: E402

MIN_CONF = 0.6
MIN_SIMILARITY = 0.5


def ocr(png_or_jpg: bytes, url: str) -> list[dict]:
    b = uuid.uuid4().hex
    body = (f'--{b}\r\nContent-Disposition: form-data; name="file"; filename="p"\r\nContent-Type: application/octet-stream\r\n\r\n').encode() + png_or_jpg + f"\r\n--{b}--\r\n".encode()
    req = urllib.request.Request(url + "/v1/ocr", data=body, headers={"content-type": f"multipart/form-data; boundary={b}"})
    return json.loads(urllib.request.urlopen(req, timeout=300).read()).get("lines", [])


def _px(box: list[float], w: int, h: int, grow: float = 0.0) -> tuple[int, int, int, int]:
    x0, y0, x1, y1 = box
    gx, gy = (x1 - x0) * grow, (y1 - y0) * grow
    return max(0, int((x0 - gx) * w)), max(0, int((y0 - gy) * h)), min(w, int(round((x1 + gx) * w))), min(h, int(round((y1 + gy) * h)))


def ink_mask(patch: np.ndarray) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """Text strokes in a patch of fabric: the pixels far (in CIELAB) from the fabric's colour, the fabric
    being the patch's dominant colour. Returns (mask 0/1, fabric Lab, ink Lab)."""
    lab = colours.rgb_to_lab(patch.reshape(-1, 3).astype(np.float64)).reshape(patch.shape)
    fabric = np.median(lab.reshape(-1, 3), 0)
    dist = np.sqrt(((lab - fabric) ** 2).sum(-1))
    d8 = np.clip(dist * 3, 0, 255).astype(np.uint8)
    t, _ = cv2.threshold(d8, 0, 255, cv2.THRESH_BINARY + cv2.THRESH_OTSU)
    m = (d8 > max(t, 30)).astype(np.uint8)
    if m.mean() > 0.6 or m.sum() < 8:  # not text on fabric
        return np.zeros_like(m), fabric, fabric
    ink = np.median(lab[m > 0], 0)
    return m, fabric, ink


def transfer_text(original: np.ndarray, studio: np.ndarray, vision_url: str) -> tuple[np.ndarray, list[dict]]:
    """original: HxWx3 uint8; studio: HxWx3 or HxWx4 uint8 (a cutout keeps its alpha)."""
    report: list[dict] = []
    has_alpha = studio.shape[2] == 4
    rgb = studio[..., :3].copy()
    enc = lambda a: cv2.imencode(".png", cv2.cvtColor(a, cv2.COLOR_RGB2BGR))[1].tobytes()  # noqa: E731
    o_lines = [l for l in ocr(enc(original), vision_url) if l.get("confidence", 0) >= MIN_CONF and len(l.get("text", "").strip()) >= 3 and l.get("bbox")]
    if not o_lines:
        return studio, report
    # The cutout is read on a plain light background (its transparent pixels carry no colour).
    shown = rgb if not has_alpha else (rgb * (studio[..., 3:] / 255.0) + 236 * (1 - studio[..., 3:] / 255.0)).astype(np.uint8)
    g_lines = [l for l in ocr(enc(shown), vision_url) if l.get("bbox")]
    H, W = rgb.shape[:2]
    oh, ow = original.shape[:2]
    for ol in o_lines:
        text = ol["text"].strip()
        best, score = None, 0.0
        for gl in g_lines:
            s = difflib.SequenceMatcher(None, text.lower(), gl["text"].strip().lower()).ratio()
            if s > score:
                best, score = gl, s
        if not best or score < MIN_SIMILARITY:
            report.append({"text": text, "status": "not found in the studio photo", "similarity": round(score, 2)})
            continue
        # The original's strokes and the generated line's box.
        ox0, oy0, ox1, oy1 = _px(ol["bbox"], ow, oh, 0.12)
        gx0, gy0, gx1, gy1 = _px(best["bbox"], W, H, 0.12)
        o_patch = original[oy0:oy1, ox0:ox1]
        g_patch = rgb[gy0:gy1, gx0:gx1]
        if o_patch.size == 0 or g_patch.size == 0:
            continue
        o_mask, o_fabric, o_ink = ink_mask(o_patch)
        g_mask, g_fabric, _ = ink_mask(g_patch)
        if o_mask.sum() < 8:
            report.append({"text": text, "status": "no strokes found in the original"})
            continue
        # Same height as the generated line, the original's own proportions, centred on it.
        th = gy1 - gy0
        tw = max(4, int(round(o_patch.shape[1] * th / o_patch.shape[0])))
        cx = (gx0 + gx1) // 2
        tx0 = max(0, cx - tw // 2)
        tx1 = min(W, tx0 + tw)
        tw = tx1 - tx0
        mask_t = cv2.resize(o_mask.astype(np.float32), (tw, th), interpolation=cv2.INTER_AREA)
        mask_t = cv2.GaussianBlur(mask_t, (0, 0), 0.6).clip(0, 1)
        # Erase the generated strokes in the union of both lines' areas.
        erase = np.zeros((H, W), np.uint8)
        erase[gy0:gy1, gx0:gx1] = cv2.dilate(g_mask, np.ones((3, 3), np.uint8)) * 255
        erase[gy0:gy1, tx0:tx1] = np.maximum(erase[gy0:gy1, tx0:tx1], (mask_t > 0.2).astype(np.uint8) * 255)
        clean = cv2.inpaint(rgb, erase, 3, cv2.INPAINT_TELEA)
        # The original ink, relit like the fabric (CIELAB offset from the original fabric to the generated one).
        ink = np.clip(o_ink + (g_fabric - o_fabric), [0, -128, -128], [100, 127, 127])
        ink_rgb = colours.lab_to_rgb(ink[None])[0].clip(0, 255)
        region = clean[gy0:gy1, tx0:tx1].astype(np.float64)
        a = mask_t[..., None]
        clean[gy0:gy1, tx0:tx1] = (region * (1 - a) + ink_rgb * a).round().astype(np.uint8)
        rgb = clean
        report.append({"text": text, "status": "copied", "studioText": best["text"], "similarity": round(score, 2)})
    out = np.dstack([rgb, studio[..., 3]]) if has_alpha else rgb
    return out, report


def vision_url() -> str:
    env = os.path.join(os.path.dirname(__file__), "..", "..", "..", ".env")
    for line in open(env):
        if line.startswith("VISION_SERVICE_URL="):
            return line.split("=", 1)[1].strip()
    return "http://127.0.0.1:8001"


if __name__ == "__main__":
    from alta import ROOT, items

    run, *ids = sys.argv[1:]
    ids = ids or [it["id"] for it in items()]
    out_dir = os.path.join(ROOT, "runs", f"{run}+tx")
    os.makedirs(out_dir, exist_ok=True)
    url = vision_url()
    log = {}
    for cid in ids:
        src = os.path.join(ROOT, "runs", run, f"{cid}-final.png")
        if not os.path.exists(src):
            src = os.path.join(ROOT, "runs", run, f"{cid}.png")
        if not os.path.exists(src):
            continue
        original = np.asarray(ImageOps.exif_transpose(Image.open(os.path.join(ROOT, "orig", f"{cid}.jpg"))).convert("RGB"))
        studio = np.asarray(Image.open(src).convert("RGBA"))
        out, rep = transfer_text(original, studio, url)
        Image.fromarray(out).save(os.path.join(out_dir, f"{cid}.png"))
        log[cid] = rep
        print(cid, rep)
    json.dump(log, open(os.path.join(out_dir, "transfer.json"), "w"), indent=1)
