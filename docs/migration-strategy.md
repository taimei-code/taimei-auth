# SDK の版の判定と互換性の検査

## SDK major bump の判定基準

| 変更 | bump 判定 |
|---|---|
| 契約に endpoint を足す | minor |
| 契約の endpoint の、受け取る値・成功の応答・失敗を変える (検査が破壊的変更とみなすもの) | major |
| TypeScript 型 signature の breaking 変更 (再 narrow / 型名変更等) | major |
| SDK の subpath の export の削除、名前の変更、値の export を型だけにする変更 | major (CI が落とす) |
| 公開 API の deprecation marker の追加 | minor |
| JSDoc だけの変更 | patch |
| 内部実装の refactor で外部 API 不変 | patch (v1.0.1) |
| 試験の環境を起動する command に必須の変数を足す、または任意の変数を必須にする | major (consumer の起動の変更が要る) |
| 試験の環境を起動する command に任意の変数を足す | minor |
| 開発者ホームと試験 API の、README の表に書いた振る舞いを変える | minor 以上 (consumer の試験が落ちる変更は major) |

consumer の API 契約を壊す変更は、版を上げるだけでは出さない。auth ホストが先に deploy されるので、旧い形を残したまま新しい形を足し、consumer が移ってから旧い形を消す。

## 互換性の検査

CI の `packages/auth-client/checks/compare-api-copies.ts` が、公開 interface の写し (`packages/auth-client/api/` に commit した file) を main の写しと比べる。破壊的変更があって、`packages/auth-client/package.json` の major が main より上がっていなければ CI を落とす。写しが src と同じことは、SDK の試験が確かめる ([ADR-0028](./adr/0028-sdk-public-interface.md) の Decision 3)。

- `api/consumer-api.openapi.json` (consumer の API 契約): 足してよいのは新しい path と method、新しい schema、応答の新しい欄、要求の任意の欄、任意の parameter である。欄を足せるのは、決めた欄だけを持つ object に限る。ほかの違いは、ゆるめる変更も含めてすべて破壊的変更とする
- `api/exports.txt` (SDK の export): 1 行が subpath、名前、値か型かである。main にあって今に無い行を破壊的変更とする

破壊的でないと確かめた変更も、major を上げて通す。写しに出ない制約 (名前の無い check、u flag の無い正規表現、middleware、annotation) は比べられないので、契約に書くと SDK の試験が落ちる。

型を狭める変更と引数を足す変更は、この検査では見つからない。人が見つけて major を上げる。
