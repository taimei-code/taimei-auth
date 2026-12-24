# ADR-0026: 1 file の source の形で決まる禁止を、lint の表に書く

## Status

Accepted (2026-11-09)。判断主体は maintainer。実装は taimei-code/taimei-auth#398 (親 #381)。root の `CLAUDE.md` にあった、判定を 1 本の述語に集めた時は `containment.test.ts` の静的 tripwire で止める、という規則を置き換える。

## Context

「X を書くのは file F だけ」「この dir は Y を import しない」のような禁止を、source を `grep` で走査する test (`src/__tests__/source-scan.ts`) で守っていた。違反は `bun test` を流すまで分からず、エディタには出ない。規則は書けない形 (構造・型) で守り、守れなければ lint、それも無理なら test で守る、という優先順に合わせて、lint で同じ違反を同じ path で止められる検査を lint に移す。

oxlint 1.90.0 で確かめた振る舞いは次のとおりである。

- `overrides` の 2 つが同じ file に当たり、同じ rule を設定すると、後の設定が前の設定を置き換える (merge しない)
- `overrides` は `extends` を受け付けない
- JS plugin の rule は `context.filename` と `context.sourceCode.getAllComments()` を読める

## Decision

1. 移す単位は `test()` ごとで、基準は「lint の rule が、同じ違反を同じ path で止められるか」である。「X は F だけ」は「F の外で X を書かない」として移し、F で使っていることの確認 (存在) は落とす。存在、件数、2 つの走査の集合の一致、file をまたぐ事実、実行時の値を見る検査は test に残す
2. 移した禁止は `lint/oxlint-plugin.mts` の表 (`ROWS`) に書く。1 行が 1 つの rule (`taimei/<name>`) で、当てる path (`within`)、許す file (`allowedIn`)、見る形 (matcher) と、守る規則の文 (message) を持つ。rule は `.oxlintrc.json` の root の `rules` で有効にし、範囲は行が決める。path は lint する file から上へ辿って最初の `.oxlintrc.json` の dir からの相対 path で比べる
3. 新しい禁止は表に書く。`.oxlintrc.json` の `no-restricted-imports` は今ある group の禁止だけにし、範囲の重なる override を足さない
4. 既存の lint が同じ違反を同じ path で止めている検査は、行を足さず test だけを消す

## Considered Options

| 案 | 選ばなかった理由 |
|---|---|
| plugin の rule を 1 件ずつ書き、範囲と例外は `.oxlintrc.json` の override に書く | 規則と範囲が 2 つの file に分かれる。rule ごとに override を分け忘れると、後勝ちの置き換えで禁止が消える |
| 組み込みの `no-restricted-imports`・`no-restricted-properties` を override に足す | 範囲の重なる override に足すと既存の禁止が置き換わる。避けるには既存の禁止の一覧を写すことになり、写しの同期を忘れる余地が残る |
| test に残す | 違反が `bun test` まで分からない。lint で守れる規則を test で守ることになり、上の優先順に反する |

## Consequences

- lint の rule は `oxlint-disable-next-line` で黙らせられる。test は黙らせられない。directive は書いた人が意図して書くもので diff に残るので、受け入れる
- 表の行の fixture (違反と許す例) は `src/__tests__/oxlint-rules.test.ts` に置く。#398 で移した行の fixture もそこにある。違反の fixture の無い rule があると、同じ file の test が落ちる (#579)
- 移せなかった検査の一覧と理由は #398 の PR に書いた
- #398 より前からあった画面の rule 6 本 (`no-effect-run-in-web` ほか) も、表の行に移した (#638)。`.oxlintrc.json` の override に taimei の rule を書くと、`src/__tests__/static-check-index.test.ts` の test が落ちる

## DB の import の行 (2026-11-10 追記、#431)

`db/` の外から DB に触れる import の禁止は、`.oxlintrc.json` の `no-restricted-imports` の 8 つの override にあった。specifier の完全一致で比べるので、相対 path (`../../db/client`)・subpath (`drizzle-orm/sql`)・`@core/` の綴りと、src の `pg` は通った。例外は `db/CLAUDE.md` の一覧と config の `excludeFiles` に二重にあった。

