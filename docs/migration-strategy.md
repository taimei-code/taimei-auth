# Migration Strategy

Dual Read/Write の手順を、必要になった時のための playbook として残す。SDK v1.0 の contract を凍結した後、proto に breaking change を入れる際の段階移行手順である。

## いつ書くか / 発動条件

以下のいずれかに該当した時に、この文書に従って実装を始める。それまでこの文書は休眠状態でよい。

| トリガー | 想定シナリオ |
|---|---|
| 別 IdP への移行 | better-auth から Keycloak / Auth0 / 自前実装等へ切り替える時 |
| proto v2 への切替 | v1 contract に互換性のない変更を入れる必要が出た時 (新しい session 表現 / Become support / Multi-tenant 等) |
| 2 番目の consumer が SDK 接続 | taimei 以外のプロダクトが `@taimei-code/auth-client` を採用する時。新しい consumer が v2 を必要とし taimei が v1 のままなら並行運用が必要になる |

## 戦略 (高レベル)

freee の authenticator gem `PekozRunner` パターンの縮小版を採用する。実装規模は freee の 1/10 程度である。

### 段階 1: Dual Read

新旧両方の endpoint / payload を read できるようにする。

- SDK 内の proto の版の切り替え (`USE_LEGACY_PROTO` 等) を、環境変数または build flag で行う
- consumer は `if (FLAG) verifySessionV1() else verifySessionV2()` で分岐する
- proto v1 / v2 を**同時に generate** して両方を import する (`src/gen/v1/*` + `src/gen/v2/*`)

### 段階 2: Dual Write

新旧両方を書き込む期間を設ける (session 発行 / revision update 等の write path)。

- write 側 (taimei-auth) で v1 / v2 両方の store を更新する
- v1 reader が読めること、v2 reader も読めることを invariant として check する
- production traffic で 1〜2 週間並行 write し、エラー率を監視する

### 段階 3: 切替

- consumer (taimei) を v2 のみ読むように deploy する
- v1 reader を deprecated 警告にする
- 1〜2 週間問題なければ v1 write を停止する

### 段階 4: 削除

- v1 endpoint / proto / dual write code を削除する
- SDK の major 版を 1 つ進める

## proto 互換性ルール (v1.0 凍結後の運用)

CI の `scripts/check-sdk-breaking.sh` が `buf breaking --against <main>` を `FILE` の規則 (`buf.yaml`) で走らせ、次の変更を見つける。見つけた時は、`packages/auth-client/package.json` の major が main より上がっていなければ CI を落とす。`WIRE` の規則は rpc と service の削除を見ないので使わない。生成した TypeScript は rpc・service・field の名前をそのまま型と property の名前にするので、送受信するデータの形が同じでも名前の変更は SDK の破壊的変更になる:

- field 番号の再利用禁止 (`reserved` で保護)
- enum 値の削除禁止 (`reserved` で保護)
- message・service・rpc・field の削除と名前の変更禁止
- field の型変更禁止 (int32 → string 等)
- oneof からの field の抜き出し禁止

TypeScript の型だけの破壊的変更は buf に出ない。そのうち export の名前と意味 (値か型か) の削除は、次の「SDK の export」の検査が見つける。型を狭める変更と引数を足す変更は、どの検査も見つけない。検査が何も見つけない変更で、人が見つけて major を上げるのも正しい。

許容される変更:

- 新規 field の追加 (未使用の field number を消費する)
- 新規 message / service / rpc の追加
- `optional` キーワードの追加 (proto3 optional)
- comment / deprecation marker の追加

### consumer の API 契約

同じ script が **consumer の API 契約** (`packages/auth-client/src/consumer-api.ts`) にも同じ規則を当てる ([ADR-0035](./adr/0035-consumer-api-by-httpapi-and-named-entrypoint.md) の Decision 6)。検査は `packages/auth-client/checks/consumer-api-breaking.ts` で、どの変更を壊れとみなすかは `packages/auth-client/checks/__tests__/breaking-changes.test.ts` の fixture が決める。

検査が扱うのは `packages/auth-client/checks/breaking-changes.ts` の `SUPPORTED_KINDS` にある schema の種類だけで、ほかの種類を使う契約は判定できないとして返す。種類を足す時は `SUPPORTED_KINDS` に足し、その種類の fixture を試験に足す。fixture が無いと型エラーになる。

