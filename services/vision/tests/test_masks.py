"""Cutout-refinement mask logic on synthetic arrays (no models)."""

from __future__ import annotations

import numpy as np
import pytest

from app.models.base import Detection
from app.pipeline.analyze import Candidate, _layer
from app.pipeline.masks import (
    clean_mask,
    decontaminate_edges,
    keep_subject,
    make_cutout,
    region_view,
    support_removal,
    thin_border_structures,
)
from app.pipeline.refine import promote_head_forms, rank_proposals


def _box(shape, y0, y1, x0, x1):
    m = np.zeros(shape, bool)
    m[y0:y1, x0:x1] = True
    return m


# ------------------------------------------------------------ support removal
def test_support_removed_garment_kept():
    shape = (200, 200)
    garment = _box(shape, 60, 190, 40, 160)
    hook = _box(shape, 10, 62, 95, 105)  # hanger hook touching the garment's top edge
    fg = garment | hook
    remove = support_removal(
        fg, [garment, hook], np.array([0.01, 0.9]), min_prob=0.5, max_area=0.6
    )
    assert remove[20, 100] and remove[40, 100]
    # The garment pixels the hook region overlaps (rows 60–61) stay: the garment is the core.
    assert not remove[61, 100]
    assert not (remove & garment).any()


def test_low_probability_or_large_region_is_not_removed():
    shape = (100, 100)
    fg = _box(shape, 10, 90, 10, 90)
    part = _box(shape, 10, 30, 10, 90)
    assert not support_removal(
        fg, [part], np.array([0.4]), min_prob=0.5, max_area=0.6
    ).any()
    big = _box(shape, 10, 80, 10, 90)  # 87 % of the foreground: never a support
    assert not support_removal(
        fg, [big], np.array([0.99]), min_prob=0.5, max_area=0.6
    ).any()


def test_box_around_garment_and_support_does_not_protect_the_support():
    """A region "beanie + mannequin head" (recognised as a beanie) must not shield the head."""
    shape = (200, 120)
    hat = _box(shape, 10, 90, 20, 100)
    head = _box(shape, 90, 190, 30, 90)
    fg = hat | head
    both = hat | head
    remove = support_removal(
        fg, [hat, head, both], np.array([0.0, 0.8, 0.0]), min_prob=0.5, max_area=0.6
    )
    assert remove[150, 60] and not remove[50, 60]
    assert (remove == head).all()


def test_total_removal_guard():
    shape = (100, 100)
    fg = _box(shape, 0, 100, 0, 100)
    a = _box(shape, 0, 100, 0, 40)
    b = _box(shape, 0, 100, 40, 80)  # each 40 %, together 80 % > max_area
    assert not support_removal(
        fg, [a, b], np.array([0.9, 0.9]), min_prob=0.5, max_area=0.6
    ).any()


def test_head_form_promotion_only_at_the_bottom_under_a_hat():
    shape = (200, 120)
    hat = _box(shape, 10, 90, 20, 100)
    head = _box(shape, 90, 190, 30, 90)
    logo = _box(shape, 30, 50, 40, 60)
    fg = hat | head
    p = np.array([0.0, 0.3, 0.3])
    out = promote_head_forms(
        fg, [hat, head, logo], p, np.array([False, True, True]), min_prob=0.25, to=0.5
    )
    assert out[1] == 0.5  # the head form reaches the bottom and starts below the top
    assert out[2] == 0.3  # a form-looking logo on the hat itself is not promoted
    not_form = promote_head_forms(
        fg, [hat, head], p[:2], np.array([False, False]), min_prob=0.25, to=0.5
    )
    assert not_form[1] == 0.3


# ------------------------------------------------------ thin border structures
def test_clothesline_through_frame_removed_strap_kept():
    shape = (200, 300)
    garment = _box(shape, 50, 190, 100, 200)
    line = _box(
        shape, 60, 63, 0, 300
    )  # 3 px line across the frame, through the garment
    strap = np.zeros(
        shape, bool
    )  # thin handle loop above the garment, inside the photo
    strap[20:23, 120:180] = True
    strap[20:52, 120:123] = True
    strap[20:52, 177:180] = True
    fg = garment | line | strap
    thin = thin_border_structures(fg, radius=3)
    assert thin[61, 10] and thin[61, 290]  # the line outside the garment
    assert (
        not thin[21, 150] and not thin[40, 121]
    )  # the strap does not reach the border
    assert not thin[120, 150]  # the garment body


def test_thin_border_structures_noop_on_thick_object():
    fg = _box((100, 100), 0, 100, 30, 70)  # thick and touching the border
    assert not thin_border_structures(fg, radius=3).any()


