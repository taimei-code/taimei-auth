#!/usr/bin/env bash
set -euo pipefail

usage="usage: scripts/build-production-tree.sh <empty dir to create the production tree in> [--worktree]"
tree_dir="${1:?$usage}"
tree_source="${2:-HEAD}"
[[ "$tree_source" == HEAD || "$tree_source" == --worktree ]] || { echo "$usage" >&2; exit 2; }
mkdir -p "$tree_dir"
tree_dir="$(cd "$tree_dir" && pwd)"
[[ -z "$(ls -A "$tree_dir")" ]] || { echo "error: $tree_dir is not empty. Pass a new or empty dir so that files from an earlier tree are not reused." >&2; exit 2; }

cd "$(dirname "$0")/.."

EXCLUDED_FROM_PRODUCTION=(testing web/non-production db/testing repos)

pathspecs=()
for dir in "${EXCLUDED_FROM_PRODUCTION[@]}"; do pathspecs+=(":(exclude)$dir"); done

if [[ "$tree_source" == --worktree ]]; then
  echo "Building production from the working tree (tracked and untracked files that git does not ignore) without ${EXCLUDED_FROM_PRODUCTION[*]}. Use this only to check uncommitted changes; CI and deploy build from HEAD."
  git ls-files -z --cached --others --exclude-standard -- . "${pathspecs[@]}" |
    while IFS= read -r -d '' path; do
      if [[ -e "$path" || -L "$path" ]]; then printf '%s\0' "$path"; fi
    done |
    tar --null -T - -cf - | tar -x -C "$tree_dir"
else
  commit="$(git rev-parse HEAD)"
  echo "Building production from HEAD ($commit) without ${EXCLUDED_FROM_PRODUCTION[*]}. Uncommitted changes are not included."
  git archive "$commit" -- . "${pathspecs[@]}" | tar -x -C "$tree_dir"
fi

cd "$tree_dir"
if ! {
  bun install --frozen-lockfile --ignore-scripts &&
    (cd packages/auth-client && bun run build) &&
    bun run build:web &&
    bunx wrangler versions upload --dry-run --outdir production-bundle
}; then
  echo "FATAL: the production build failed in a tree without ${EXCLUDED_FROM_PRODUCTION[*]}. Production code must not import them. Do not move the code into src/ or shorten the exclusion list to make this pass (docs/adr/0021-production-code-knows-no-environment.md)." >&2
  exit 1
fi

bash scripts/check-production-bundle.sh production-bundle web/dist
