#!/bin/bash
set -e

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
MOD_DIR="$SCRIPT_DIR/../mod"
GAME_DIR="$HOME/.local/share/Steam/steamapps/common/Slay the Spire 2"
DEPLOY_DIR="$GAME_DIR/mods/sts2-agent"

echo "=== Building mod ==="
cd "$MOD_DIR"
dotnet build -c Release

echo "=== Deploying to $DEPLOY_DIR ==="
mkdir -p "$DEPLOY_DIR"
cp bin/net9.0/sts2-agent.dll "$DEPLOY_DIR/"
cp manifest.json "$DEPLOY_DIR/"

echo "=== Done ==="
ls -la "$DEPLOY_DIR/"
