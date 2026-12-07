"""Cuts out a run's studio photos (<id>-studio.png) exactly as the app does: the vision service's studio
check (POST /v1/catalog/check, kind=studio) cuts the garment out of the studio grey with its studio matte
and matches its colour to the real garment (the user's photo cut out, as the import does). This is the
image the app shows, so runs are judged after the same post-processing.

    python3 services/imagegen/bench/recut.py <run> [<run> ...]        # → <id>.png, + check.json
    RAW=1 python3 services/imagegen/bench/recut.py <run>             # without the colour match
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
from alta import ROOT  # noqa: E402
from wb import matte, vision_url  # noqa: E402


def multipart(fields: dict[str, bytes | str]) -> tuple[bytes, str]:
    b = uuid.uuid4().hex
    parts = []
    for k, v in fields.items():
        if isinstance(v, bytes):
            parts.append(f'--{b}\r\nContent-Disposition: form-data; name="{k}"; filename="{k}.png"\r\nContent-Type: image/png\r\n\r\n'.encode() + v + b"\r\n")
        else:
            parts.append(f'--{b}\r\nContent-Disposition: form-data; name="{k}"\r\n\r\n{v}\r\n'.encode())
    return b"".join(parts) + f"--{b}--\r\n".encode(), f"multipart/form-data; boundary={b}"


def user_cutout(cid: str) -> bytes:
    """The user's photo cut out (RGBA), the reference the import's check compares against."""
    rgb = np.asarray(ImageOps.exif_transpose(Image.open(os.path.join(ROOT, "orig", f"{cid}.jpg"))).convert("RGB"))
    a = (matte(cid) * 255).astype(np.uint8)
    if a.shape != rgb.shape[:2]:
        a = np.asarray(Image.fromarray(a).resize((rgb.shape[1], rgb.shape[0])))
    buf = io.BytesIO()
    Image.fromarray(np.dstack([rgb, a]), "RGBA").save(buf, "PNG")
    return buf.getvalue()


def main(runs: list[str]) -> None:
    raw = os.environ.get("RAW") == "1"
    url = vision_url()
    for run in runs:
        d = os.path.join(ROOT, "runs", run)
        report = {}
        for f in sorted(os.listdir(d)):
            if not f.endswith("-studio.png"):
                continue
            cid = f[: -len("-studio.png")]
            fields: dict[str, bytes | str] = {"reference": user_cutout(cid), "candidate": open(os.path.join(d, f), "rb").read(), "kind": "studio", "extra_check": "false"}
            if raw:
                fields["colour_fix"] = "false"
            body, ctype = multipart(fields)
            req = urllib.request.Request(url + "/v1/catalog/check", data=body, headers={"content-type": ctype})
            out = json.loads(urllib.request.urlopen(req, timeout=600).read())
            png = out.get("cutout_png_base64")
            if png:
                open(os.path.join(d, f"{cid}.png"), "wb").write(base64.b64decode(png))
            report[cid] = {k: out.get(k) for k in ("passed",)} | {"presentation": out.get("presentation", {}).get("codes"), "fidelity": out.get("fidelity", {}).get("codes")}
            print(run, cid, report[cid])
        json.dump(report, open(os.path.join(d, "check.json"), "w"), indent=1)


if __name__ == "__main__":
    main(sys.argv[1:])
