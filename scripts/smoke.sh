#!/usr/bin/env bash
set -euo pipefail

# Phase 0 placeholder. The real end-to-end smoke test is added in later phases
# and must exercise the running API, not the modules directly.

BASE_URL="${BASE_URL:-http://127.0.0.1:3000}"

echo "Checking ${BASE_URL}/health ..."
curl -fsS "${BASE_URL}/health" | grep -q '"status":"ok"'
echo "Health endpoint is up."