正規表現どうしの包含は判定できないので、pattern を変えると、ゆるめても強めても壊れとして扱う。壊れでないと確かめた時も、major を上げて通す。

検査は exit code で 3 つの結果を返し、script がそれを読む。破壊的変更なしは 0、ありは 100 (`buf breaking` と同じ)、判定できないはそれ以外である。判定できない時は SDK の major を上げても CI を落とす。main の契約を今の `effect` で読めない時 (`effect` の版を上げた、契約の file を動かした) は、判定できないにせず 100 を返す。major を上げれば通る。判定できないにすると、その PR はどう直しても CI を通らないためである。

### SDK の export

同じ script が SDK の公開の export にも同じ規則を当てる ([ADR-0028](./adr/0028-sdk-public-interface.md) の Decision 3)。検査は `packages/auth-client/checks/export-surface-breaking.ts` である。`packages/auth-client/package.json` の `exports` にある subpath ごとに、main と今の `packages/auth-client/api/*.d.ts` の export の名前と意味 (値か型か) を TypeScript の checker で読み、main にあって今に無い組を壊れとして見つける:

- export の削除と名前の変更
- subpath ごとの削除
- 値の export を型だけにする変更 (値と型を兼ねる class や enum を型だけにするのも同じ)

足すだけの変更は見つけない。`export * from` を `export type * from` にして値を消す変更も見つけない。壊れは `<subpath> の <名前> (値|型) が無い` と stderr に出る。型を狭める変更と引数を足す変更は名前に出ないので、この検査の範囲の外である。

`api/` は commit した公開の `.d.ts` の写しで、SDK の試験が build した `dist/*.d.ts` と同じであることを確かめるので、検査に build は要らない。`./gen/…` のように写しの中で辿れない名前付きの再 export は、値と型の両方として読む。main と今で同じ扱いになるので、誤った壊れを出さない。辿れない module からの `export *` は名前を出さないので、名前付きの再 export との書き換えを壊れと読み、その module の名前の削除は見つけない。`gen/` の形は `buf breaking` が見る。

exit code の 3 つの結果は consumer の API 契約と同じである。判定できないのは、main が `api/` を持たない時、checker が動かない時、`exports` の `types` が `./dist/<name>.d.ts` の形でない時である。判定できない時は SDK の major を上げても CI を落とす。

検査は `typescript/unstable/async` の API に依存する。TypeScript を上げてこの API が変わると、`packages/auth-client/checks/__tests__/export-surface.test.ts` が落ち、CI の検査も判定できないで終わるので気付く。`typescript/unstable/sync` は Bun で落ちるので使わない。

## SDK major bump の判定基準

| 変更 | bump 判定 |
|---|---|
| proto に新 field 追加 | minor (v1.1.0) |
| `Result` enum に新値追加 | minor |
| 新 RPC method 追加 | minor |
| 既存 RPC の wire format 変更 | major (v2.0.0)。この文書に従って Dual Read/Write を行う |
| TypeScript 型 signature の breaking 変更 (再 narrow / 型名変更等) | major |
| SDK の subpath の export の削除、名前の変更、値の export を型だけにする変更 | major (CI が落とす) |
| 公開 API の deprecation marker の追加 | minor |
| JSDoc / proto のコメントだけの変更 | patch |
| 内部実装の refactor で外部 API 不変 | patch (v1.0.1) |
| 試験の環境の断片に必須の変数を足す、または任意の変数を必須にする | major (consumer の `taimei-auth.env` の変更が要る) |
| 試験の環境の断片に任意の変数を足す | minor |
| session cookie の名前を変える | major |
| 開発者ホームと試験 API の、README の表に書いた振る舞いを変える | minor 以上 (consumer の試験が落ちる変更は major) |

## 関連

- この文書の発動条件は SDK 設計ノート (internal) の「Dual Read/Write は実装不要、proto 設計で将来性を排除しないことだけ守る」という原則を起点とする
- 別 IdP への移行時 (better-auth から自前 IdP 等) はここに記載した段階移行を発動する
- freee `authenticator` gem `PekozRunner` (出典、freee 内部リポ)
