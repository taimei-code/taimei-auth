#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."

newest=$(grep -o '"tag": "[0-9]*' drizzle/meta/_journal.json | tail -1 | grep -o '[0-9]*$')
if [[ ! -f "drizzle/meta/${newest}_snapshot.json" ]]; then
  echo "最後の migration の snapshot (drizzle/meta/${newest}_snapshot.json) が無い。このまま作ると全部の表を作り直す SQL になる。git restore drizzle/meta で戻してから流し直す" >&2
  exit 1
fi

node_modules/.bin/drizzle-kit generate "$@"
find drizzle/meta -name '*_snapshot.json' | sort | sed '$d' | xargs rm -f