# ------------------------------------------------------------- studio cutout
def _alpha(soft, *, solid):
    """make_cutout's alpha (0-1) over the whole frame, as the studio preview calls it."""
    h, w = soft.shape
    rgb = np.full((h, w, 3), 200, np.uint8)
    rgba = make_cutout(rgb, soft, clean_mask(soft, 0.5), (0, 0, w, h), padding=0.0, max_side=max(h, w), solid=solid)
    return np.asarray(rgba)[:, :, 3] / 255.0


def _studio_item():
    """A body with an unsure band and a dropped white stripe inside it (as BiRefNet-lite scores them)."""
    soft = np.zeros((240, 200), np.float32)
    soft[40:220, 20:180] = 1.0
    soft[40:220, 20] = 0.6  # the outer edge column: the matte's own soft edge
    soft[100:110, 40:160] = 0.6  # an unsure band (a pale print the matte half-believes)
    soft[150:190, 60:66] = 0.03  # a white side stripe the matte dropped: clean_mask fills it
    return soft


def test_studio_cutout_interior_is_opaque():
    soft = _studio_item()
    plain, solid = _alpha(soft, solid=False), _alpha(soft, solid=True)
    assert plain[105, 100] == pytest.approx(0.6, abs=0.01)  # the plain floor keeps the band half see-through
    assert plain[170, 63] == pytest.approx(0.5, abs=0.01)  # and the dropped stripe at 0.5
    assert solid[105, 100] == 1.0 and solid[170, 63] == 1.0
    assert solid[130, 100] == 1.0 and solid[0, 0] == 0.0


def test_studio_cutout_keeps_the_soft_outer_edge():
    solid = _alpha(_studio_item(), solid=True)
    assert solid[120, 20] == pytest.approx(0.6, abs=0.01)  # the edge pixel keeps the matte's value
    assert solid[120, 23] == 1.0  # three pixels in (images up to 720 px: a 3-px rim) it is opaque


def test_studio_cutout_leaves_openwork_alone():
    """Lace: many small holes the matte sees through. Solid they would all be studio grey."""
    soft = _studio_item()
    for y in range(60, 140, 8):
        for x in range(40, 160, 8):
            soft[y : y + 4, x : x + 4] = 0.05  # 150 holes of 16 px, each filled by clean_mask
    hard = clean_mask(soft, 0.5)
    assert hard[62, 42]
    solid = _alpha(soft, solid=True)
    assert solid[62, 42] == pytest.approx(0.5, abs=0.01) and solid[170, 63] == pytest.approx(0.5, abs=0.01)
    assert np.allclose(solid, _alpha(soft, solid=False))


def test_studio_cutout_off_keeps_the_plain_floor():
    soft = _studio_item()
    hard = clean_mask(soft, 0.5)
    expected = np.where(hard, np.maximum(soft, 0.5), 0.0)
    assert np.allclose(_alpha(soft, solid=False)[hard], expected[hard], atol=0.003)


# ---------------------------------------------------------------- edge colour
def test_decontamination_removes_background_halo():
    h, w = 64, 64
    yy, xx = np.mgrid[0:h, 0:w]
    dist = np.hypot(yy - 32, xx - 32)
    alpha = np.clip((20.0 - dist) / 3.0 + 0.5, 0.0, 1.0)  # soft-edged disc
    red, white = np.array([200, 20, 20.0]), np.array([255, 255, 255.0])
    observed = (
        alpha[..., None] * red + (1 - alpha[..., None]) * white
    )  # edge pixels mixed with white
    rgb = observed.round().astype(np.uint8)
    a8 = (alpha * 255).round().astype(np.uint8)
    out = decontaminate_edges(rgb, a8)
    edge = (a8 > 20) & (a8 < 230)
    before = np.abs(rgb[edge].astype(float) - red).mean()
    after = np.abs(out[edge].astype(float) - red).mean()
    assert after < 0.5 * before
    # Opaque and transparent pixels are untouched.
    assert (out[a8 >= 250] == rgb[a8 >= 250]).all() and (
        out[a8 == 0] == rgb[a8 == 0]
    ).all()


def test_region_view_is_square_on_white():
    rgb = np.zeros((100, 60, 3), np.uint8)
    mask = _box((100, 60), 10, 90, 10, 30)
    img = region_view(rgb, mask, side=64)
    assert img.size[0] == img.size[1] <= 64
    arr = np.asarray(img)
    assert (arr[0, 0] == 255).all()


# ------------------------------------------------------------- proposals
def test_rank_proposals_drops_full_frame_and_duplicates():
    dets = [
        Detection(box=(0, 0, 100, 100), score=0.9, label="jumpsuit"),
        Detection(box=(10, 10, 50, 50), score=0.5, label="hook"),
        Detection(box=(11, 10, 50, 51), score=0.4, label="clothes hanger"),
        Detection(box=(60, 60, 90, 90), score=0.3, label="hat"),
    ]
    out = rank_proposals(dets, 100, 100, max_n=5)
    assert [d.label for d in out] == ["hook", "hat"]
    assert len(rank_proposals(dets, 100, 100, max_n=1)) == 1


