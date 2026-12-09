#!/usr/bin/env bash
# Runs the DressIt backend on this Mac as login services (launchd), reachable over HTTPS through a
# Cloudflare tunnel, so a TestFlight build on an iPhone can use it from anywhere.
#
#   scripts/hosting/dressit-host.sh install    # write and start the services
#   scripts/hosting/dressit-host.sh install comfy   # only the named ones (the others keep running)
#   scripts/hosting/dressit-host.sh status     # what is running, the public URL, /ready
#   scripts/hosting/dressit-host.sh url        # print the public URL
#   scripts/hosting/dressit-host.sh restart    # restart every service
#   scripts/hosting/dressit-host.sh logs [api|vision|mlx|comfy|tunnel]
#   scripts/hosting/dressit-host.sh discovery  # create/update the secret gist test builds read the URL from
#   scripts/hosting/dressit-host.sh uninstall  # stop and remove the services
#
# Services (all on 127.0.0.1 except the API, which the tunnel exposes):
#   com.dressit.vision  services/vision on :8001 (segmentation, embeddings, colour)
#   com.dressit.mlx     services/imagegen/mlx on :8189 (FLUX.2 klein 4B + Qwen3.5-35B-A3B, ~36 GB)
#   com.dressit.comfy   ComfyUI on :8188 with Qwen-Image-Edit-2511 for the max-quality studio photo (~22 GB
#                       while it works; idle it holds no model). It and the MLX server take turns on the GPU:
#                       the API frees one's models before the other starts (catalog-photo/gpu.ts).
#   com.dressit.api     services/api on :3000, with the job worker inside
#   com.dressit.tunnel  cloudflared: a quick tunnel (random *.trycloudflare.com URL) by default, or a
#                       named tunnel with a fixed URL when host.env sets PUBLIC_URL and
#                       CLOUDFLARE_TUNNEL_TOKEN
#   com.dressit.awake   caffeinate, so the Mac does not sleep while plugged in
# PostgreSQL and Redis stay the Homebrew services they already are.
# See docs/testflight.md.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
STATE="$HOME/Library/Application Support/DressIt"
LOGS="$HOME/Library/Logs/DressIt"
AGENTS="$HOME/Library/LaunchAgents"
SERVICES=(vision mlx comfy api tunnel awake)
PATH_VALUE="/opt/homebrew/bin:/usr/local/bin:$HOME/.local/bin:/usr/bin:/bin:/usr/sbin:/sbin"
DOMAIN="gui/$(id -u)"

label() { echo "com.dressit.$1"; }
plist() { echo "$AGENTS/$(label "$1").plist"; }

program_args() {
  case "$1" in
    vision) printf '%s\n' /opt/homebrew/bin/uv run --directory "$ROOT/services/vision" uvicorn app.main:app --host 127.0.0.1 --port 8001 ;;
    mlx) printf '%s\n' /bin/bash "$ROOT/services/imagegen/run-mlx.sh" ;;
    comfy) printf '%s\n' /bin/bash "$ROOT/services/imagegen/run.sh" ;;
    api) printf '%s\n' /bin/bash "$ROOT/scripts/hosting/run-api.sh" ;;
    tunnel) printf '%s\n' /bin/bash "$ROOT/scripts/hosting/run-tunnel.sh" ;;
    awake) printf '%s\n' /usr/bin/caffeinate -ims ;;
  esac
}

write_plist() {
  local svc="$1" args="" arg
  while IFS= read -r arg; do args+="    <string>${arg}</string>"$'\n'; done < <(program_args "$svc")
  local extra=""
  # The vision models run on the CPU: on the GPU (MPS) they halved the speed of FLUX.2 klein and the VLM
  # working at the same time (express studio photo: 7.7 s + 9.4 s instead of 1.2 s + 5 s, 2026-11-29).
  [ "$svc" = vision ] && extra="    <key>VISION_PRELOAD</key><string>all</string>"$'\n'"    <key>VISION_DEVICE</key><string>cpu</string>"$'\n'
  # With ComfyUI on the same Mac, the MLX server loads its models only when the API gives it the GPU: if it
  # restarted while ComfyUI worked, preloading ~36 GB next to it would make the Mac swap.
  [ "$svc" = mlx ] && [ -x "$ROOT/services/imagegen/comfyui/.venv/bin/python" ] && extra="    <key>MLX_PRELOAD</key><string>0</string>"$'\n'
  cat > "$(plist "$svc")" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>$(label "$svc")</string>
  <key>ProgramArguments</key>
  <array>
${args}  </array>
  <key>WorkingDirectory</key><string>${ROOT}</string>
  <key>EnvironmentVariables</key>
  <dict>
    <key>PATH</key><string>${PATH_VALUE}</string>
    <key>HOME</key><string>${HOME}</string>
${extra}  </dict>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>ThrottleInterval</key><integer>15</integer>
  <key>ProcessType</key><string>Interactive</string>
  <key>StandardOutPath</key><string>${LOGS}/${svc}.log</string>
  <key>StandardErrorPath</key><string>${LOGS}/${svc}.log</string>
</dict>
</plist>
PLIST
}

stop_svc() { launchctl bootout "$DOMAIN/$(label "$1")" 2>/dev/null || true; }
start_svc() { launchctl bootstrap "$DOMAIN" "$(plist "$1")"; }

port_busy() { lsof -nP -iTCP:"$1" -sTCP:LISTEN >/dev/null 2>&1; }

public_url() { cat "$STATE/public-url" 2>/dev/null || true; }

