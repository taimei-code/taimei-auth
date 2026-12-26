#!/usr/bin/env bash
export TAIMEI_AUTH_TREE_WITH_FRESH_SDK=$PWD; s=$(date +%s%N); pids=()
for i in 1 2 3 4; do DATABASE_URL=postgres://postgres:password@127.0.0.1:5432/w$i bun test --shard=$i/4 >"/tmp/s$i.log" 2>&1 & pids+=($!); done
rc=0; for p in "${pids[@]}"; do wait "$p" || rc=1; done
echo "POC-TIME $(awk "BEGIN{printf \"%.2f\", ($(date +%s%N)-$s)/1e9}")	bun test, 4 shards on one runner	rc=$rc"
for i in 1 2 3 4; do grep -E '^Ran |^\(fail\)' "/tmp/s$i.log"; done; exit 0