- matcher の種類 `importTarget` を足した。specifier を repo root からの path に直してから比べる (`@/x` は `x`、`@core/x` は `src/x`、相対 path は lint する file から解決する)。`allowedMatches` には直した後の target を書く
- 禁止と例外を行に移し、`.oxlintrc.json` の db の項を消した。Decision 3 の「今ある group の禁止だけ」のうち、db の禁止は表が持つ
- 例外の file と理由は、行 `db-import-only-in-db` と `db-testing-import-only-in-listed-files` の `allowedMatches`・`allowedIn` と message だけが持つ (ここに写しを置かない)。`testing/**` に `db/testing/*` を許す根拠は ADR-0020 Decision 6・7 と ADR-0022 Decision 9・15 である
- 型だけの import は、`drizzle-orm`・`db/client`・`db/schema` を本番の file で止める。`db/repositories`・`db/transaction` の型は ports が使うので通す。test は値の import だけを止める

## 共通の import の禁止の行 (2026-11-23 追記、#578)

server・契約・e2e・web に共通の import の禁止は、`.oxlintrc.json` の `no-restricted-imports` の 8 つの override にあった。範囲の重なる override は同じ禁止を互いに写していた。写しの数と中身の一致は、oxlint の override の解決 (最後に当たった override が勝つ) を再現する test が確かめていた。

- 禁止と例外を行に移し、`.oxlintrc.json` から `no-restricted-imports` を消した。Decision 3 の「今ある group の禁止だけ」に当たる禁止は無くなり、import の禁止は表だけが持つ。`.oxlintrc.json` に `no-restricted-imports` が戻ると `src/__tests__/static-check-index.test.ts` が落ちる
- 移す前後で、止める import と通す import を変えていない。override の `files` と `excludeFiles` が分けていた範囲ごとに代表の path を選び、その path と import の書き方の組を移す前の oxlint に通して、止まるか通るかを記録した。その結果を `src/__tests__/oxlint-rules.test.ts` の fixture にした (止める import の書き方の一覧は、その test の名前に書いてある)
- source の `oxlint-disable-next-line no-restricted-imports` (2 か所) は、行の `allowedMatches` に移した。例外の file と理由は行だけが持つ
- web 専用の依存の一覧は plugin の `WEB_ONLY_DEPENDENCIES` に置く。行も、`package.json` の依存の分類を突き合わせる test も、この一覧を読む
- 名前付きの import の禁止 (`getSessionCookie`、`Route`、`Dialog` など) は、移す前の `importNames` と同じく、specifier と名前の組で比べる

## 参照の解決の追記 (2026-12-24、#855)

matcher は名前と member の path を source の綴りで比べていた。`const { now } = Date; now()` と `const { runFork } = Effect; runFork(p)` は、`Date.now()` と `Effect.runFork(p)` を止める行を通った。

- plugin (`lint/oxlint-plugin.mts`) は oxlint の scope の情報を使い、member の path を、その名前が指す import か global の名前 (以下、参照先) に直す。辿る形と辿らない形は、`src/__tests__/oxlint-rules.test.ts` の「lint は参照先を辿り」と「lint は…止めず、通る」の test 名が持つ
- 書かれた綴りと参照先の両方で比べ、どちらかが当たれば止める。参照先だけで比べると、変数の名前で対象を見分ける行 (`h.form`、`page.route` など) が外れる。手元で宣言した global と同じ名前も、書かれた綴りが当たれば止まる
- 分割代入の key は member の読み出しとして行に渡す。呼び出しだけを止める member の行 (`callOnly`) は、呼ばずに変数へ取り出す形も止める
- 呼び出しだけを止める名前の行 (`identifier` の `callOnly`) は、行が持つ名前を、書かれた呼び出し先の名前と、参照先の最後の名前の両方と比べる。別名と名前を変えた import の呼び出しを止め、呼ばずに渡す形は通す
- `_tag` の直接の比較と switch を止める行と、`route-href-brand-only-in-route-href` も、同じ参照の解決で比べる
- 止めない条件の判定 (Command の body の中にいるか、事業所の切り替え中かを読んだか、など) は、書かれた綴りだけで比べる。参照の解決は止める範囲だけを広げる
- 呼び出しだけに限らない名前の行 (`identifier`) は参照を解決しない
- browser の global と timer を止める行 (`no-browser-global-outside-command`、`no-timer-clock-random-in-web`) は、`globalThis.setTimeout` のように global の member として書いた読み出しも止める
- 子の component、page の module、現在の事業所の import を追っていた手書きの名前の集合は、同じ参照の解決に置き換えた
