#!/usr/bin/env bash
# Waits until the app and the three mock billers answer. Exit 0 = healthy, 1 = not healthy.
set -u
URLS=("http://localhost:3000/" "http://localhost:9001/health" "http://localhost:9002/health" "http://localhost:9003/health")
for url in "${URLS[@]}"; do
  ok=0
  for _ in $(seq 1 30); do
    if curl -fsS -o /dev/null "$url"; then ok=1; break; fi
    sleep 2
  done
  if [ "$ok" -ne 1 ]; then echo "UNHEALTHY: $url"; exit 1; fi
  echo "healthy: $url"
done
