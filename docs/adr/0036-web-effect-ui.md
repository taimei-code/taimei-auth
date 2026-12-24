# ADR-0036: 共通画面 SPA を effect/ui で書き、参照用の subtree を持たない

## Status

Accepted (2026-12-24)。判断主体は maintainer。設計の全体は taimei-code/taimei-auth#748、画面の移行は #748 のサブ issue で終えた。Foldkit の package は #802、`repos/foldkit/` は #803、lint の行に残る Foldkit の名前は #804 が消す。この ADR は次の 2 つを置き換える。

- [ADR-0023](./0023-web-foldkit.md) (共通画面 SPA を Foldkit で書く) の全体。変えずに残す決定は下の Decision 2・3・6 に書き直した
- [ADR-0033](./0033-agent-text-kept-only-by-ablation.md) の Decision 2 (`repos/foldkit/` の subtree を残す)。同じ ADR のほかの決定はそのまま有効である

ADR-0023 は ADR-0002 の「router は TanStack Router」節と、ADR-0017 の「web への拡大」節を置き換えていた。この 2 つの節の置き換え先はこの ADR になる。ADR-0002 の「document を読み直す規則」と、ADR-0017 の「SPA の API 契約」節は変えない。

関連: ADR-0002 (配信と document の読み直し)、[ADR-0015](./0015-web-domain-first-directory-structure.md) (domain が先の構成)、[ADR-0025](./0025-web-domain-project-references.md) (domain の境界の型)、[ADR-0026](./0026-source-scan-checks-as-lint-table.md) (lint の表)。

## Context

Foldkit は Effect に合流し、0.x は重大な不具合の修正だけを受ける。後継の effect/ui は effect 4.2.0 (2026-12-02) から `effect` の package に入った。独立した package は無く、Foldkit からの upgrade guide も出ていない。effect/ui の全 module は experimental で、minor release で API が変わり得る。

一方で、effect/ui の文書 (`node_modules/effect/AGENTS.md` と、そこから辿る `ai-docs/`) は package に入っている。Foldkit では見本の code を読むために上流の repo を subtree で置き、入れた版と一致することを試験で確かめていた。effect/ui ではその仕組みが要らない。

## Decision

1. **共通画面 SPA** の画面は effect/ui で書く。状態は component の Model に置き、副作用は Command、Subscription、Mount だけで始める
2. application は `/auth/*` の画面と **アカウント管理画面** (`/account/*`) の 2 つで、1 つの document では 1 つだけが動く。entry (`web/src/main.ts`) が URL の path で選び、build の mode や環境では選ばない。2 つの間の遷移と、認証の状態 (誰の session か、session があるか) が変わった後の遷移は、document を読み直す。理由は ADR-0002 の 2 つのままである。document を離れる関数を import できるのは application だけで、page は結果を event で知らせる
3. ADR-0015 の構成と ADR-0025 の project references を保つ。effect/ui の文書が勧める構成 (slice、code の隣に置く test) は採らない。文書からは、component と Command を 1 file に置く形と、Layer を `Component.provide` で渡し、渡す前の component を `XNoDeps` の名前で export する形だけを採る
4. agent が読む先は `node_modules/effect/AGENTS.md` と同梱の `ai-docs/` の 1 か所にする。上流の repo の写しは持たない。root の `CLAUDE.md` がこの文書を読ませているので、`web/` 向けの指示は足さない (ADR-0033 Decision 5)
5. 取得した値は page の `init` が出す Command で読み、Model に持つ。effect/ui の `queries` (`Query`) と `UiAtom` は使わない。`Query` は古い値を返してから取り直し、使われなくなった値も既定で 5 分持つ。client 側に古い所属の一覧を残さないという ADR-0002 の理由に反する
6. 期待される失敗は message にし、`update` が次を決める。session が切れた時は page が event で application に知らせ、application だけが **共通ログイン画面** へ移す。失敗を message にし忘れた Command は型エラーになる
7. effect/ui が 2 通りの書き方を許す所は 1 通りに決め、lint の表 (ADR-0026) の行で止める

   | 2 通りに書ける所 | 採る形 |
   |---|---|
   | `update` は record でも 1 つの関数でも書ける | tag ごとの handler の record。tag を足すと、handler を書くまで型エラーになる |
   | Command の失敗は、body で message にしても、`Command.match` に通してもよい | body で message にする |
   | handler は `$` の step (`$.evolve(…)` など) でも、素の Model でも返せる | `$` の step |
   | 取得した値は `queries` でも Command でも持てる | Command (Decision 5) |

