# ADR-0010: 事業所削除・アカウント削除のライフサイクルと orphan 不変条件

## Context

事業所 (company) の削除、メンバー除名、アカウント削除 (退会) が、ばらばらの membership ライフサイクルを持っていた。事業所削除は soft delete で membership を残すため、**所属 0 件のまま生存するアカウント (orphan)** が複数の経路で発生し、cleanup が存在しなかった。signup の 0 件ガードが削除済みの事業所の残存 membership を数えて 409 を返し、`/account` と `/auth/signup/company` を往復する不具合 (PR #74) は、orphan を「正規の状態」として扱おうとして壊れた事例だった。

**ビジネス要件**: 登録ワークフローに事業所登録が含まれる以上、*どの事業所にも所属しないアカウントは存在してはならない*。orphan はサポート対象ではなく、不正な状態として排除する。freee のアカウント基盤 (nest-auth) は、同じ要件を「所属 0 件になったらアカウントを削除する」モデルで解いている。このモデルを採る。

## Decision

### 不変条件 (SSOT)

> 完了済みのアカウントは常に active membership を 1 件以上持つ。membership が 0 件になった瞬間にアカウントを削除する。唯一許容する 0 件の状態は signup の登録途中 (magic link 認証済みで、まだ一度も事業所を作っていない) だけで、放棄されたものは手動で回収する (D5)。

「所属している」ことの判定点を「membership 行が存在する」ことだけにする。active かどうかを `activation_status` の filter に依存させない (filter の掛け忘れで壊れるためで、PR #74 がその実例である)。

### D1. 事業所削除は membership を物理削除する

`DeleteCompany` は対象 company の membership を tx 内ですべて物理 DELETE する。company 行は監査用に soft delete (`activation_status=DELETED`) のまま残す。これにより「membership 行が存在するなら、その company は ACTIVE である」が常に成り立ち、ghost membership に類するバグが構造的に消える。

### D2. orphan は即削除 (共有プリミティブ化)

membership が減るすべての経路の直後に、所属 0 件になったユーザーのアカウントを削除する。

```
deleteAccountIfOrphaned(userId, tx):
  user 行を FOR UPDATE で取ってから active membership を数え、0 件なら deleteUser(userId, tx)
  (account / membership は schema の cascade で連動して削除される)
```

行を取る前に数えると、同時の事業所追加・招待受諾が作った membership を見落とす。

適用点:
- **事業所削除 (D1)**: OWNER の認可、audit、全 membership の物理削除、各元メンバーへの `deleteAccountIfOrphaned`、company の soft delete を行う。
- **除名 (自分で抜ける場合を含む)**: `deleteMembership` の直後に対象ユーザーへ `deleteAccountIfOrphaned` を行う。

### D3. 「最後の事業所削除」はアカウントも連動削除する

唯一の事業所を OWNER が削除した場合、その OWNER は membership 0 件の orphan になり、アカウントごと削除される (実質的なアカウント削除)。削除を実行する前に UI で「この操作でアカウントも閉じます」と明示的に警告し、削除後はログアウト状態へ遷移させる。actor が自分自身を削除するケースは handler で扱う (フロントへログアウト誘導の signal を返す)。

OWNER / ADMIN が他メンバーの最後の membership を除名すると、その victim のアカウントも連動して削除される。victim は操作者でないため事前の警告を受けられない (仕様として受容する)。代わりに **actor 側に「このユーザーは他に所属が無く、除名でアカウントごと削除される」旨の確認** を出す。

### D4. アカウント削除 (退会) は物理削除のまま据え置く

退会は物理削除 (cascade) を維持する。`audit_log` は `user_id` に FK を持たない設計なので、account_delete の証跡は残る。論理削除と PII 消去への移行は、コンプライアンス要件が出た時点で別の ADR にする。sole-OWNER の事前チェック (`findCompaniesBlockingUserDeletion`) と OWNER が 1 人以上いるという不変条件は維持する。不変条件の定義元は GLOSSARY.md「role」で、判定は Use-case 層の `src/membership/apply-change.ts` に置く (ADR-0012)。OWNER が減りうる write をほかの file が呼ぶと、lint の `taimei/membership-write-only-in-apply-change` が止める。

### D5. 登録途中の放棄は手動で回収する

2026-12-26 に決め直した (#867)。それまでは定期ジョブで削除すると決めていたが、ジョブはどこにも設定されていなかった。

signup 中の一時的な 0 件アカウントは許容する。登録が途中で放棄されたアカウントは、回収するまで残る。定期実行はせず、必要な時に管理者が次の script を手動で実行する。

- `bun run sweep:abandoned-signups`: 対象の件数と user の id を出すだけで、何も消さない
- `bun run sweep:abandoned-signups --execute`: 対象を削除する

対象は、membership が 0 件で、作成から 24 時間 (`SWEEP_TTL_HOURS` で変えられる) が経ったアカウントである。削除の直前に 1 人ずつ所属を数え直すので (D2)、その間に事業所を作った人は消えない。対象の判定は実行中のリクエストの tx と分離する。

### D6. 削除処理は同期 transaction のまま行う

1 事業所あたりの関連データ量が小さい現状では、非同期 Job 化はしない。将来 company 配下のデータが大量になったら Job 化を再検討する。

### レイヤ配置と transaction の順序

handler は guard の値を use-case に渡すだけにする (認可は guard、入力の decode と失敗から status への変換は HttpApi が行う)。orchestration (`src/company/delete.ts`) と orphan の判定 (`src/account/orphan.ts`) は use-case 層に置く。repository に「判定と削除」の複合を置かない。

DeleteCompany は 1 つの transaction の中で次の順に行う。

1. その company の PENDING invitation を REVOKED にする
2. company の membership を物理削除する
3. **削除する company を `last_used_company_id` で指している全 user のその列を、残存する active membership のいずれか (なければ NULL) に再解決する**。soft delete は UPDATE なので `set null` の FK が発火せず、放っておくと現在の事業所が削除済み company を指し続ける。SDK は companyId を「未選択か有効な所属か」の 2 値で扱うため、第 3 の状態を作らない
4. 元メンバー (重複排除済み) ごとに `deleteAccountIfOrphaned` を行う
5. company を soft delete する (`activation_status=DELETED`、`deletedAt`)
6. audit を記録する (`company_deleted` と `membership_removed`)

`membership.company_id` の `ON DELETE RESTRICT` は company 行の物理 DELETE だけを阻むので、この順で FK 違反は起きない。tx 内には DB 操作だけを置き、`auth.api.*` (HTTP / TTL store の IO) を呼ばない。

### 削除されたアカウントの session

orphan 削除は本人がいない経路 (DeleteCompany / member remove / batch) で起きるため、`auth.api.signOut({headers})` を呼べない。そのため user を消す `deleteAccount` が、TTL store の session の削除 (`src/account/delete-account.ts` の `deleteSessionsOf`) を `Transaction.run` の commit 後の後始末 (`afterCommit`) に登録する。呼び手は後始末を書かない。TTL store が失敗しても削除は戻さず Sentry に記録する。batch (`management/sweep-abandoned-signups.ts`) は process 内の TTL store で動くので、本番の session には届かない。どの場合も残った session は、user 行が無いので `requireActor` と consumer の API の `session` が拒否する。SPA は 401 を受けると共通ログイン画面 (`/auth/`) へ移る。削除済みの user の session は server の入口の判定 (`src/session-check.ts`) も session が無いと見るので、sign-out しなくてもログイン画面と入口の間で loop しない。

better-auth の cookieCache は無効にする (`src/auth.ts`、`src/__tests__/better-auth-assumptions.test.ts`)。session の判定は毎回 TTL store を見るので、revoke はすぐ反映され、代わりに判定ごとに TTL store の読み出しが 1 回増える。

## Why

- **不変条件を行の存在に寄せる理由**: PR #74 は「active を status filter で判定する」設計が 1 箇所の掛け忘れで壊れる脆さを実証した。membership 行の存在そのものを真実にすれば、判定点が FK と row count に集約され、掛け忘れが起きない。D1 はこの不変条件を物理的に保証する手段である。
- **orphan を削除する理由 (再 onboarding しない)**: 所属 0 件のアカウントを「signup へ送り直す正規の状態」として扱うと、PR #74 の往復ループのような不整合を恒常的に抱える。
- **最後の事業所削除を連動削除にする理由**: orphan を作らない不変条件の下では、最後の事業所削除は必然的にアカウント削除を伴う。ブロックして明示的な退会へ誘導する案より、1 操作で完結して導線が単純である。事故防止は削除前の明示的な警告で担保する。
- **退会を物理削除のまま据え置く理由**: 監査要件 (audit_log の残存) は満たせており、論理削除化は大きな改修になる。要件が顕在化していない段階で先行投資しない。

## Consequences

- **挙動変更**: 「最後の事業所を削除するとアカウントが消える」。UI の警告とログアウト遷移が必須になる。
- `createSignupCompany` の active-filter ガードは「一度も事業所を持たないアカウントが最初の 1 件を作る」専用の安全弁になる。filter 自体は二重の安全弁として残す。
- 一度だけのデータ移行 (既に `DELETED` な company の残存 membership の物理削除と orphan の回収) は `management/` の script で行い、本番での実行を終えたので削除した。同じ状態が再び生じた時は、git の履歴 (`5e70c61` の `src/account/backfill-orphan-cleanup.ts`、`management/backfill-orphan-cleanup.ts`、`db/repositories/membership.ts` にあった DELETED 事業所を探す関数) から作り直す。
- **race と冪等性**: 事業所削除の 2 度押しは逐次なら membership 消滅後の 2 回目が membership guard で 403 になり (ADR-0012)、並行なら `softDeleteCompany` の `WHERE activation_status='ACTIVE'` で冪等になる。membership の物理削除も対象が 0 行なら no-op である。
- 単一 tx は単一プロセスが前提である。`/db/` を別プロセスに切り出す時は、`/db/` 側に DeleteCompany の一括 RPC を作り、tx を `/db/` 内に閉じる。

## Did not adopt

### orphan を正規の状態としてサポートする

所属 0 件のアカウントを再 onboarding の導線で生かす案。ビジネス要件に反するため不採用。

### アカウント削除を論理削除 + PII 消去に変更する

`user.activation_status` を足して論理削除化する案。監査要件は現状の audit_log で足りており、マイグレーションと全 user クエリの active filter 化のコストに見合わないため見送った。

### active-filter を SSOT ヘルパに集約するだけで D1 を入れない

`findActiveMembershipsByUserId` を新設し、すべての判定点をそこに通す案。membership 行は残るので「掛け忘れ」のリスクが残り、PR #74 と同種のバグが再発しうる。行の存在を真実にする D1 の方が強い。
