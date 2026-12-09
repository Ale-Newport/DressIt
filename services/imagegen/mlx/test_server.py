"""The MLX server's GPU memory settings (no model needed):

services/imagegen/.mflux-venv/bin/python -m pytest services/imagegen/mlx/test_server.py
"""

import json
import os
import subprocess
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
REFRESH = "MLX_METAL_RESIDENCY_REFRESH_INTERVAL_MS"


def after_import(**env: str) -> dict:
    """Imports server.py in a fresh interpreter with ``env`` and reports the residency refresh it leaves in
    the environment and whether MLX got imported."""
    code = (
        "import json, os, sys; import server; "
        f"print(json.dumps({{'refresh': os.environ.get('{REFRESH}'), 'mlx': 'mlx.core' in sys.modules}}))"
    )
    base = {k: v for k, v in os.environ.items() if k not in ("MLX_WIRED_GB", REFRESH)}
    out = subprocess.run([sys.executable, "-c", code], cwd=HERE, env={**base, **env}, capture_output=True, text=True, check=True)
    return json.loads(out.stdout.strip().splitlines()[-1])


def test_the_wired_models_have_their_residency_renewed_before_mlx_is_loaded():
    # macOS unwires a residency set ~2 s after the GPU idles; MLX renews it only when this variable is set
    # before its first GPU use, so importing the server must set it without importing MLX.
    assert after_import() == {"refresh": "1000", "mlx": False}


def test_an_explicit_refresh_interval_wins():
    assert after_import(**{REFRESH: "250"})["refresh"] == "250"


def test_no_wired_limit_no_refresh():
    assert after_import(MLX_WIRED_GB="0")["refresh"] is None
