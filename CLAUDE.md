# taimei-auth

## 共通境界

- consumer 向けの機能は、先に SDK または公開 endpoint の interface を設計する。

## リポジトリ共通規則

- 検査結果を呼び出し側が再判定している述語は、boolean を返すのをやめる。同じ式で narrowing するなら型述語にし (例: `isBoundaryError`)、結果を関数の境界の外へ渡すなら parse した値にする (例: `parseClientFacingError`)。再判定または cast が 1 行も消えないなら導入しない。
- 判定を 1 本の述語に集めた時は、`lint/oxlint-plugin.mts` の表に、ほかの file での直接の比較や呼び出しを止める行を足す。構造や型で書けなくした時は、行を置かない。

## 検証

- 変更を終える前に `bun run check` を走らせる。画面か e2e の対象を触ったら `bun run test:e2e` も走らせる。

## Effect

コードを書く前に `node_modules/effect/AGENTS.md` を最後まで読み、書く API に関わるリンク先を辿る (v4 の API は学習データの v3 と違う)。そこに無い API は `node_modules/effect/src` を検索する。
