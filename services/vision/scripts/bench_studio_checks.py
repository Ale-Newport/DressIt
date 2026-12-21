"""Time the two Vision schedules on identical local files, alternating execution order.

Run from services/vision with cached weights and a JSON manifest. Each row has
"id", "reference" (RGBA PNG), "candidate" (studio input before matting) and
"category". Paths are relative to the manifest. No API or image generation.
"""

import argparse
import json
import os
import sys
import time
from dataclasses import replace
from pathlib import Path

from PIL import Image

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
os.environ.setdefault("HF_HUB_OFFLINE", "1")
os.environ.setdefault("VISION_DEVICE", "cpu")
os.environ.setdefault("OMP_NUM_THREADS", "4")

from app.config import get_settings  # noqa: E402
from app.models import get_backend  # noqa: E402
from app.pipeline.catalog_check import check_catalog_photo  # noqa: E402


def compare(manifest: Path):
    backend = get_backend()
    settings = get_settings()
    for n, row in enumerate(json.loads(manifest.read_text())):
        with Image.open(manifest.parent / row["reference"]) as im:
            reference = im.convert("RGBA")
        data = (manifest.parent / row["candidate"]).read_bytes()

        def run(parallel):
            start = time.perf_counter()
            result = check_catalog_photo(
                reference,
                data,
                kind="studio",
                category=row["category"],
                subcategory=row.get("subcategory"),
                partial=row.get("partial", False),
                laid_out=row.get("laid_out", False),
                backend=backend,
                settings=replace(settings, studio_parallel_checks=parallel),
            )
            elapsed = round(time.perf_counter() - start, 3)
            return elapsed, replace(result, timings=None)

        if n == 0:
            run(False)  # load the models and text prototypes before either measurement
        samples = {}
        for enabled in [True, False] if n % 2 else [False, True]:
            samples[enabled] = run(enabled)
        serial, old = samples[False]
        parallel, new = samples[True]
        if old != new:
            raise ValueError(f"{row['id']}: bytes or check results changed")
        print(
            json.dumps({"id": row["id"], "serial_s": serial, "parallel_s": parallel}),
            flush=True,
        )


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("manifest", type=Path)
    compare(parser.parse_args().manifest)
