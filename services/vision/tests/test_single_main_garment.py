"""Single mode on a worn photo: the main garment is chosen from every detector box (2026-12-09).

The detector scored a beanie above the trench coat under it, and the pale-blue shirt under a cardigan
(boxed as a "scarf") above the cardigan; only its two surest boxes were kept, so the coat and the
cardigan were never compared and the import cut out the beanie or the shirt.
"""

from __future__ import annotations

import numpy as np
import pytest

from app.config import Settings
from app.models.base import Detection
from app.models.stub_backend import StubBackend
from app.pipeline import analyze as A

from .conftest import png_bytes

W, H = 480, 640
COAT = (0.15, 0.30, 0.85, 1.00)
SHIRT = (0.40, 0.30, 0.60, 0.65)  # the layer under it, inside the coat
HAT = (0.35, 0.02, 0.65, 0.18)
GLASSES = (0.42, 0.20, 0.58, 0.24)


def _px(box: tuple[float, float, float, float]) -> tuple[float, float, float, float]:
    return (box[0] * W, box[1] * H, box[2] * W, box[3] * H)


class WornBackend(StubBackend):
    """The stub's pixels, with the detector's answer on the real photo: the coat scored lowest."""

    def detect(self, image, queries, threshold, *, short_side=None):
        return [
            Detection(box=_px(HAT), score=0.53, label="hat cap"),
            Detection(box=_px(SHIRT), score=0.43, label="scarf"),
            Detection(box=_px(GLASSES), score=0.42, label="sunglasses"),
            Detection(box=_px(COAT), score=0.39, label="sweater jacket coat jumpsuit"),
        ]


def _worn_photo() -> bytes:
    arr = np.full((H, W, 3), 235, np.uint8)
    colours = {COAT: (190, 160, 120), SHIRT: (180, 205, 230), HAT: (25, 25, 25)}
    for box, colour in {**colours, GLASSES: (10, 10, 10)}.items():
        x0, y0, x1, y1 = (int(v) for v in _px(box))
        arr[y0:y1, x0:x1] = colour
    return png_bytes(arr)


@pytest.fixture
def worn_scene(monkeypatch):
    real = A._scene
    def worn(backend, settings, region):
        return "worn", 0.95, real(backend, settings, region)[2]

    monkeypatch.setattr(A, "_scene", worn)


def test_single_mode_cuts_out_the_coat_not_the_hat_or_the_layer_under_it(worn_scene):
    out = A.analyze_image(
        _worn_photo(), mode="single", max_items=1, backend=WornBackend(), settings=Settings()
    )
    assert len(out["items"]) == 1
    x0, y0, x1, y1 = out["items"][0]["bbox"]
    assert (x0, y0, x1, y1) == pytest.approx(COAT, abs=0.02)


def test_multi_mode_still_keeps_its_own_limit(worn_scene):
    out = A.analyze_image(
        _worn_photo(), mode="multi", max_items=1, backend=WornBackend(), settings=Settings()
    )
    assert len(out["items"]) == 1
