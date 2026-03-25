#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../agent"
exec npx tsx src/logged-curl.ts "$@"
