#!/usr/bin/env bash
# Local deployment of the full stack.
# Keeps the previous image so scripts/rollback.sh can restore it.

set -euo pipefail

cd "$(dirname "$0")/.."

if docker image inspect paylink-app:latest >/dev/null 2>&1; then
  docker tag paylink-app:latest paylink-app:previous
fi

docker compose build
docker compose up -d

if ! bash scripts/healthcheck.sh; then
  echo "Health check failed: rolling back"
  bash scripts/rollback.sh
  exit 1
fi

echo "Deployed."