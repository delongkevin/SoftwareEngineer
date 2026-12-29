#!/usr/bin/env bash
set -euo pipefail

DIR="$(cd "$(dirname "$0")" && pwd)"
PORT="${MMO_PORT:-8055}"

echo "Starting Maplewood 1955 — Open-World Life Simulator MMO Benchmark"
echo "Open http://localhost:${PORT} in one or more browser tabs to play!"
echo "Tip: In another terminal, run: python3 \"$DIR/server/load_test.py\" --bots 50 --duration 10"
echo ""

exec python3 "$DIR/server/server.py"
