#!/usr/bin/env bash
# Temporary MLX server for experiments that need other model options (MLX_SMALL_DECODER, MLX_LORA_PATHS…):
#   exp-server.sh start KEY=VALUE ...   # stops the launchd service, starts server.py with these env vars
#   exp-server.sh stop                  # stops it and puts the launchd service back
# The production service is down in between: keep the window short.
set -euo pipefail
cd "$(dirname "$0")/.."
LABEL=gui/$(id -u)/com.dressit.mlx
PLIST=$HOME/Library/LaunchAgents/com.dressit.mlx.plist
case "${1:-}" in
  start)
    shift
    launchctl bootout "$LABEL" 2>/dev/null || true
    sleep 2
    env "$@" MLX_VLM=none MLX_EXPERIMENTS=1 nohup .mflux-venv/bin/python mlx/server.py > "$HOME/Library/Logs/DressIt/mlx-exp.log" 2>&1 &
    echo $! > /tmp/dressit-mlx-exp.pid
    for i in $(seq 1 90); do curl -s http://127.0.0.1:8189/health 2>/dev/null | grep -q '"loaded": true' && break; sleep 2; done
    curl -s http://127.0.0.1:8189/health; echo
    ;;
  stop)
    # Every experiment server (a second start overwrites the pid file; a stray one keeps the port).
    pkill -f "python mlx/server.py" 2>/dev/null || true
    rm -f /tmp/dressit-mlx-exp.pid
    sleep 3
    launchctl bootstrap "gui/$(id -u)" "$PLIST" 2>/dev/null || launchctl kickstart -k "$LABEL"
    for i in $(seq 1 120); do curl -s http://127.0.0.1:8189/health 2>/dev/null | grep -q '"vlm_loaded": true' && break; sleep 2; done
    curl -s http://127.0.0.1:8189/health; echo
    ;;
  *) echo "usage: $0 start KEY=VALUE ... | stop" >&2; exit 2 ;;
esac
