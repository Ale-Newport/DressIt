"""Comparisons against the ALTA benchmark (29 home photos and ALTA's results, extracted from the owner's
PDF into bench-data/alta29/, which is never committed: personal photos and third-party results).

    python3 services/imagegen/bench/alta.py sheet  <run> [<run> ...]   # Original | ALTA | each run, per case
    python3 services/imagegen/bench/alta.py blind  <run>               # blind A/B pairs ALTA vs a run, + key.json
    python3 services/imagegen/bench/alta.py pair   <runA> <runB> [px]   # blind A/B pairs between two runs ("alta" allowed)
    python3 services/imagegen/bench/alta.py frame  <png> <out>         # one cutout framed as ALTA frames them

A run is a folder of bench-data/alta29/runs/ holding <id>-final.png cutouts (latency-e2e.ts output) or
<id>.png images. ALTA's outputs are 337x337 cutouts filling the width on a flat #565656 grey; DressIt's
are framed the same way (and, for blind pairs, at the same 337 px) so a judge cannot tell them apart by
format.
"""

import json
import os
import random
import sys

from PIL import Image, ImageDraw, ImageFont, ImageOps

ROOT = os.path.join(os.path.dirname(__file__), "..", "..", "..", "bench-data", "alta29")
ROOT = os.path.abspath(ROOT)
BG = (86, 86, 86)


def font(size: int):
    try:
        return ImageFont.truetype("/System/Library/Fonts/Helvetica.ttc", size)
    except OSError:
        return ImageFont.load_default()


def run_image(run: str, cid: str) -> str | None:
    for name in (f"{cid}-final.png", f"{cid}.png"):
        p = os.path.join(ROOT, "runs", run, name)
        if os.path.exists(p):
            return p
    return None


def framed(path: str, side: int) -> Image.Image:
    """A cutout (or an image on a light studio background) fitted into a square on ALTA's grey, edge to edge."""
    im = ImageOps.exif_transpose(Image.open(path))
    if im.mode in ("RGBA", "LA", "P"):
        im = im.convert("RGBA")
        alpha = im.split()[-1]
        box = alpha.point(lambda v: 255 if v > 16 else 0).getbbox()
        if box:
            im = im.crop(box)
    else:
        im = im.convert("RGBA")
    im.thumbnail((side, side), Image.LANCZOS)
    s = side / max(im.width, im.height)
    if s > 1:
        im = im.resize((round(im.width * s), round(im.height * s)), Image.LANCZOS)
    out = Image.new("RGB", (side, side), BG)
    out.paste(im, ((side - im.width) // 2, (side - im.height) // 2), im)
    return out


def items() -> list[dict]:
    return json.load(open(os.path.join(ROOT, "items.json")))


def sheet(runs: list[str]) -> None:
    side = 420
    f, fs = font(22), font(18)
    os.makedirs(os.path.join(ROOT, "sheets"), exist_ok=True)
    rows = []
    for it in items():
        cid = it["id"]
        tiles = [("Original", ImageOps.exif_transpose(Image.open(os.path.join(ROOT, "orig", f"{cid}.jpg"))).convert("RGB"))]
        tiles.append(("ALTA (337 px)", framed(os.path.join(ROOT, "alta", f"{cid}.png"), side)))
        for r in runs:
            p = run_image(r, cid)
            tiles.append((r, framed(p, side) if p else Image.new("RGB", (side, side), (200, 60, 60))))
        tiles = [(lab, t.resize((round(t.width * side / t.height), side), Image.LANCZOS)) for lab, t in tiles]
        w = sum(t.width + 8 for _, t in tiles) + 8
        row = Image.new("RGB", (w, side + 64), "white")
        d = ImageDraw.Draw(row)
        d.text((8, 6), f"{cid} · {it['name']}" + (f" · {it['brand']}" if it.get("brand") else ""), fill="black", font=f)
        x = 8
        for lab, t in tiles:
            row.paste(t, (x, 56))
            d.text((x + 4, 34), lab, fill=(80, 80, 80), font=fs)
            x += t.width + 8
        row.save(os.path.join(ROOT, "sheets", f"{cid}-{'+'.join(runs)}.jpg"), quality=88)
        rows.append(row)
    # Contact sheets of 6 cases each.
    for k in range(0, len(rows), 6):
        part = rows[k : k + 6]
        W = max(r.width for r in part)
        out = Image.new("RGB", (W, sum(r.height for r in part)), "white")
        y = 0
        for r in part:
            out.paste(r, (0, y))
            y += r.height
        out.save(os.path.join(ROOT, "sheets", f"contact-{k // 6 + 1}-{'+'.join(runs)}.jpg"), quality=85)
    print(f"{len(rows)} cases → {os.path.join(ROOT, 'sheets')}")


def blind(run: str, seed: int = 29) -> None:
    rnd = random.Random(f"{seed}-{run}")
    out_dir = os.path.join(ROOT, "blind", run)
    os.makedirs(out_dir, exist_ok=True)
    key = {}
    for it in items():
        cid = it["id"]
        p = run_image(run, cid)
        if not p:
            continue
        a = framed(os.path.join(ROOT, "alta", f"{cid}.png"), 337)
        b = framed(p, 337)
        left_is_alta = rnd.random() < 0.5
        key[cid] = {"A": "alta" if left_is_alta else run, "B": run if left_is_alta else "alta"}
        (a if left_is_alta else b).save(os.path.join(out_dir, f"{cid}-A.png"))
        (b if left_is_alta else a).save(os.path.join(out_dir, f"{cid}-B.png"))
    json.dump(key, open(os.path.join(out_dir, "key.json"), "w"), indent=1)
    print(f"{len(key)} blind pairs → {out_dir}")


def pair(run_a: str, run_b: str, side: int = 640, seed: int = 29) -> None:
    """Blind A/B pairs between two of our runs (or "alta"), at the same size on the same grey, + key.json."""
    rnd = random.Random(f"{seed}-{run_a}-{run_b}")
    out_dir = os.path.join(ROOT, "blind", f"{run_a}__vs__{run_b}")
    os.makedirs(out_dir, exist_ok=True)
    key = {}

    def path(run: str, cid: str) -> str | None:
        return os.path.join(ROOT, "alta", f"{cid}.png") if run == "alta" else run_image(run, cid)

    for it in items():
        cid = it["id"]
        pa, pb = path(run_a, cid), path(run_b, cid)
        if not pa or not pb:
            continue
        a, b = framed(pa, side), framed(pb, side)
        swap = rnd.random() < 0.5
        key[cid] = {"A": run_b if swap else run_a, "B": run_a if swap else run_b}
        (b if swap else a).save(os.path.join(out_dir, f"{cid}-A.png"))
        (a if swap else b).save(os.path.join(out_dir, f"{cid}-B.png"))
    json.dump(key, open(os.path.join(out_dir, "key.json"), "w"), indent=1)
    print(f"{len(key)} blind pairs → {out_dir}")


if __name__ == "__main__":
    cmd, *rest = sys.argv[1:]
    if cmd == "sheet":
        sheet(rest)
    elif cmd == "blind":
        blind(rest[0])
    elif cmd == "pair":
        pair(rest[0], rest[1], int(rest[2]) if len(rest) > 2 else 640)
    elif cmd == "frame":
        framed(rest[0], 1024).save(rest[1])
    else:
        raise SystemExit(__doc__)
