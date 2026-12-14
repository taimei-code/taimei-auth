#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")/.."
out_dir="$PWD/staging-bundle"

bun run build:packages
bun run build:web:non-production
(cd testing && bunx wrangler versions upload staging-worker.ts --config wrangler.jsonc --dry-run --outdir "$out_dir")
bash scripts/check-consumer-entrypoint-export.sh staging-bundle/staging-worker.js