8. test は `web/src/shared/__tests__/effect-ui-runners.ts` の helper だけで走らせる。解決していない Command を残した test が落ちる検査は、helper を通した時だけ効く。runner は `bun test` のままにする
9. もう一方の application への anchor は、`web/src/shared/ui/external-link-view.ts` だけが作る。`rel="external"` が無いと、`BrowserRouter` が click を横取りし、document を読み直さずに「見つからない」画面を描く
10. `effect` の版は範囲を持たせずに固定し、上げる PR をほかの変更と分ける。effect/ui が style を書く 1 か所は CSP に当たるので `patches/` の patch で替えている。版を上げる時は patch も作り直す

## 移行で決めた形

application ごとに移した。`web/non-production`、`/auth`、`/account` の順に、Foldkit の file を隣の `foldkit/` へ移し、effect/ui の file を元の path に書き、entry を小さい PR で切り替えた。1 つの application に 2 つの書き方が混ざらず、切り替えは revert 1 つで戻せた。

設計の時に作った Foldkit と effect/ui の対応の表は、多くの行がそのまま使えた。外れた行は次のとおり。kit は effect/ui の部品の module (`effect/ui/kit`) を指す。

| 対応の見込み | 実際の形 |
|---|---|
| 確認の dialog は kit の `AlertDialog` | kit の `Dialog`。`AlertDialog` は role が変わり、外側の click で閉じない |
| `Select` は kit の `Select` | native の `<select>`。kit の `Select` は button と listbox で、属性がそろわない |
| `Fieldset` は kit の `Fieldset` | `h.fieldset` と `h.legend`。kit は id と `aria-labelledby` を自分で書く |
| 1 つの path に route を 2 つ並べて、検査に落ちた search を分ける | `Route.redirect` の中で search を decode する。`Route.union` は、必須の search の decode に失敗すると次の route へ進まない |