cmd_install() {
  mkdir -p "$STATE" "$LOGS" "$AGENTS"
  command -v cloudflared >/dev/null || { echo "Falta cloudflared: brew install cloudflared" >&2; exit 1; }
  [ -f "$ROOT/.env" ] || { echo "Falta $ROOT/.env (copia .env.example)" >&2; exit 1; }
  brew services start postgresql@17 >/dev/null 2>&1 || true
  brew services start redis >/dev/null 2>&1 || true
  # Only the named services, if any: reinstalling the tunnel changes the public URL.
  local only=("$@")
  if [ ${#only[@]} -eq 0 ]; then
    for svc in "${SERVICES[@]}"; do
      # ComfyUI only if installed: without it the service would fail and relaunch forever.
      if [ "$svc" = comfy ] && [ ! -x "$ROOT/services/imagegen/comfyui/.venv/bin/python" ]; then
        echo "ComfyUI no está instalado (services/imagegen/setup.sh qwen): sin foto en máxima calidad."
        continue
      fi
      only+=("$svc")
    done
  fi
  for svc in "${only[@]}"; do
    [[ " ${SERVICES[*]} " == *" $svc "* ]] || { echo "Servicio desconocido: $svc" >&2; exit 2; }
    stop_svc "$svc"
    case "$svc" in vision) p=8001 ;; mlx) p=8189 ;; comfy) p=8188 ;; api) p=3000 ;; *) p= ;; esac
    if [ -n "$p" ] && port_busy "$p"; then
      echo "El puerto $p ya está en uso por otro proceso; páralo antes de instalar ($svc)." >&2
      exit 1
    fi
    write_plist "$svc"
    start_svc "$svc"
    echo "arrancado $(label "$svc")"
  done
  echo "Esperando la URL pública del túnel…"
  for _ in $(seq 1 60); do [ -n "$(public_url)" ] && break; sleep 2; done
  echo "URL pública: $(public_url)"
  echo "El servidor MLX tarda unos minutos en cargar los modelos la primera vez."
}

cmd_uninstall() {
  for svc in "${SERVICES[@]}"; do stop_svc "$svc"; rm -f "$(plist "$svc")"; done
  echo "Servicios de DressIt parados y eliminados (PostgreSQL y Redis siguen en Homebrew)."
}

cmd_restart() { for svc in "${SERVICES[@]}"; do launchctl kickstart -k "$DOMAIN/$(label "$svc")" || true; done; }

cmd_status() {
  for svc in "${SERVICES[@]}"; do
    local line
    line="$(launchctl print "$DOMAIN/$(label "$svc")" 2>/dev/null | awk -F'= ' '/^\tstate/ {s=$2} /^\tpid/ {p=$2} END {print s" pid="p}')"
    printf '%-20s %s\n' "$(label "$svc")" "${line:-no instalado}"
  done
  local url; url="$(public_url)"
  echo "URL pública: ${url:-(todavía no)}"
  local disc; disc="$(discovery_url)"
  [ -n "$disc" ] && { printf 'Descubrimiento: %s → ' "$disc"; curl -s -m 10 "$disc?ts=$(date +%s)" || echo "sin respuesta"; }
  printf 'API local /ready: '; curl -s -m 5 http://127.0.0.1:3000/ready || echo "sin respuesta"; echo
  [ -n "$url" ] && { printf 'API pública /health: '; curl -s -m 10 "$url/health" || echo "sin respuesta"; echo; }
  printf 'MLX /health: '; curl -s -m 5 http://127.0.0.1:8189/health || echo "sin respuesta"; echo
  printf 'ComfyUI (máxima calidad): '; curl -s -m 5 -o /dev/null -w '%{http_code}\n' http://127.0.0.1:8188/system_stats || echo "sin respuesta"
}

cmd_logs() { tail -n 80 -f "$LOGS/${1:-api}.log"; }

# The secret gist where TestFlight builds find the current public URL (publish-discovery.sh). Created once
# with the GitHub account signed in to `gh`; prints the raw URL builds read (EXPO_PUBLIC_DISCOVERY_URL).
discovery_url() {
  local gist owner
  gist="$(cat "$STATE/discovery-gist" 2>/dev/null || true)"
  [ -n "$gist" ] || return 0
  owner="$(gh api "gists/$gist" --jq .owner.login 2>/dev/null || true)"
  [ -n "$owner" ] && echo "https://gist.githubusercontent.com/$owner/$gist/raw/dressit-server.json"
}

cmd_discovery() {
  mkdir -p "$STATE"
  command -v gh >/dev/null || { echo "Falta gh: brew install gh && gh auth login" >&2; exit 1; }
  if [ -z "$(cat "$STATE/discovery-gist" 2>/dev/null || true)" ]; then
    local tmp; tmp="$(mktemp -d)"
    printf '{"apiUrl":"%s","updatedAt":"%s"}\n' "$(public_url)" "$(date -u +%Y-%m-%dT%H:%M:%SZ)" > "$tmp/dressit-server.json"
    local created; created="$(gh gist create --desc "DressIt: URL del servidor de pruebas" "$tmp/dressit-server.json")"
    rm -rf "$tmp"
    basename "$created" > "$STATE/discovery-gist"
    echo "Gist secreto creado: $created"
  fi
  /bin/bash "$ROOT/scripts/hosting/publish-discovery.sh"
  echo "URL de descubrimiento: $(discovery_url)"
}

case "${1:-status}" in
  install) shift; cmd_install "$@" ;;
  uninstall) cmd_uninstall ;;
  restart) cmd_restart ;;
  status) cmd_status ;;
  url) public_url ;;
  discovery) cmd_discovery ;;
  discovery-url) discovery_url ;;
  logs) cmd_logs "${2:-api}" ;;
  *) echo "uso: $0 install|status|url|restart|logs [servicio]|discovery|discovery-url|uninstall" >&2; exit 2 ;;
esac
