#!/usr/bin/env bash
set -euo pipefail

tsc="${1:?usage: scripts/typecheck-web-domain-projects.sh <tsc executable> <project>}"
project="${2:?usage: scripts/typecheck-web-domain-projects.sh <tsc executable> <project>}"

"$tsc" -b "$project" --force