- 子の component: 親は子の Model を読めず、message も送れない。親は props と key で子を操り、子は event で結果を返す。親が決める state (現在の事業所) は application が持つ
- 事業所の切り替えとページの操作の排他: 事業所の画面が provider `PageOperations` (`web/src/account/page-operations.ts`) に送信中かどうかを報告し、application がそれを読んで切り替えを止める
- dialog: 結果は dialog が閉じ終わった時でなく、閉じ始めた時に親へ返す。閉じる途中で page を離れても結果を失わず、離れた page の dialog を片付ける code も要らない。確認の dialog (`web/src/shared/ui/confirmation-dialog.ts`) の遷移は、`update` の `$` を受けて step を返す。Model の `confirmation` の欄を書くのも、Command を出すのも、親へ知らせるのも module の中で行う。返った step の `.model` から `confirmation` だけを読む形は、lint の行 `confirmation-transition-result-model-not-read` が止める。閉じる要求と閉じ終わりは、画面が `ConfirmationDialog.closeMessages` を message に spread し、`update` の 2 つの tag に `ConfirmationDialog.closeHandlers` の同じ名前の handler を置く。view はこの 2 つの message を自分で配線する。欄の名前の違い、message と handler の置き忘れ、handler の取り違えは型エラーになる。handler を `update` に spread しないのは、spread した generic な関数は TypeScript が型引数を解けず、`update` の要件 (`R`) が `any` に広がるためである (#853)
- 遅れた応答: page は要求の番号 (`visit`) を持たない。page が作り直されると effect/ui が前の page の Command を止めるので、応答は届かない。作り直されない application が持つ現在の事業所だけは、番号で照合する
- `effect` の subpath: 画面は effect/ui のほかに、推測されない乱数の `effect/crypto` (`SecureRandom`) と、ブラウザの保存領域の `effect/persistence` (`KeyValueStore`) を使ってよい。今の画面はどちらも使っていない (2026-12-24 追記。ADR-0023 の Decision 5 から引き継ぐ)
- 途中で止めてはいけない要求: page を離れると Command が止まるので、GET でない要求は、client (`shared/spa-http-client.ts`) の transport が method を見て中断させない。範囲は送信、body の読み取り、時間切れの全体で、上限の 20 秒は変わらない。画面は `Effect.uninterruptible` を書かない。書けるのは、要求の後に続く処理 (application への知らせ、browser がパスキーを作った後の保存) まで守る file だけで、lint の行 `uninterruptible-only-in-request-modules` がその一覧を持つ。成功を application に知らせる要求 (`shared/spa-http-client.ts` の `ANNOUNCED_ENDPOINTS`) は `SpaHttpClient` の型に無い。`account/announced-changes.ts` だけが別の service (`UnannouncedSpaRequests`) から受け取り、`own-account-deleted-signal.ts` と `company-changed-signal.ts` で知らせを付けて画面に渡す。閉じた page の後片付けは要求の終わりを待つが、次の page の表示と送信は待たない (#852)

## 測り直した値

### 規則 54 件の守り方

ADR-0023 と同じく、web の書き方の規則 54 件を 1 件ずつ破り、落ちた仕組みのうち最も強いものを、その規則の段として数えた (2026-12-24、Foldkit の file を消した後)。画面の振る舞いを確かめる test は、規則を守る仕組みに数えない。

| 段 | React (2026-11-05) | Foldkit (#396) | effect/ui (同じ数え方) | effect/ui (厳しい数え方) |
|---|---|---|---|---|
| 構造 (書く対象が無い) | 0 | 13 | 8 | 2 |
| 型 | 4 | 5 | 12 | 12 |
| lint | 4 | 7 | 22 | 22 |
| source を走査する test | 24 | 19 | 5 | 5 |
| 文書だけ | 22 | 10 | 7 | 13 |
| 構造か型の割合 | 7% | 33% | 37% | 26% |

- 2 つの数え方の違いは下の表で † を付けた 6 件である。規則が名指していた道具 (`reactivityKeys` など) は無いが、規則の目的に反する書き方は書ける。#396 はこれを「規則が要らなくなった」として構造に数えた。#396 の行ごとの記録は残っていないので、どの行がそれに当たるかは、残っている合計と、当時の `web/src/CLAUDE.md` に残した 10 件から推定した
- 型の増加は主に ADR-0025 の project references による。lint の増加は ADR-0026 の表による。effect/ui に移したことの効果ではない
- 構造は 13 件から 8 件に減った。そのうち 4 件 (20・21・25・26) は、effect/ui が atom と query を持つために、また書けるようになったものである。lint の行が止める。残る 1 件は #396 の行ごとの記録が無いので特定できない

| # | 規則 | 段 | 止めた仕組み |
|---|---|---|---|
| 1 | domain をまたぐ import は、許した domain だけ | 型 | project references (TS6307) |
| 2 | ほかの domain の `pages` を import できるのは `app` だけ | 型 | 同上 |
| 3 | `shared` は domain を import しない | 型 | 同上 |
| 4 | `lib/`・`components/` を作らない | test | `web-domain-structure.test.ts` |
| 5 | domain の barrel (`index.ts`) を作らない | test | 同上 |
| 6 | `pages/` に置くのは page だけ | test | 同上 |
| 7 | domain の内部は相対 import で書く | 型 | `@/` の alias が web に無い (TS2307) |
| 8 | file の所有者は、変更理由となる業務 domain で決める | 文書 | 無し |
| 9 | 複数の domain が使うことだけを理由に `shared` へ移さない | 文書 | 無し |
| 10 | domain が大きくなったら、技術の種類でなく機能の名前で分ける | 文書 | 無し |
| 11 | web と共有する `@core` の file は、browser で動く依存だけを使う | 型 | `core.json` に無い file の import (TS6307) |
| 12 | SPA の API の client を使うのは、Command を持つ file だけ | lint | `SpaHttpClient` を import できる file を限る行 |
| 13 | `effect/http` を値で import するのは決めた file だけ | lint | `no-effect-http-value-import-in-web` |
| 14 | `fetch` を書かない | lint | `no-fetch-in-web` |
| 15 | better-auth の一覧の読み出しは決めた file だけ | lint | `auth-client-list-only-in-auth-client-read` |
| 16 | better-auth の client が返す `error` を、読み出しの失敗にする | 文書 | 無し |
| 17† | 読み取りの画面は、読み込み中と失敗の表示に共通の部品を使う | 文書 | 無し |
| 18† | 取り直しに失敗しても、前に読んだ行を残す | 文書 | 無し |
| 19 | 更新の Effect を自分で走らせない | lint | `no-effect-run-in-web` |
| 20 | 更新の atom を export しない | lint | `no-query-or-atom-in-web` |
| 21 | `reactivityKeys` を書けるのは決めた file だけ | lint | `effect-subpath-in-web-only-listed` |
| 22† | 一覧を変える更新の後に、一覧を取り直す | 文書 | 無し |
| 23† | MFA の有効化は、リカバリーコードを閉じるまで取り直しを頼まない | 文書 | 無し |
| 24† | 取り直しの完了を待ってから、結果を知らせる | 文書 | 無し |
| 25 | 取り直しを遅らせる道具を使い分ける | lint | `no-query-or-atom-in-web` |
| 26 | 前回の成功値の有無は 1 か所だけが読む | lint | 同上 |
| 27 | 失敗の文言の表は、宣言した失敗をすべて持つ | 型 | `FailureMessages` (TS2741) |
| 28 | 失敗ごとの動きは、すべての失敗に割り当てる | 型 | `toLayer` が残った失敗を拒む (TS377003) |
| 29 | `Cause` から失敗を取り出すのは 1 file だけ | lint | `cause-lookup-only-in-failure-message` |
| 30 | 失敗の `_tag` を直接比べない | lint | `no-tag-comparison-in-web` |
| 31 | `Unauthorized` を失敗の文言の表に書かない | 型 | `FailureMessages` (TS2353) |
| 32 | `Unauthorized` を扱い忘れない | 型 | `toLayer` が残った失敗を拒む (TS377003) |
| 33 | 失敗の cause を捨てない | lint | `no-ignored-cause-in-web` |
| 34 | 失敗の文言は各画面に置く | lint | `failure-messages-not-exported` |
| 35 | MFA の画面は 1 つの失敗の表を共有する | 文書 | 無し |
| 36 | route は `app/*/route.ts` だけが定義する | lint | `route-only-in-route-files` |
| 37 | page は route の値を props で受け、URL を直に読まない | lint | `no-browser-global-outside-command` |
| 38 | `URLSearchParams` を読まない | lint | `no-restricted-globals` |
| 39 | search の検査に失敗した時の既定の値は、route の中で決める | 文書 | 無し |
| 40 | page で `useEffect` を使わない | 構造 | React が無い |
| 41 | 画面を開いた時の取得は `init` に置く | 文書 | 無し |
| 42† | 判定の結果を、1 つの関数が遷移に写す | 文書 | 無し |
| 43 | 遷移の path と search を型で検査する | 型 | route の `href` の引数 (TS2741) |
| 44 | 遷移は route の値で書き、path を文字列で書かない | lint | `href-only-from-route` |
| 45 | `/auth` と `/account` をまたぐ遷移は document を読み直す | 型 | もう一方の application の route を import できない (TS6307) |
| 46 | SPA を離れる遷移は 1 file だけが書く | lint | `leave-spa-only-in-leave-spa` |
| 47 | sign-out で better-auth を呼ぶのは 1 file だけ | lint | `sign-out-only-in-sign-out` |
| 48 | `sonner` を使わない | 構造 | package が無い |
| 49 | web で使う `effect` の subpath は、決めたものだけ | lint | `effect-subpath-in-web-only-listed` |
| 50 | `drizzle-orm`・`pg` を web から import しない | lint | `db-import-only-in-db` |
| 51 | domain の import は循環しない | 型 | project references (TS6307) |
| 52 | `@core` の specifier と同じ path の file を web に置かない | test | `web-domain-structure.test.ts` |
| 53 | `web/src` の直下に、決めた file のほかを置かない | test | 同上 |
| 54 | vite の build の mode を読まない | lint | `no-build-mode-in-web` |

45 は、この測定で穴が見つかった行である。それまでの lint の行は Foldkit の遷移の関数の名前だけを見ていて、effect/ui の `Router` でもう一方の application へ移る code を通していた。Foldkit の file を消す変更 (#801) で、application ごとに project を分け、もう一方の application の route を import すると型検査が落ちるようにした (ADR-0025 の Decision 1 の改訂)。

### Foldkit の lint が止めていた 37 件

`@foldkit/oxlint-plugin` の rule 37 件は Foldkit の書き方を前提にしていて、effect/ui の code に効くのは `no-switch-on-message-tag` など一部だけである。package を消すと、それも効かなくなる。14 件は #780 で測り、型が止めない形をこの repo の lint の行にした。3 件はこの repo の lint の行と重なるか、effect/ui では当てはまらないので落とした。残る 20 件は「effect/ui では書けなくなる」と見込んでいた。測ると、止まったのは 10 件だった。

| 結果 | rule |
|---|---|
| 型が止める (10) | `no-hand-rolled-command-struct`、`prefer-command-mapmessage`、`got-prefix-requires-submodel-payload`、`got-submodel-message-name`、`got-wrapper-carries-only-routing`、`no-child-message-construction-in-root`、`no-direct-submodel-state-update`、`require-fold-for-child-update-result`、`wrap-child-output-in-got-message`、`no-disabling-dev-guardrails` |
| まだ書ける (10) | `command-binding-matches-name`、`command-define-pascal-const`、`no-empty-to-parent-out-message`、`selection-submodel-factory-at-module-scope`、`no-empty-children-array`、`no-empty-commands-array`、`no-spread-in-modify-fields`、`no-duplicate-onmount-per-element`、`mount-factory-must-use-element`、`lazy-view-stable-references` |

まだ書ける 10 件のうち 5 件 (`command-define-pascal-const`、`no-empty-commands-array`、`no-duplicate-onmount-per-element`、`mount-factory-must-use-element`、`lazy-view-stable-references`) は、対象の書き方 (`Command.make`、引数の無い `run()`、Mount、`h.lazy`) が今の web に無い。`command-binding-matches-name` は、Command 52 個を数えて違反が無かった。10 件のための lint の行は足していない。

### 本番の web の JS の合計

`web/dist/assets` の `.js` の合計。

| 時点 | bytes |
|---|---|
| React (main `8fa500c`) | 832,129 |
| Foldkit (#396) | 824,901 |
| `/auth` が effect/ui、`/account` が Foldkit | 992,579 |
| 2 つとも effect/ui (#799) | 779,197 |

## Considered Options

| 案 | 選ばなかった理由 |
|---|---|
| Foldkit 0.x に残る | 新しい機能が入らず、`effect` の 4.2 が Foldkit の peer の範囲から外れる |
| 上流の upgrade guide を待つ | 出る時期が分からず、保守の止まった framework に居る期間が延びる |
| 1 つの PR で全部移す | 約 12,700 行を 1 回で review することになる |
| page ごとに移す | 1 つの application に 2 つの書き方が効き、捨てる橋渡しの code が要る |
| 取得した値を `queries` に置く | 古い一覧が一度表示される (Decision 5) |
| effect/ui の文書の構成 (slice) に替える | framework の移行と構成の移行が 1 つの差分に混ざる |
| 参照用に上流の repo を subtree で置き続ける | 文書が package に入っているので、版を照らす script と試験だけが増える |

## Consequences

- 構造か型で守る割合は同じ数え方で 33% から 37%、厳しい数え方で 26% である。下回っても framework は戻さない。守れない規則は lint の行で止める
- lint の行は framework の API の名前に頼る。framework を替えると、名前を見ている行は気づかないうちに何も止めなくなる。framework か effect の版を替える時は、行ごとに今の書き方で破って確かめる。(2026-12-24 追記) 行が import を止める effect/ui の名前と、`EffectUiMember` の型を付けた名前は、effect から無くなると型エラーになる (#804)。そのほかの名前を見る行は、今も破って確かめる
- 取り直しの時期 (22・23・24) と失敗の後の表示 (18) は、型でも lint でも止まらない。page の Story の test で守る
- effect/ui は experimental なので、`effect` の minor を上げるたびに画面の code を直すことがあり得る
- 通知の role は、`status` から、成功は `dialog`、失敗は `alertdialog` に変わった。読み上げは `aria-live` の領域が行う
