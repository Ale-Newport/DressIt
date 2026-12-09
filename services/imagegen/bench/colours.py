"""Colour helpers for the benchmark scripts: the same maths as services/vision/app/colors.py (sRGB, CIELAB,
CIEDE2000), without the vision package's imports."""

import numpy as np

_M_RGB_TO_XYZ = np.array(
    [
        [0.4124564, 0.3575761, 0.1804375],
        [0.2126729, 0.7151522, 0.072175],
        [0.0193339, 0.119192, 0.9503041],
    ],
    dtype=np.float64,
)
_WHITE = np.array([0.95047, 1.0, 1.08883], dtype=np.float64)
_M_XYZ_TO_RGB = np.linalg.inv(_M_RGB_TO_XYZ)
_EPS = 216 / 24389
_KAPPA = 24389 / 27


def srgb_to_linear(c: np.ndarray) -> np.ndarray:
    v = np.asarray(c, dtype=np.float64) / 255.0
    return np.where(v <= 0.04045, v / 12.92, ((v + 0.055) / 1.055) ** 2.4)


def linear_to_srgb(v: np.ndarray) -> np.ndarray:
    v = np.clip(np.asarray(v, dtype=np.float64), 0.0, 1.0)
    out = np.where(v <= 0.0031308, 12.92 * v, 1.055 * np.power(v, 1 / 2.4) - 0.055)
    return out * 255.0


def rgb_to_lab(rgb: np.ndarray | tuple[float, float, float]) -> np.ndarray:
    """sRGB 0–255 (``(..., 3)``) → CIELAB D65 (``(..., 3)``)."""
    lin = srgb_to_linear(np.asarray(rgb, dtype=np.float64))
    xyz = lin @ _M_RGB_TO_XYZ.T / _WHITE
    f = np.where(xyz > _EPS, np.cbrt(xyz), (_KAPPA * xyz + 16) / 116)
    fx, fy, fz = f[..., 0], f[..., 1], f[..., 2]
    return np.stack([116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)], axis=-1)


def lab_to_rgb(lab: np.ndarray | tuple[float, float, float]) -> np.ndarray:
    """Inverse of :func:`rgb_to_lab` (values clipped to the sRGB gamut)."""
    lab = np.asarray(lab, dtype=np.float64)
    fy = (lab[..., 0] + 16) / 116
    fx = fy + lab[..., 1] / 500
    fz = fy - lab[..., 2] / 200
    f = np.stack([fx, fy, fz], axis=-1)
    xyz = np.where(f**3 > _EPS, f**3, (116 * f - 16) / _KAPPA) * _WHITE
    lin = xyz @ _M_XYZ_TO_RGB.T
    return linear_to_srgb(lin)


def hex_to_lab(hex_str: str) -> np.ndarray:
    return rgb_to_lab(np.array(hex_to_rgb(hex_str), dtype=np.float64))


def delta_e2000(lab1: np.ndarray, lab2: np.ndarray, kl: float = 1.0) -> np.ndarray:
    """CIEDE2000 between broadcastable Lab arrays (``(..., 3)``). ``kl`` is the lightness parametric
    factor (1 by default; 2 is the usual textile setting, less sensitive to lightness)."""
    lab1 = np.asarray(lab1, dtype=np.float64)
    lab2 = np.asarray(lab2, dtype=np.float64)
    L1, a1, b1 = lab1[..., 0], lab1[..., 1], lab1[..., 2]
    L2, a2, b2 = lab2[..., 0], lab2[..., 1], lab2[..., 2]
    rad = np.pi / 180
    C1 = np.hypot(a1, b1)
    C2 = np.hypot(a2, b2)
    Cbar = (C1 + C2) / 2
    G = 0.5 * (1 - np.sqrt(Cbar**7 / (Cbar**7 + 25.0**7)))
    a1p = (1 + G) * a1
    a2p = (1 + G) * a2
    C1p = np.hypot(a1p, b1)
    C2p = np.hypot(a2p, b2)

    def hue(a: np.ndarray, b: np.ndarray) -> np.ndarray:
        h = np.degrees(np.arctan2(b, a))
        h = np.where(h < 0, h + 360, h)
        return np.where((a == 0) & (b == 0), 0.0, h)

    h1p = hue(a1p, b1)
    h2p = hue(a2p, b2)
    dLp = L2 - L1
    dCp = C2p - C1p
    nonzero = (C1p * C2p) != 0
    dhp = h2p - h1p
    dhp = np.where(dhp > 180, dhp - 360, np.where(dhp < -180, dhp + 360, dhp))
    dhp = np.where(nonzero, dhp, 0.0)
    dHp = 2 * np.sqrt(C1p * C2p) * np.sin(dhp * rad / 2)
    Lbarp = (L1 + L2) / 2
    Cbarp = (C1p + C2p) / 2
    hsum = h1p + h2p
    hbarp = np.where(
        np.abs(h1p - h2p) <= 180,
        hsum / 2,
        np.where(hsum < 360, (hsum + 360) / 2, (hsum - 360) / 2),
    )
    hbarp = np.where(nonzero, hbarp, hsum)
    T = (
        1
        - 0.17 * np.cos((hbarp - 30) * rad)
        + 0.24 * np.cos(2 * hbarp * rad)
        + 0.32 * np.cos((3 * hbarp + 6) * rad)
        - 0.2 * np.cos((4 * hbarp - 63) * rad)
    )
    dTheta = 30 * np.exp(-(((hbarp - 275) / 25) ** 2))
    Rc = 2 * np.sqrt(Cbarp**7 / (Cbarp**7 + 25.0**7))
    Sl = 1 + (0.015 * (Lbarp - 50) ** 2) / np.sqrt(20 + (Lbarp - 50) ** 2)
    Sc = 1 + 0.045 * Cbarp
    Sh = 1 + 0.015 * Cbarp * T
    Rt = -np.sin(2 * dTheta * rad) * Rc
    return np.sqrt(
        (dLp / (kl * Sl)) ** 2
        + (dCp / Sc) ** 2
        + (dHp / Sh) ** 2
        + Rt * (dCp / Sc) * (dHp / Sh)
    )


