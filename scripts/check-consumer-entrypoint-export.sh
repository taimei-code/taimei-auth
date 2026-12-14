#!/usr/bin/env bash
set -euo pipefail

worker_file="${1:?usage: scripts/check-consumer-entrypoint-export.sh <worker file>}"
consumer_entrypoint_name="ConsumerEntrypoint"

[ -s "$worker_file" ] || { echo "FATAL: $worker_file is missing or empty; cannot check its exports" >&2; exit 1; }

export_lists_of_worker="$(perl -0777 -ne 'print "$1,\n" while /^export \{([^}]*)\}/mg' "$worker_file")" || { echo "FATAL: perl failed to read the export lists of $worker_file; cannot check its exports" >&2; exit 1; }

tr ',' '\n' <<< "$export_lists_of_worker" | grep -E "(^|[[:space:]])${consumer_entrypoint_name}[[:space:]]*\$" > /dev/null || { echo "FATAL: $worker_file does not export $consumer_entrypoint_name; consumer apps call the consumer API through it" >&2; exit 1; }
