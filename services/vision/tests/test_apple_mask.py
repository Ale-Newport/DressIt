import numpy as np

from app.models import apple_mask


def studio(white_toe: bool = True) -> np.ndarray:
    """A studio photo: light grey background, a dark shoe body and (optionally) a white toe touching it."""
    img = np.full((200, 200, 3), 228, np.uint8)
    img[80:140, 60:130] = (40, 40, 45)  # body
    if white_toe:
        img[95:135, 130:165] = (252, 252, 250)  # white toe, next to the body
    return img


def test_background_is_the_border_coloured_region():
    bg = apple_mask.background(studio())
    assert bg[0, 0] and bg[199, 199]
    assert not bg[100, 100] and not bg[110, 150]


def test_a_mask_that_misses_the_white_toe_is_not_trusted():
    img = studio()
    body_only = np.zeros(img.shape[:2], np.float32)
    body_only[80:140, 60:130] = 1.0
    assert apple_mask.missed_share(img, body_only) > apple_mask.MAX_MISSED
    whole = body_only.copy()
    whole[95:135, 130:165] = 1.0
    assert apple_mask.missed_share(img, whole) <= apple_mask.MAX_MISSED


def test_no_helper_means_no_apple_mask(monkeypatch):
    monkeypatch.setattr(apple_mask, "HELPER", "/nonexistent/subject-mask")
    from PIL import Image

    mask, info = apple_mask.trusted_mask(Image.fromarray(studio()))
    assert mask is None and info == {"apple": 0.0}
