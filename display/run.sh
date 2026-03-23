#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
DISPLAY_DIR="${ROOT_DIR}/display"
LOGS_DIR="${ROOT_DIR}/logs"

if [[ $# -gt 0 ]]; then
  LOG_FILE="$1"
  shift
  exec node "${DISPLAY_DIR}/server.mjs" --file "${LOG_FILE}" "$@"
else
  exec node "${DISPLAY_DIR}/server.mjs" --logs-dir "${LOGS_DIR}" "$@"
fi

