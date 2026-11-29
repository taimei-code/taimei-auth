# ADR-0018: role の値域を DB の CHECK 制約で固定し、app 側の未知 role 防御を撤去する

## Status

Accepted (2026-09-11)。判断主体は maintainer。設計上の論点と採らなかった案はこの ADR の Alternatives と Consequences に集約する。

関連: ADR-0012 (OWNER 招待再検証と `invitation_accept_rejected`)、GLOSSARY.md の **role** / **fail-closed / fail-open**。

## Context

`membership.role` と `invitation.role` は `text` 列である。値域 (`OWNER` / `ADMIN` / `MEMBER`) を宣言していたのは drizzle の `$type<Role>()` という型注釈だけで、DB はどんな文字列でも受け入れた。

型は `Role` と宣言していたが、コードはそれを信用していなかった。`isAtLeast` / `isKnownRole` / `requiresOwnerProtection` は `Object.hasOwn` で未知 role を弾き (PR #103 / #105、prototype pollution 対策)、`acceptInvitation` は `unknown_invited_role` の分岐を持ち、`roleLabelJa` は fallback を持ち、SPA は `role ?? ""` と `as Role` で埋めていた。同じ 1 列が `Role` / `string` / `{ role: string }` の 3 通りの型で扱われ、`isKnownRole(invitation.role)` のように型上は到達できない分岐が本番コードに残っていた。検査の結果を型に残さないので、下流が読むたびに検査し直す。Alexis King が "Parse, don't validate" で shotgun parsing と呼ぶ形である。

では、この防御は何から守っていたのか。role を書く経路を数えると、repository の `insertMembership` / `updateMembershipRole` / `createInvitation` と test seed の 4 つで、いずれも引数が `Role` である。app 側は parse 済みの値しか書いていない。守っていたのは「DB に直接書かれた未知値」だけで、それを止める場所は app ではなく DB にある。

## Decision

- `membership.role` / `invitation.role` に `CHECK (role in ('OWNER', 'ADMIN', 'MEMBER'))` を置く (migration `0012`)。role の値域は DB 制約で定義し、`$type<Role>()` はその事実の型表現になる。`db/schema.ts` の `ROLES` const から `Role` を派生し、CHECK は `inArray(table.role, ROLES).inlineParams()` で `ROLES` から導出し、DB テスト (`db/__tests__/role-check.test.ts`) が全値の受理と外れ値の拒否を固定する
- app 側の未知 role 防御を全て撤去し、policy / repository / audit payload / SPA の wire 型を `Role` に狭める。`RejectReason` から `unknown_invited_role` を外す。`requiresOwnerProtection` は `=== "OWNER"` に inline する
- GLOSSARY.md の **fail-closed / fail-open** から「role が未知」を外し、**role** に不変条件を書く

## Alternatives

- repository の純関数 `parseRole` + `UnknownRole` failure (読み出し時に parse する案): 一覧 API で未知 role の行を読んだ時の扱い (500 にするか除外するか) という新しい判断が要り、CHECK があれば死にコードになる
- 両方 (CHECK + `parseRole`): 二重防御になるが、CHECK が働いていれば `parseRole` の失敗経路は到達不能になり、消しても複雑さが戻らない
- `pgEnum("role", ROLES)`: 保証は同等だが、値の追加が `ALTER TYPE ... ADD VALUE` (transaction 内で使えない) になり、列型の変更も伴う。text 列 + CHECK は制約の付け外しだけで済む
- 何もしない: `Object.hasOwn` の防御は正しく動くが、防御の存在理由 (DB に未知値が入りうる) を型が表現できず、読み手ごとに再実装が散る (5 箇所)

## Consequences

- 違反行のある環境では migration が失敗し deploy が止まる (fail-closed)。本番は 2026-09-11 に 3 値のみであることを確認済み。test 由来の `"SUPERVISOR" as Role` は seed できなくなり、該当テスト (policy 6 件、accept 1 件、seed 1 件) は削除した
- 将来 role を増やす時は migration (CHECK の作り直し) が要る。role の追加は権限モデルの変更で policy / UI / ADR を伴うため、migration 1 本の追加コストは相対的に小さい
- SPA は `getJson<T>` の `as T` で応答を信じるため、CHECK の保証は web には及ばない。web の `role: Role` 宣言は他の field と同じ信頼水準である。web の応答を zod で読む本物の parse は別件とする
  - (2026-10-11 追記) #264 で web は SPA の API の応答を契約 (ADR-0017「SPA の API 契約」) の Schema で decode するようになり、`getJson` は消えた。`role` は `RoleSchema` の 3 値で decode され、それ以外の値は client で decode の失敗になる
- 同じ手法が `org_code` / `activation_status` / `invitation.status` の text 列に使える
  - (2026-10-13 追記) `company.org_code` にも同じ CHECK を置いた (migration `0013`)。SPA の契約が `company_org_code` を `ORG_CODES` の値だけで encode するので、DB に他の値が 1 行あると、その事業所の member 全員の一覧が 500 になるためである。本番の値は確認していないので、違反行があれば migration で deploy が止まる
  - (2026-11-29 追記) `invitation` の `status` と時刻の 3 列 (`accepted_at`、`revoked_at`、`used_at`) の組にも CHECK を置いた (`invitation_status_timestamps_check`)。値域ではなく列の組の CHECK で、状態ごとにどの列を埋めるかの表を `db/enums.ts` に 1 つだけ置き、CHECK と、書き込む列の値を返す `invitationStatusColumns` の両方が、その表から導かれる。同じ形の CHECK は 1 つの事実を複数の列で持つほかの表にも使える。CHECK を足す migration はどの表でも merge の前に本番と staging の違反行を数える (手順は `docs/runbook/production.md` の「CHECK 制約を足す migration の前」)
  - (2026-11-29 追記) `company` の `activation_status` と `deleted_at` の組にも CHECK を置いた (`company_activation_status_deleted_at_check`)。使える事業所は削除日時なし、削除済みの事業所は削除日時ありの 2 通りだけを通す。組は `db/active-company.ts` の `activeCompanyColumns` と `deletedCompanyColumns` で作る
- prototype pollution 系のテスト (`"toString"` / `"constructor"`) は、引数が `Role` になり型で表現できなくなるため、`@ts-expect-error` の型レベルのテスト 1 件に置き換えた
- `recordInvitationAcceptRejected` の `reason` は `string` のまま (db/ が src/ の型を import しない分担のため)。監視 query が `reason = 'unknown_invited_role'` を参照していても、値が来なくなるだけで query は壊れない
