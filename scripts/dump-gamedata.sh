#!/usr/bin/env bash
# 从运行中的游戏导出静态数据到 knowledge/ 目录
# 用法: 游戏运行时执行一次，游戏更新后重新执行

set -euo pipefail

API="${STS2_API:-http://localhost:5555}"
DIR="$(cd "$(dirname "$0")/.." && pwd)/knowledge"

mkdir -p "$DIR"

for type in cards relics potions powers; do
    echo "Dumping $type..."
    curl -sf "$API/dump/$type" > "$DIR/$type.txt"
    lines=$(wc -l < "$DIR/$type.txt")
    echo "  → $DIR/$type.txt ($lines lines)"
done

echo "Done."
