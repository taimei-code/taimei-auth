#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."

bunx playwright install --only-shell chromium

if [[ "$(uname)" == Linux && -z "$(fc-list :lang=ja)" ]]; then
  fonts="${XDG_DATA_HOME:-$HOME/.local/share}/fonts"
  mkdir -p "$fonts"
  cp e2e/fonts/NotoSansJP-Regular.otf "$fonts/"
  fc-list :lang=ja | grep .
fi
