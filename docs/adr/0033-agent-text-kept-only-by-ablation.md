# ADR-0033: agent 向けの text は、事前登録したアブレーションで得点を上げたものだけを置く

## Status

Accepted (2026-12-05)。判断主体は maintainer。[ADR-0023](./0023-web-foldkit.md) の Decision 5 のうち、Foldkit の skill を `.claude/skills/` に置くことと、`web/src/CLAUDE.md` で skill を読み込ませることを置き換える。[ADR-0027](./0027-rule-source-is-the-violation-message.md) (型・lint・test が止める規則を CLAUDE.md に書かない) はそのまま有効である。

(2026-12-24 追記) Decision 2 (`repos/foldkit/` の subtree を残す) は [ADR-0036](./0036-web-effect-ui.md) が置き換えた。ほかの決定はそのまま有効である。

(2026-12-24 追記) Decision 1 の「追跡する file が無いこと」を固定する試験は、`src/__tests__/static-check-index.test.ts` に移した (#803)。

## Context

agent 向けの text は、毎回読み込まれる root の `CLAUDE.md` と、その dir の file を読むと読み込まれる scope の `CLAUDE.md` (計 7,309 B)、説明だけが毎回読み込まれる `.claude/skills/` の 4 skill (本文は約 246 KB。generate-program だけで 209 KB)、`CLAUDE.md` が指す ADR・GLOSSARY・QA-MR だった。どれが書く code を良くしているかは測っていなかった。

先に、仕組みで止められる規則を lint の行と test に移し、その文を `CLAUDE.md` から消した (stage の名前の分岐、web の build 設定の path、Hono の route の登録順、`drizzle/` 直下の SQL、test の file の置き場)。残った text について、削減の規則を事前登録したアブレーションを行った。

- 課題: #529 (共通画面 SPA の API の要求の時間切れを画面に出す)。土台は PR #673 の直前の code で、履歴と remote を持たない新しい repo に置いた
- 条件: A (全部)、B (A から skill を除く)、C (最小の root の `CLAUDE.md` だけ)。各 3 回、`claude-opus-5-5` で独立に実行した
- 採点: run の code の差分だけを伏せた label で同じ採点用の tree に当て、PR #673 の e2e 6 本 (時間切れ 3、時間切れを出さない 3)、同じ file の既存の e2e、typecheck・lint、`bun test` を走らせた (0–9 点)。別の model (`claude-sonnet-5-5`) が差分だけを見て 3 項目を採点した (0–3 点)
- 削減の規則: 大きい集合の中央値が小さい集合の中央値を 2 点以上上回らなければ、大きい集合の差分を消す。4 つの skill (foldkit、generate-program、audit-program、fallow) は 1 単位として試した

事前登録した採点の得点:

| 条件 | 得点 (3 run) | 中央値 |
|---|---|---|
| A | 10, 10, 10 | 10 |
| B | 10, 12, 11 | 11 |
| C | 12, 11, 12 | 12 |

- 得点の差は、測れる差ではない。A2 の 0 点の 2 項目 (lint、既存の e2e) は、採点で probe の e2e の file を上書きしたため、A2 が書いた e2e が使っていた export が使われなくなったことによる。A2 自身の tree では lint が通る
- A の 2 run は `Skill` tool で foldkit・generate-program・audit-program を読み込み、残る 1 run は `cat` で本文を読んだ。fallow の skill はどの run も開かなかった。B の run の transcript に現れた scope の `CLAUDE.md` は `web/src/CLAUDE.md` だけだった
- 入力の token は、A の中央値が 29.9 M、B が 17.4 M、C が 26.5 M で、text の量とそろわなかった
- 判定 model は 9 本すべてに 3 点を付け、条件を見分けなかった
- 落ちた probe の多くは、時間切れの文言を出しながら、画面ごとの「〜を取得できませんでした。」を共通の文言で置き換えたことによる (9 run 中 5 run)。この 2 つの文言を外した probe では、9 run すべてが 6 本を通した (事後の感度分析。結論は変わらない)
- run の費用は A が 12.6–15.9 USD、B が 9.9–13.1 USD、C が 13.1–17.4 USD だった
- 事前登録から外れた点: 判定の prompt の hash は実行の開始後 (結果を見る前) に固定した。文言を外した probe は事後に足した。判定 model の採点は全 run で満点になり、差を測る役に立たなかった

## Decision

1. `.claude/skills/` に skill を置かない。`src/__tests__/foldkit-reference.test.ts` が、追跡する file が無いことを固定する。Foldkit の API と形の誤りは、型、`@foldkit/oxlint-plugin`、lint の表が止める
2. `repos/foldkit/` の subtree は残す。agent が見本の code と source を読む先である。`scripts/update-foldkit-reference.sh` は subtree だけを上げる
3. B の run が読んだ text のうち、C に無いものを消した: `web/src/CLAUDE.md` 全体、root の `CLAUDE.md` の ADR・GLOSSARY・QA-MR への参照。ADR・GLOSSARY・runbook・QA-MR の本文は人の記録として残す
4. 課題が試さなかった text (`src/`・`db/`・`e2e/`・`infra/`・`packages/auth-client/` の `CLAUDE.md`) は未検証として残す。消すかどうかは、その領域の課題で同じ手順を踏んで決める
5. agent 向けの text を足す時は、同じ手順 (事前登録した削減の規則、条件ごとに 3 run、伏せた label での採点) で得点を上げることを示す。繰り返し起きた失敗の型は、本文でなく test か lint にする

## Considered Options

| 案 | 選ばなかった理由 |
|---|---|
| skill を残し、`web/src/CLAUDE.md` の読み込みの指示だけ消す | skill は読み込みの指示が無くても agent の一覧に載り、A の 3 run はどれも本文を読んだ。それでも得点は B と C を上回らなかった |
| 判定 model の採点だけで決める | 9 本すべてに満点を付け、条件を見分けなかった |
| 課題が試さなかった scope の `CLAUDE.md` も消す | 得点の差を測っていない text を、測った text と同じ根拠で消すことになる |

## Consequences

- 毎回の文脈から、skill の一覧の 4 行と、読めば 200 KB を超える本文が消える。root と scope の `CLAUDE.md` は計 4,531 B になった
- QA-MR を実施するという root の指示が消えた。QA-MR の契機の表は `docs/qa/manual-regression.md` と `src/__tests__/manual-regression-triggers.test.ts` に残る。マージ前に実施することは、PR の template か CI で求める必要がある
- 評価は 1 つの web の課題で、各条件 3 run である。得点の差は小さく、残した text の価値は示していない。示したのは、消した text が得点を上げなかったことである
