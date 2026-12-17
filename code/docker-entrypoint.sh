#!/bin/sh
# Prépare le volume de données puis lance une commande clawbot (serve par défaut).
#   docker compose run --rm clawbot run S1 --seed 3
#   docker compose run --rm clawbot calibrate
set -e
[ -f "$IQ_CALIBRATION_FILE" ] || cp /app/calibration.default.json "$IQ_CALIBRATION_FILE"
mkdir -p "$IQ_RUNS_DIR"
if [ "$1" = "serve" ]; then
  shift
  exec python -m clawbot serve --host "$IQ_HOST" --port "$IQ_PORT" "$@"
fi
exec python -m clawbot "$@"
