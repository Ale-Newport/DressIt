#!/usr/bin/env bash
# The API as a login service (scripts/hosting/dressit-host.sh). It reads the repository's .env and
# overrides only what hosting changes:
# - API_PUBLIC_URL: the tunnel's public URL, so signed image links work on the iPhone;
# - IMAGEGEN_COMFY_URL and TRYON_SERVICE_URL are empty: ComfyUI's other workflows and FASHN VTON take
#   longer than 30 s per image and are not used; studio photos and try-on use the MLX server;
# - PACKSHOT_MAX_QUALITY_URL: the ComfyUI service (com.dressit.comfy) with Qwen-Image-Edit-2511, only for
#   the max-quality studio photo the user chooses (minutes per photo). On by default when ComfyUI is
#   installed (services/imagegen/setup.sh qwen) and .env does not set it; to turn the mode off, put
#   `PACKSHOT_MAX_QUALITY_URL=` (empty) in .env and restart the API.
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
if [ -x "$ROOT/services/imagegen/comfyui/.venv/bin/python" ] && ! grep -q '^PACKSHOT_MAX_QUALITY_URL=' "$ROOT/.env" 2>/dev/null; then
  export PACKSHOT_MAX_QUALITY_URL="${PACKSHOT_MAX_QUALITY_URL-http://127.0.0.1:8188}"
fi
export AVATAR_METHOD="${AVATAR_METHOD:-fast}"
cd "$ROOT/services/api"
node --env-file-if-exists=../../.env src/db/migrate.ts
exec node --env-file-if-exists=../../.env src/server.ts
