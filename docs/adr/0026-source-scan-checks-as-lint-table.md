# ADR-0026: 1 file の source の形で決まる禁止を、lint の表に書く

## Status

Accepted (2026-11-09)。判断主体は maintainer。実装は taimei-code/taimei-auth#398 (親 #381)。表の形は #863 で書き直した (2026-12-25)。

## Context

「X を書くのは file F だけ」「この dir は Y を import しない」のような禁止を、source を `grep` で走査する test で守っていた。違反は `bun test` を流すまで分からず、エディタには出ない。規則は書けない形 (構造・型) で守り、守れなければ lint、それも無理なら test で守る、という優先順に合わせて、lint で同じ違反を同じ path で止められる検査を lint に移す。

oxlint の `overrides` は 2 つが同じ file に当たって同じ rule を設定すると、後の設定が前の設定を置き換える (merge しない)。範囲の重なる override を足すと、前の禁止が気づかないうちに消える。

## Decision

1. 移す単位は `test()` ごとで、基準は「lint の rule が、同じ違反を同じ path で止められるか」である。「X は F だけ」は「F の外で X を書かない」として移す。存在、件数、2 つの走査の集合の一致、file をまたぐ事実、実行時の値を見る検査は test に残す
2. 禁止は `lint/rules/` の表に書く。1 行が 1 つの rule (`taimei/<name>`) で、当てる path (`in`)、許す file (`by`)、file ごとに許す値 (`allow`)、見る形 (`calls`・`reads`・`module` などの宣言か、関数の `check`)、守る規則の文 (`message`)、足した理由 (`guards`。ADR-0037)、違反の例 (`bad`) と通る例 (`ok`) を持つ
3. 違反の例は型で必須にし、`src/__tests__/oxlint-rules.test.ts` が、その行だけで止まり、許す file と通る例では止まらないことを確かめる。名指しで許す file は許さなければ止まることも確かめるので、役目の終わった例外は残らない。行が名指す path (`by`、`allow` の key、`in`) と module (`module`、`anyModule`、`check` が条件に使う `checkedModules`) が repo に無ければ、同じ test が落ちる。書き方を変えた違反 (別名、分割代入など) の例だけは、その test が持つ
4. `oxlint.config.mts` は、表の名前からすべての rule を有効にする。import の禁止を `no-restricted-imports` に書かず、taimei の rule を override に書かない
5. 構造か型で書けなくした規則は行を消す

## 比べ方

- path は lint する file から上へ辿って最初の `oxlint.config.mts` がある dir からの相対 path で比べる
- import の行き先は specifier を repo root からの path に直してから比べる (`@/x` は `x`、`@core/x` は `src/x`、相対 path は lint する file から解決する)。綴りを変えても行は外れない
- repo の module を止める行は、`module` (値の import) か `anyModule` (型だけの import と型の位置の `import()` も) に module の path を書き、正規表現で指さない。path に拡張子は書かず、行き先の拡張子と末尾の `/index` は落として比べる。`db/testing/**` は dir の下の全部と dir への import に当たる。特定の名前の import だけを止める時は `{ from, names }` を書く。npm の package と `effect/*` は `packages`・`valueImport`・`anyImport`・`target`・`anyTarget` で見る
- 型だけの import は `drizzle-orm`・`db/client`・`db/schema` を本番の file で止める。`db/repositories`・`db/transaction` の型は service の型に使うので通す
- 名前と member の path は書かれた綴りと、oxlint の scope の情報で辿った参照先 (その名前が指す import か global の名前) の両方で比べ、どちらかが当たれば止める (#855)。参照先だけで比べると、変数の名前で対象を見分ける行 (`h.form`、`page.route` など) が外れる
- 止めない条件の判定 (Command の body の中にいるか、事業所の切り替え中かを読んだか、など) は、書かれた綴りだけで比べる。参照の解決は止める範囲だけを広げる
- 辿る形と辿らない形は、`src/__tests__/oxlint-rules.test.ts` の「lint は参照先を辿り」の test が持つ

## Considered Options

| 案 | 選ばなかった理由 |
|---|---|
| plugin の rule を 1 件ずつ書き、範囲と例外は lint の設定の override に書く | 規則と範囲が 2 つの file に分かれる。rule ごとに override を分け忘れると、後勝ちの置き換えで禁止が消える |
| 組み込みの `no-restricted-imports`・`no-restricted-properties` を override に足す | 範囲の重なる override に足すと既存の禁止が置き換わる。避けるには既存の禁止の一覧を写すことになり、写しの同期を忘れる余地が残る |
| 例を test の file に置く (2026-12-25 までの形) | 行と例が離れ、行を足した時に例を書き忘れる。例の file は表より長くなり、行の意図を読むのに 2 つの file を開く |
| test に残す | 違反が `bun test` まで分からない。lint で守れる規則を test で守ることになり、上の優先順に反する |

## Consequences

- lint の rule は `oxlint-disable-next-line` で黙らせられる。test は黙らせられない。directive は書いた人が意図して書くもので diff に残るので、受け入れる
- 例外の file と理由は行の `by`・`allow` と message だけが持つ (文書に写しを置かない)
