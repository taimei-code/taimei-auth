# ADR-0036: 共通画面 SPA を effect/ui で書き、参照用の subtree を持たない

## Status

Accepted (2026-12-24)。判断主体は maintainer。設計の全体は taimei-code/taimei-auth#748。この ADR は次の 2 つを置き換える。

- 共通画面 SPA を Foldkit で書くと決めた以前の ADR の全体。残す決定は下の Decision 2・3・6 に書いた。共通画面 SPA の router と、取得した値の持ち方も、この ADR が決める
- [ADR-0033](./0033-agent-text-kept-only-by-ablation.md) の Decision 2 (`repos/foldkit/` の subtree を残す)。同じ ADR のほかの決定はそのまま有効である

ADR-0002 の「document を読み直す規則」と、ADR-0017 の「SPA の API 契約」節は変えない。

関連: ADR-0002 (配信と document の読み直し)、[ADR-0015](./0015-web-domain-first-directory-structure.md) (domain が先の構成)、[ADR-0025](./0025-web-domain-project-references.md) (domain の境界の型)、[ADR-0026](./0026-source-scan-checks-as-lint-table.md) (lint の表)。

## Context

Foldkit は Effect に合流し、0.x は重大な不具合の修正だけを受ける。後継の effect/ui は effect 4.2.0 (2026-12-02) から `effect` の package に入った。独立した package は無く、Foldkit からの upgrade guide も出ていない。effect/ui の全 module は experimental で、minor release で API が変わり得る。

一方で、effect/ui の文書 (`node_modules/effect/AGENTS.md` と、そこから辿る `ai-docs/`) は package に入っている。Foldkit では見本の code を読むために上流の repo を subtree で置き、入れた版と一致することを試験で確かめていた。effect/ui ではその仕組みが要らない。

## Decision

