#!/usr/bin/env bash
# Exposes the local API (127.0.0.1:3000) over HTTPS with cloudflared (scripts/hosting/dressit-host.sh).
#
# - Default: a Cloudflare quick tunnel. No account is needed, but the *.trycloudflare.com URL changes
#   every time cloudflared starts again (Mac restart, crash). The new URL is written to
#   ~/Library/Application Support/DressIt/public-url and the API is restarted with it; in the app,
#   Bienvenida → "Servidor" takes the new URL without a new build.
# - Fixed URL: put PUBLIC_URL=https://api.example.com and CLOUDFLARE_TUNNEL_TOKEN=… (a named tunnel
#   whose public hostname points at http://localhost:3000) in
#   ~/Library/Application Support/DressIt/host.env.
set -euo pipefail
STATE="$HOME/Library/Application Support/DressIt"
mkdir -p "$STATE"
API_LABEL="gui/$(id -u)/com.dressit.api"

publish() {
  local url="$1" old
  old="$(cat "$STATE/public-url" 2>/dev/null || true)"
  [ "$url" = "$old" ] && return
  printf '%s\n' "$url" > "$STATE/public-url"
  echo "URL pública: $url"
  launchctl kickstart -k "$API_LABEL" 2>/dev/null || true
  # Test builds find the new URL through the discovery gist (publish-discovery.sh), in the background.
  /bin/bash "$(dirname "$0")/publish-discovery.sh" "$url" &
}

if [ -f "$STATE/host.env" ]; then
  set -a
  # shellcheck disable=SC1091
  . "$STATE/host.env"
  set +a
fi

if [ -n "${PUBLIC_URL:-}" ] && [ -n "${CLOUDFLARE_TUNNEL_TOKEN:-}" ]; then
  publish "${PUBLIC_URL%/}"
  exec cloudflared tunnel --no-autoupdate run --token "$CLOUDFLARE_TUNNEL_TOKEN"
fi

cloudflared tunnel --no-autoupdate --url http://127.0.0.1:3000 2>&1 | while IFS= read -r line; do
  printf '%s\n' "$line"
  if [[ "$line" =~ (https://[a-z0-9-]+\.trycloudflare\.com) ]]; then publish "${BASH_REMATCH[1]}"; fi
done
