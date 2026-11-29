#!/usr/bin/env bash
# Publishes the API's public URL where TestFlight builds look for it, so the app finds the server again
# when the Cloudflare quick tunnel gets a new address (Mac restart, cloudflared crash) without a new
# build or typing the URL (docs/testflight.md, "Si cambia la URL").
#
#   scripts/hosting/publish-discovery.sh [url]    # default: the current public URL
#
# Where: a secret (unlisted) GitHub gist of the account signed in to `gh`, holding only
#   dressit-server.json = {"apiUrl": "https://….trycloudflare.com", "updatedAt": "…"}
# Its id is in ~/Library/Application Support/DressIt/discovery-gist (created by
# `dressit-host.sh discovery`); builds read the gist's raw URL (EXPO_PUBLIC_DISCOVERY_URL). Without that
# file this does nothing. Called by run-tunnel.sh every time the URL changes; retries for ~5 minutes
# when GitHub cannot be reached (the tunnel usually comes up before the network is fully back).
set -uo pipefail
STATE="$HOME/Library/Application Support/DressIt"
url="${1:-$(cat "$STATE/public-url" 2>/dev/null || true)}"
gist="$(cat "$STATE/discovery-gist" 2>/dev/null || true)"
[ -n "$url" ] && [ -n "$gist" ] || exit 0
command -v gh >/dev/null || { echo "discovery: falta gh (brew install gh)" >&2; exit 1; }

tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
printf '{"apiUrl":"%s","updatedAt":"%s"}\n' "$url" "$(date -u +%Y-%m-%dT%H:%M:%SZ)" > "$tmp/dressit-server.json"
for wait in 0 10 20 30 60 90 120; do
  sleep "$wait"
  if gh gist edit "$gist" --filename dressit-server.json "$tmp/dressit-server.json" >/dev/null 2>&1; then
    echo "discovery: publicada $url"
    exit 0
  fi
done
echo "discovery: no se ha podido actualizar el gist $gist" >&2
exit 1
