#!/usr/bin/env bash
label=$1; shift; s=$(date +%s%N); "$@"; code=$?; e=$(date +%s%N); printf 'POC-TIME %s\t%s\texit=%s\n' "$(awk "BEGIN{printf \"%.2f\", ($e-$s)/1e9}")" "$label" "$code"; exit $code
