#!/usr/bin/env bash
# Rollback: run the previous image again (no rebuild). Data lives in volumes and is untouched.
set -euo pipefail
cd "$(dirname "$0")/.."
if ! docker image inspect paylink-app:previous >/dev/null 2>&1; then
  echo "No previous image to roll back to."; exit 1
fi
docker tag paylink-app:previous paylink-app:latest
docker compose up -d --no-build
bash scripts/healthcheck.shecho "Rolled back to the previous image."
