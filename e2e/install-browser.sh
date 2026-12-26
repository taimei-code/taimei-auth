#!/usr/bin/env bash
set -euo pipefail

japanese_font_url=https://raw.githubusercontent.com/notofonts/noto-cjk/523d033d6cb47f4a80c58a35753646f5c3608a78/Sans/SubsetOTF/JP/NotoSansJP-Regular.otf
japanese_font_sha256=dff723ba59d57d136764a04b9b2d03205544f7cd785a711442d6d2d085ac5073

bunx playwright install --only-shell chromium

if [[ "$(uname)" == Linux && -z "$(fc-list :lang=ja)" ]]; then
  fonts="${XDG_DATA_HOME:-$HOME/.local/share}/fonts"
  mkdir -p "$fonts"
  curl -fsSL --retry 3 --max-time 20 -o "$fonts/NotoSansJP-Regular.otf" "$japanese_font_url"
  echo "$japanese_font_sha256  $fonts/NotoSansJP-Regular.otf" | sha256sum -c -
  fc-list :lang=ja | grep .
fi
