#!/usr/bin/env bash
# The API as a login service (scripts/hosting/dressit-host.sh). It reads the repository's .env and
# overrides only what hosting changes:
# - API_PUBLIC_URL: the tunnel's public URL, so signed image links work on the iPhone;
# - IMAGEGEN_COMFY_URL and TRYON_SERVICE_URL are empty: ComfyUI (Qwen-Image-Edit) and FASHN VTON take
#   longer than 30 s per image and are not hosted; studio photos and try-on use the MLX server.
# Variables already set in the environment win over .env (node --env-file).
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
STATE="$HOME/Library/Application Support/DressIt"
url="$(cat "$STATE/public-url" 2>/dev/null || true)"
# Without a tunnel URL yet, start anyway; the tunnel service restarts the API once it has one.
export API_PUBLIC_URL="${url:-http://localhost:3000}"
export IMAGEGEN_COMFY_URL=""
export TRYON_SERVICE_URL=""
export IMAGEGEN_MLX_URL="${IMAGEGEN_MLX_URL:-http://127.0.0.1:8189}"
export PACKSHOT_PROVIDERS="${PACKSHOT_PROVIDERS:-mlx}"
export AVATAR_METHOD="${AVATAR_METHOD:-fast}"
cd "$ROOT/services/api"
node --env-file-if-exists=../../.env src/db/migrate.ts
exec node --env-file-if-exists=../../.env src/server.ts