# ---------------------------------------------------------------- layering
def _cand(mask, cat, sub):
    c = Candidate(prob=mask.astype(np.float32), mask=mask)
    c.attrs = {
        "category": {"value": cat, "confidence": 0.9},
        "subcategory": {"value": sub, "confidence": 0.9} if sub else None,
    }
    return c


def test_layer_subtracts_recognised_garment_of_another_category():
    """Puffer jacket whose mask leaked over the jeans: the jeans pixels leave the jacket."""
    shape = (200, 100)
    jacket = _cand(_box(shape, 0, 180, 0, 100), "outerwear", "plumifero")
    jeans = _cand(_box(shape, 110, 200, 10, 90), "bottom", "vaquero")
    changed = _layer([jacket, jeans])
    assert changed == [jacket]
    assert not (jacket.mask & jeans.mask).any()
    assert jacket.mask[50, 50]


def test_layer_keeps_same_category_or_unrecognised():
    shape = (100, 100)
    big = _cand(_box(shape, 0, 100, 0, 100), "top", "camiseta")
    same = _cand(_box(shape, 20, 60, 20, 60), "top", "camisa")
    vague = _cand(_box(shape, 60, 90, 60, 90), "bottom", None)
    assert _layer([big, same, vague]) == []


def test_single_mode_layering_ignores_accessories():
    shape = (200, 100)
    skirt = _cand(_box(shape, 0, 200, 0, 100), "bottom", "falda")
    belt = _cand(
        _box(shape, 0, 20, 0, 100), "accessory", "cinturon"
    )  # the skirt's own waistband
    assert _layer([skirt, belt], clothing_only=True) == []
    assert _layer([skirt, belt]) == [skirt]  # multi mode keeps subtracting it


def test_upright_angle_straightens_a_tilted_symmetric_garment():
    from PIL import Image, ImageDraw

    from app.pipeline.masks import rotate_cutout, upright_angle

    img = Image.new("L", (300, 300), 0)
    d = ImageDraw.Draw(img)
    d.rectangle((100, 60, 200, 260), fill=255)
    d.rectangle((40, 60, 260, 110), fill=255)
    tilted = img.rotate(12)
    angle, sym_at, sym_zero = upright_angle(np.asarray(tilted) > 0)
    assert abs(angle + 12) <= 1.0 and sym_at - sym_zero > 0.2
    # Rotating the cutout by that angle makes it symmetric again.
    rgba = Image.merge("RGBA", (tilted, tilted, tilted, tilted))
    fixed = rotate_cutout(rgba, angle)
    a2, s2, s0 = upright_angle(np.asarray(fixed.getchannel("A")) > 127)
    assert abs(a2) <= 1.0 and s0 > 0.9


def test_upright_angle_leaves_straight_garments_alone():
    from PIL import Image, ImageDraw

    from app.pipeline.masks import upright_angle

    img = Image.new("L", (300, 300), 0)
    ImageDraw.Draw(img).rectangle((100, 60, 200, 260), fill=255)
    angle, sym_at, sym_zero = upright_angle(np.asarray(img) > 0)
    assert sym_at - sym_zero < 0.02


def test_carve_thin_near_removes_strands_by_negative_points_only():
    import numpy as np

    from app.pipeline.masks import carve_thin_near

    mask = np.zeros((200, 200), bool)
    mask[60:180, 40:160] = True  # the garment body
    mask[20:60, 150:153] = True  # a hair strand over the shoulder (3 px wide)
    mask[20:60, 50:53] = True  # another strand, far from the negative point
    out = carve_thin_near(mask, [(151, 40)], radius=3, reach=20)
    assert not out[
        30:55, 150:153
    ].any()  # the strand near the "not garment" point is gone
    assert out[30:55, 50:53].all()  # the other one is untouched (no point there)
    assert out[100, 100] and out[62, 155]  # the body is kept, even near the point
    assert carve_thin_near(mask, [], radius=3, reach=20) is mask


# ------------------------------------------------------------ the person alone
def test_only_the_person_is_left_of_a_matte():
    prob = np.zeros((400, 300), np.float32)
    prob[40:330, 110:190] = 1.0  # the person
    prob[36:40, 110:190] = 0.3  # soft hair
    prob[336:350, 115:145] = 0.9  # a foot the pale floor split from its leg
    prob[250:290, 200:235] = 0.95  # a plant pot beside them
    prob[100:240, 40:46] = 0.8  # the edge of a wardrobe
    prob[60:120, 215:260] = 0.2  # a faint smear of wall
    out = keep_subject(prob)
    assert np.array_equal(out[36:350, 110:190], prob[36:350, 110:190])
    assert out[:, 195:].max() == 0 and out[:, :105].max() == 0


def test_a_matte_without_a_subject_is_left_as_it_is():
    prob = np.full((50, 50), 0.2, np.float32)
    assert keep_subject(prob) is prob