1. **共通画面 SPA** の画面は effect/ui で書く。状態は component の Model に置き、副作用は Command、Subscription、Mount だけで始める
2. application は `/auth/*` の画面と **アカウント管理画面** (`/account/*`) の 2 つで、1 つの document では 1 つだけが動く。entry (`web/src/main.ts`) が URL の path で選び、build の mode や環境では選ばない。2 つの間の遷移と、認証の状態 (誰の session か、session があるか) が変わった後の遷移は、document を読み直す。理由は ADR-0002 の 2 つのままである。document を離れる関数を import できるのは application だけで、page は結果を event で知らせる
3. ADR-0015 の構成と ADR-0025 の project references を保つ。effect/ui の文書が勧める構成 (slice、code の隣に置く test) は採らない。文書からは、component と Command を 1 file に置く形と、Layer を `Component.provide` で渡す形だけを採る。渡す前の component (`XNoDeps`) と Message と Command は export しない (試験が見るものは Decision 8)
4. agent が読む先は `node_modules/effect/AGENTS.md` と同梱の `ai-docs/` の 1 か所にする。上流の repo の写しは持たない。root の `CLAUDE.md` がこの文書を読ませているので、`web/` 向けの指示は足さない (ADR-0033 Decision 5)
5. 取得した値は page の `init` が出す Command で読み、Model に持つ。effect/ui の `queries` (`Query`) と `UiAtom` は使わない。`Query` は古い値を返してから取り直し、使われなくなった値も既定で 5 分持つ。client 側に古い所属の一覧を残さないという ADR-0002 の理由に反する
6. 期待される失敗は message にし、`update` が次を決める。session が切れた応答は画面に渡さず、client (`shared/requests.ts`) が `SessionExpiry` に上げる。application だけがそれを購読して **共通ログイン画面** へ移す。失敗を message にし忘れた Command は型エラーになる (2026-12-26 改訂 (#969): 前は page が event で application に知らせていて、同じ分岐と event の中継を画面ごとに書いていた)
7. effect/ui が 2 通りの書き方を許す所は 1 通りに決め、lint の表 (ADR-0026) の行で止める

   | 2 通りに書ける所 | 採る形 |
   |---|---|
   | `update` は record でも 1 つの関数でも書ける | tag ごとの handler の record。tag を足すと、handler を書くまで型エラーになる |
   | Command の失敗は、body で message にしても、`Command.match` に通してもよい | body で message にする |
   | handler は `$` の step (`$.evolve(…)` など) でも、素の Model でも返せる | `$` の step |
   | 取得した値は `queries` でも Command でも持てる | Command (Decision 5) |

8. test は component の interface を通す。component を偽の HTTP の上で動かし、画面に出るもの、送った要求、親へ知らせた event だけを見る。道具は `web/src/shared/__tests__/screen.ts` の 1 つにし、内部の Model や Message を見る `Story` と `Scene` は、API を呼ばない view の部品と開発者ホームの test だけが使う (道具と `Story`・`Scene` の制限は lint の行が止める)。変更の操作に共通の決まり (二重の送信、失敗の文言、時間切れ) は `operation-rules.ts` の `describeOperation` で確かめる。runner は `bun test` のままにする (2026-12-25 改訂: 前は effect/ui の文書の勧めどおり Story と Scene を主にした。同じ振る舞いを Story、Scene、Play、application、e2e の 5 段で見ていて、画面のコードの 2.5 倍の行があった。#863)
9. もう一方の application への anchor は、`web/src/shared/ui/external-link-view.ts` だけが作る。`rel="external"` が無いと、`BrowserRouter` が click を横取りし、document を読み直さずに「見つからない」画面を描く
10. `effect` の版は範囲を持たせずに固定し、上げる PR をほかの変更と分ける。effect/ui が style を書く 1 か所は CSP に当たるので `patches/` の patch で替えている。版を上げる時は patch も作り直す

## 移行で決めた形

- 部品: 確認の dialog は `effect/ui/kit` の `Dialog` を使う (`AlertDialog` は role が変わり、外側の click で閉じない)。選択は native の `<select>` (kit の `Select` は button と listbox で、属性がそろわない)、`fieldset` は `h.fieldset` と `h.legend` で書く。1 つの path で検査に落ちた search を分ける時は、`Route.redirect` の中で decode する (`Route.union` は、必須の search の decode に失敗すると次の route へ進まない)
- 子の component: 親は子の Model を読めず、message も送れない。親は props と key で子を操り、子は event で結果を返す。親が決める state (現在の事業所) は application が持つ
- 事業所の切り替えとページの操作の排他: 事業所の画面が provider `PageOperations` (`web/src/account/page-operations.ts`) に送信中かどうかを報告し、application がそれを読んで切り替えを止める。報告は `reportingOperations` で作り、送信中の欄を挙げ忘れると型エラーになる (#1083)。切り替えている間と読み直している間は、事業所の画面の操作を始められない
- 現在の事業所: 読み込めなかった時と、所属の一覧が空なのに現在の事業所の id がある応答は、「無い」とは別の「取得できなかった」状態にする。所属は読めたが現在の事業所が決まっていない時 (id が null か一覧に無い) は「未選択」とし、事業所を選ぶ欄を出す
- dialog: 結果は dialog が閉じ終わった時でなく、閉じ始めた時に親へ返す。閉じる途中で page を離れても結果を失わず、離れた page の dialog を片付ける code も要らない。確認の dialog (`web/src/shared/ui/confirmation-dialog.ts`) の遷移は、`update` の `$` を受けて step を返す。Model の `confirmation` の欄を書くのも、Command を出すのも、親へ知らせるのも module の中で行う。返った step の `.model` から `confirmation` だけを読む形は、lint の行 `confirmation-transition-result-model-not-read` が止める。閉じる要求と閉じ終わりは、画面が `ConfirmationDialog.closeMessages` を message に spread し、`update` の 2 つの tag に `ConfirmationDialog.closeHandlers` の同じ名前の handler を置く。view はこの 2 つの message を自分で配線する。欄の名前の違い、message と handler の置き忘れ、handler の取り違えは型エラーになる。handler を `update` に spread しないのは、spread した generic な関数は TypeScript が型引数を解けず、`update` の要件 (`R`) が `any` に広がるためである (#853)
- 変更の後の取り直し: 同時に 1 つだけ走らせる。`shared/reload.ts` が前の取り直しを止めて新しい取り直しを始め、まだ知らせていない変更を、起きた順に Model の `awaitingReload` に持つ。取り直しが終わった時に、たまった変更をすべて知らせる。画面は要求の番号を持たない (2027-01-01 改訂 (#1083)。前は画面ごとに番号を比べていて、新しい一覧が出ているのに再読み込みを頼むことがあった)。作り直した page に前の page の応答が届かないのは、effect/ui が前の page の Command を止めるためである
- `effect` の subpath: 画面は effect/ui のほかに、推測されない乱数の `effect/crypto` (`SecureRandom`) と、ブラウザの保存領域の `effect/persistence` (`KeyValueStore`) を使ってよい
- 通信の決まり: 画面の要求は、SPA の API も better-auth も、`shared/requests.ts` が作る client を通る。client は次の 4 つをすべての要求に掛け、画面の側では外せない (2027-01-01 改訂 (#1083)。前は画面が変更と取得を 1 つずつ包んでいて、包み忘れても型も試験も落ちなかった)
  - 応答の上限は body の読み取りまで含めて 20 秒にする
  - session が切れた応答は、画面に渡さない (Decision 6)。better-auth のログインとログアウトだけは、401 も失敗として画面に返す
  - 変更 (SPA の API では GET でない要求) は application の側で走らせ、page を離れても最後まで送る
  - 取得は、送信中の変更がすべて済むのを待ってから送る。作り直した page が変更の前の状態を出さないためである (#473、#926、#1022、#1023)

  写真の本体は保存先の Blob へ直に送るので、この client を通らない。上限と、page を離れた後の続きは `account/avatar-upload.ts` が持つ
- 要求の後に続く処理: application への知らせと、browser がパスキーを作った後の保存は、page を離れても最後まで行う。画面は `Effect.uninterruptible` を書かない。書ける file の一覧は lint の行 `uninterruptible-only-in-request-modules` が持つ。成功を application に知らせる要求 (`shared/spa-http-client.ts` の `ANNOUNCED_ENDPOINTS`) は `SpaHttpClient` の型に無い。`account/announced-changes.ts`・`mfa/mfa-changes.ts`・`passkey/passkey-changes.ts` だけが別の service (`UnannouncedSpaRequests`) から受け取り、`own-account-deleted-signal.ts` と `shared/left-page-signal.ts` で知らせを付けて画面に渡す。退会の成功は、表示中の page に関係なく application が受ける。この処理がある要求では、閉じた page の後片付けは要求の終わりを待つが、次の page の表示と送信は待たない (#852)。browser がパスキーの確認を出している間は送信中の要求が無いので、取得は待たない。登録が済んだ時に読み直す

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

- 構造か型で守る割合は、web の書き方の規則 54 件を 1 件ずつ破って測ると、同じ数え方で Foldkit の 33% から 37% になり、厳しい数え方では 26% である (2026-12-24)。下回っても framework は戻さない。守れない規則は lint の行で止める
- 型と lint と source を走査する test が止めず、文書だけで守る規則: 複数の domain が使うことだけを理由に `shared` へ移さない。読み取りの画面は読み込み中と失敗の表示に共通の部品を使う。取り直しに失敗しても、前に読んだ行を残す。一覧を変える更新の後に、一覧を取り直す。MFA の有効化は、リカバリーコードを閉じるまで取り直しを頼まない。取り直しの完了を待ってから、結果を知らせる。MFA の画面は 1 つの失敗の表を共有する。search の検査に失敗した時の既定の値は route の中で決める。画面を開いた時の取得は `init` に置く。判定の結果は 1 つの関数が遷移に写す
- 本番の web の JS の合計 (`web/dist/assets` の `.js`) は、Foldkit の 824,901 B から 779,197 B になった (#799)
- lint の行は framework の API の名前に頼る。framework を替えると、名前を見ている行は気づかないうちに何も止めなくなる。framework か effect の版を替える時は、行ごとに今の書き方で破って確かめる。行が import を止める effect/ui の名前と、`EffectUiMember` の型を付けた名前は、effect から無くなると型エラーになる (#804)。そのほかの名前を見る行は、破って確かめる
- Foldkit の lint (`@foldkit/oxlint-plugin`) が止めていた形のうち、型でも止まらず、この repo の lint の行にもしていないものがある。今の web に違反は無い (#780)
- 取り直しの時期と失敗の後の表示は、型でも lint でも止まらない。page の test で守る
- effect/ui は experimental なので、`effect` の minor を上げるたびに画面の code を直すことがあり得る
- 通知の role は、`status` から、成功は `dialog`、失敗は `alertdialog` に変わった。読み上げは `aria-live` の領域が行う
