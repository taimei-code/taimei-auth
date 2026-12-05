#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")/.."

version="$(node -p "require('./package.json').devDependencies.foldkit")"
[[ "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || { echo "error: package.json の foldkit ($version) は範囲を持たない版 (x.y.z) にする" >&2; exit 2; }

readonly SUBTREE_DIR=repos/foldkit
subtree_version="$(node -p "require('./$SUBTREE_DIR/packages/foldkit/package.json').version")"
if [[ "$subtree_version" != "$version" ]]; then
  git diff-index --quiet HEAD -- || { echo "error: git subtree pull は未 commit の変更があると動かない。package.json の版の変更を commit してから走らせる" >&2; exit 1; }
  git subtree pull --prefix="$SUBTREE_DIR" https://github.com/foldkit/foldkit.git "foldkit@$version" --squash \
    -m "$SUBTREE_DIR を foldkit@$version に上げる"
fi

echo "$SUBTREE_DIR を foldkit@$version にした"
