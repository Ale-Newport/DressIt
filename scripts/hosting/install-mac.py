"""Install the private Mac origin for DressIt. Does not deploy a Worker or change its secrets."""

import json
import os
from pathlib import Path
import plistlib
import secrets
import shutil
import subprocess
import time
import urllib.request
import uuid

root = Path(__file__).resolve().parents[2]
state = Path.home() / "Library/Application Support/DressIt"
logs = Path.home() / "Library/Logs/DressIt"
agents = Path.home() / "Library/LaunchAgents"
domain = f"gui/{os.getuid()}"


def provision(account, tunnel):
    # Wrangler manages OAuth. Only the tunnel-specific connector token persists.
    if len(account) != 32 or not all(c in "0123456789abcdef" for c in account):
        raise ValueError("Invalid account ID")
    auth = subprocess.check_output(
        [root / "node_modules/.bin/wrangler", "auth", "token", "--json"],
        cwd=root / "infra/cloudflare",
    )
    req = urllib.request.Request(
        f"https://api.cloudflare.com/client/v4/accounts/{account}/cfd_tunnel/{uuid.UUID(tunnel)}/token",
        headers={"Authorization": "Bearer " + json.loads(auth)["token"]},
    )
    with urllib.request.urlopen(req, timeout=20) as res:
        token = json.load(res)["result"]
    if not isinstance(token, str) or not token:
        raise ValueError("Empty connector token")
    temp = state / "mac-tunnel-token.new"
    temp.write_text(token)
    temp.replace(state / "mac-tunnel-token")
    if not (state / "mac-secret").exists():
        (state / "mac-secret").write_text(secrets.token_hex(32))


def install(name, args, cwd, **env):
    label = "com.dressit." + name
    plist = agents / (label + ".plist")
    dest = str(logs / (name + ".log"))
    config = dict(
        Label=label, ProgramArguments=args, WorkingDirectory=str(cwd),
        RunAtLoad=True, KeepAlive=True, ThrottleInterval=15, ProcessType="Interactive",
        StandardOutPath=dest, StandardErrorPath=dest,
        EnvironmentVariables=dict(HOME=str(Path.home()), PATH="/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin", **env),
    )
    if subprocess.run(["launchctl", "print", domain + "/" + label], capture_output=True).returncode == 0:
        subprocess.run(["launchctl", "bootout", domain + "/" + label], check=True)
        # bootout returns while a model server can still be releasing memory.
        for _ in range(120):
            if subprocess.run(["launchctl", "print", domain + "/" + label], capture_output=True).returncode:
                break
            time.sleep(.25)
        else:
            raise TimeoutError(f"{label} still stopping")
    plist.write_bytes(plistlib.dumps(config))
    subprocess.run(["launchctl", "enable", domain + "/" + label], check=True)
    subprocess.run(["launchctl", "bootstrap", domain, plist], check=True)


if __name__ == "__main__":
    import argparse
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("account", nargs="?")
    parser.add_argument("tunnel", nargs="?")
    parser.add_argument("--staging-api-only", action="store_true")
    parser.add_argument("--tunnel-only", action="store_true")
    args = parser.parse_args()
    os.umask(0o077)
    for folder in (state, logs, agents):
        folder.mkdir(parents=True, exist_ok=True)
    if not shutil.which("cloudflared") or not shutil.which("node"):
        raise SystemExit("Install cloudflared and Node first")
    if args.staging_api_only:
        if args.account or args.tunnel or args.tunnel_only:
            parser.error("--staging-api-only uses an existing tunnel and takes no other arguments")
        if not all((state / name).is_file() for name in ("mac-tunnel-token", "mac-secret")):
            parser.error("Install the private Mac tunnel first")
        install("staging-api", [shutil.which("node"), "scripts/hosting/staging-api.mjs"], root)
        install("tunnel", [shutil.which("node"), "scripts/hosting/mac-gateway.mjs"], root)
        raise SystemExit(0)
    if not args.account or not args.tunnel:
        parser.error("account and tunnel are required")
    provision(args.account, args.tunnel)
    if not args.tunnel_only:
        install("mlx", [str(root / "services/imagegen/.mflux-venv/bin/python"), "mlx/server.py"], root / "services/imagegen",
                HF_HUB_OFFLINE="1", MLX_PRELOAD="0", MLX_METAL_RESIDENCY_REFRESH_INTERVAL_MS="1000")
        install("vision", [str(root / "services/vision/.venv/bin/python"), "-m", "uvicorn", "app.main:app", "--host", "127.0.0.1",
                           "--port", "8001"], root / "services/vision",
                HF_HUB_OFFLINE="1", OMP_NUM_THREADS="4", VISION_DEVICE="cpu", VISION_PRELOAD="all",
                VISION_STUDIO_PARALLEL_CHECKS="1")
    install("tunnel", [shutil.which("node"), "scripts/hosting/mac-gateway.mjs"], root)
