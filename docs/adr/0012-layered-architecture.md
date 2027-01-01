# ADR-0012: taimei-auth の 4 層レイヤードアーキテクチャと membership guard 完成

## Status

Accepted (2026-07-19)。`/api/account/*` の認可の入口を `src/membership/guard.ts` に集約する。

[ADR-0017](./0017-effect-v4-full-adoption.md) の「ADR-0012 を次の点で補う」が、Guard 層の構成と、失敗を HTTP に変換する箇所を改めた。4 層の責務と依存方向は据え置きで、改めた内容は ADR-0017 を定義元とする。

## Context

認可の組み立てのうち、操作される側 (target) の部分 (対象 membership の取得と canChangeRole / canInviteRole / canAttemptRemoval / canRemoveTarget の呼び出し) が handler に残り、判定の順と失敗の変換が route ごとに散っていた。ADMIN が invitation 経由で OWNER を作れた脆弱性 (#104) の修正は handler の 1 つの if 文で、route レベルの回帰テストは 0 件だった。招待受諾は `invitation.role` を無検査で membership に書くため、handler を通らない経路で OWNER の invitation 行が作られると受諾者が OWNER になれる TOCTOU の窓が残っていた。

## Decision

### 4 層レイヤードアーキテクチャを採用する

| 層 | 場所 | 責務 |
|---|---|---|
| Transport | `src/handlers/` | protocol の変換のみ (パラメータの decode、guard、use-case、JSON 化の順) |
| Guard | `src/membership/guard.ts` + `src/membership/policy.ts` | 操作単位の認可を一度に判定する。Hono 非依存 |
| Use-case | `src/company/`, `src/membership/`, `src/invitation/`, `src/account/` | 業務手続を関数 1 つで表す。tx / audit / 不変条件 (OWNER が 1 人以上、orphan の連動削除) / TOCTOU 再検証を所有する |
| Repository | `db/repositories/` | 薄いままにする (DB への接触を db/ に閉じる lint の行を維持)。判定を持たない。transaction の中で書く関数は、事業所の行の lock の値 (「所属と招待を変える時の lock の順番」を見る) か `tx` を必須の引数で受ける |

**`src/membership/policy.ts` は Guard 層と Use-case 層が共有する、純粋な述語と parser をまとめた module** である。Use-case から policy を呼ぶのは正しい (accept use-case の tx 内の再検証 `verifyInviter` が代表例)。**禁止するのは Transport (handler) からの policy 述語の直接呼び出しだけ** である。層をまたぐ import を掃除するという誤ったリファクタで、use-case から policy の import を外さない。

Transport の禁止事項: policy 述語の直接呼び出し / repository への直接 write / transaction の所有。
Rails との対応: Controller が Transport、before_action と Pundit が Guard、Service Object が Use-case、AR クエリが Repository にあたる。fat model を採らない理由は、identity DB レイヤの将来のプロセス分離のために repository を薄く保つルール (lint の行 `db-import-only-in-db`) が既にあり、drizzle の行はデータだけでメソッドを持てないためである。

### Guard 層の構成

`src/membership/guard.ts` が generic entry (`requireActor` / `requireMembershipOf`) と操作単位の entry (次の表) を持つ。

entry は印を付けた値 (`Verified<T>`) を返し、use-case と、事業所を指す読み出しはその値だけを引数に受ける。`requireMembershipOf(actor, companyId, minRole)` は `VerifiedMember<minRole>` を返し、必要な role は use-case の引数の型 (`VerifiedMember<"OWNER">` など) が宣言する。handler が guard を呼び忘れるか、弱い role の値を渡すと型エラーになる。印を付ける関数は export しないので、ほかの file は印を作れない。`as` で印を付ける書き方は lint の `typescript/no-unsafe-type-assertion` が止める。use-case 側の TOCTOU の再検証は、事業所の削除、OWNER 招待の受諾、事業所の変更、役割の変更、委譲、除名で行う (2026-12-26 改訂 (#879)。後の 3 つは事業所の行の lock が増えることを避けて外していたが、#870 で 3 つとも lock を取るようになった)。事業所の削除、事業所の変更、役割の変更、委譲、除名は、事業所の行を lock した後に、lock の値を渡して guard の entry を通し直す (削除は `requireMembershipOf`)。確かめ直した役割は **audit event** の「変更前」にも使う (#881)。招待の作成には広げない。作った招待は取り消せて、OWNER の招待は受諾の時に招待者を確かめる。

操作の認可が generic entry で足りる route は、操作単位の entry を作らない。事業所切替は認可を use-case の tx 内で行っているので、そのままにする。事業所削除は `requireMembershipOf(..., "OWNER")` を通す (認可が use-case の存在判定より後にあると、非メンバーが company の存在と状態を観測できる)。

### 操作単位 entry の判定順

| entry | 内部で実行する判定 (この順) |
|---|---|
| `requireRoleChange` | 403 (ADMIN 以上) → 404 (target membership) → 403 (canChangeRole) |
| `requireRemoval` | 403 (membership) → 403 (canAttemptRemoval) → 404 (target) → 403 (canRemoveTarget) |
| `requireTransferOwnership` | 400 (self 委譲) → 403 (OWNER) → 404 (target) → 400 (already_owner) |
| `requireInvite` | 403 (ADMIN 以上) → 403 (canInviteRole) |
| `requireInvitationAccept` | 404 (token) → 403 (email_mismatch) → 既所属短絡 (reused) → 410 (isAcceptableAt) |

`requireInvitationAccept` は、既に所属していれば後ろの判定を飛ばして成功にする (既所属短絡)。「招待の状態と期限にかかわらず、既所属なら成功する」という冪等性を保つため、この判定は `isAcceptableAt` より先に置く。所属も招待の状態も変えない。

OWNER 招待受諾の再検証は entry (tx 外) ではなく、accept use-case (`src/invitation/accept.ts`) の tx 内で行う。tx 外だと、(invitedByUserId, companyId) 行の role 判定と membership INSERT の commit の間に降格の UPDATE が入る TOCTOU の窓が残る。

### 招待受諾の再検証を OWNER 招待に限定する脅威モデル

`invitation.role === "OWNER"` の accept は accept tx 内で「招待者 (`invitedByUserId`) が現在も OWNER である」ことを、(`invitedByUserId`, `invitation.companyId`) の 1 行を `SELECT ... FOR SHARE` で lock しつつ再検証する。ADMIN / MEMBER の招待は対象外にする。

- **OWNER**: 一度作られると、他の OWNER が降格させるには canChangeRole の OWNER ガードをくぐる必要があり、事後の撤回コストが高い。降格済み / 除名済みの inviter からの OWNER 追加は、作る時点で止める。
- **ADMIN / MEMBER**: 有効期限内 (24h) に招待者が降格 / 退会した後で受諾しても、他の OWNER が事後に role 変更 / 除名で撤回できる。招待者が退会する正規のケース (招待して当日退職し、翌日に被招待者が受諾する) を壊すため、再検証の対象にしない。招待した人のアカウントが消えても招待は残す (`invitation.invited_by_user_id` は `ON DELETE SET NULL`。2026-12-26 追記 (#875)。それまでは連鎖して消え、この正規のケースが 404 になっていた)。除名でも同じで、除名された人が出した招待を無効にしたい時は、管理者が一覧から取り消す。

受諾できなくなった OWNER の招待は、自動では取り消さない。管理者が一覧から取り消せて、長くても 24 時間で一覧から消える。同じ宛先を招待し直した時は使い回さず、新しい招待を作る。違う role で招待し直した時は、前の招待を取り消して記帳する (2026-12-26 追記 (#899))。自動で取り消すには、降格・委譲・除名・退会のすべてに招待の取消と記帳を足すことになる。

`verifyInviter(invitedRole)` は `src/membership/policy.ts` に置く。OWNER の招待が有効なのは招待した人が今も OWNER の時だけ、という規則をここに集める。返すのは、そのまま通す `Accept` か、招待者の所属を読んで `judge` に渡すよう求める `NeedsInviter` で、`judge` が `Accept | Reject(seen)` を返す。`NeedsInviter` が返るのは OWNER の招待だけなので、受諾が招待者の行を lock するのも OWNER の招待の時だけになる。`seen` は拒否時に見た招待者の状態 (`Demoted(role)` / `Missing`) で、拒否の規則が広がる時は `verifyInviter` の分岐と `seen` の枝を足す。受諾と再送はどちらもこの関数を呼び、use-case は規則を持たない。再送は、宛先と role が同じで期限内の未対応の招待を、招待者の今の role と一緒に招待した順ですべて読み、`verifyInviter` が通した最初の 1 件を使い回す。1 件だけ読むと、古い無効な招待が先に見つかった時に、後ろの有効な招待を見落とす。repository の関数は 1 文ずつにし、手順は `src/invitation/create.ts` に置く。未知の invitedRole は DB の CHECK 制約により存在しない (ADR-0018)。

### tx isolation の前提 (READ COMMITTED)

FOR SHARE による直列化は Postgres の既定の isolation (READ COMMITTED) を前提にする。SERIALIZABLE で運用しても挙動は変わらない。REPEATABLE READ やそれより低い isolation に切り替える予定が出た場合は、この ADR を re-open して再検証する (accept と降格の 2-outcome の不変条件が壊れうるため)。

lock の対象は (`invitedByUserId`, `invitation.companyId`) の 1 行だけである。招待者の他事業所の membership を lock しないことで contention を避ける。lock の範囲がこの 1 行であることは、repository の `lockMembershipForShare(tx, userId, companyId)` のシグネチャで静的に保証する。

### 所属と招待を変える時の lock の順番

2026-12-26 に決めた (#870、#874)。次の順に取り、後ろの lock を取った後で前の lock を取らない。

1. 利用者ごとの advisory lock (`lockMembershipChangesOfUser`)。所属を足す操作と退会が取る
2. 事業所の行。OWNER が減りうる操作、退会、事業所の削除、招待の作成と取消は `FOR NO KEY UPDATE` で取る。招待の作成は、その中で使える事業所であることと、同じ宛先の未対応の招待が無いことを確かめる (2026-12-26 改訂 (#865))。退会は 1 の後に、所属する事業所をすべて id の順に取る
3. 招待、所属、user の行

事業所の行の lock の値 (`LockedCompany`) を作るのは `db/repositories/company.ts` の `lockCompanyById` と、使える事業所だけを返す `lockActiveCompanyById` だけで、事業所の下の行を書く repository の関数はこの値を受け、事業所の id もこの値から取る。lock を取らずに呼ぶと型エラーになる。招待を足す関数は、`lockActiveCompanyById` の値 (`LockedActiveCompany`) を受けるので、削除済みの事業所には足せない。型が示すのは lock を取ったことまでで、確かめ直しを呼び忘れると試験が落ちる。1 文で済む書き込みの関数は接続を引数に取らないので、transaction の中で呼んでも型は通る。その書き込みは別の接続で commit され、後の処理が失敗しても戻らない。

OWNER の行だけを lock すると、待つ間に OWNER の顔ぶれが入れ替わった時に、2 つの離脱が別々の行を lock し、互いを残る OWNER と数える。事業所の行を lock すれば、OWNER の人数を変える操作が 1 つずつになる。

所属を足す `applyJoin` は事業所の行を取らない。呼ぶ側は、同じ transaction で作った事業所か、未対応の招待の行のどちらかを持っていること。同じ transaction で作った行は、ほかの transaction から見えないので、上の順番に入れない。事業所の削除は未対応の招待を取り消してから所属を消すので、招待の行を持つ受諾とは同時に進まない。

招待の受諾だけは、招待の行を先に取り、その後で 1 を取る。アカウントを消すと本人の所属が消え、本人が出した招待の `invited_by_user_id` も null になるので、OWNER 招待の受諾は、招待した人のアカウントが消える操作 (退会、除名、事業所の削除) と待ち合うことがある。同じ人の退会と事業所の切り替えも同じである。これらの待ち合いは順番では無くさず、中断された側をやり直して扱う (#880)。

### 待ち合いで中断された transaction のやり直し

2026-12-26 に決めた (#880)。`Transaction.run` は、Postgres が待ち合いを見つけて中断した時 (`40P01`) だけ、transaction を最初からやり直す。やり直しは 2 回までで、中断のたびに Sentry へ warning を送る (tag は `component: transaction-deadlock`)。

やり直す前に、1 回目は 20 ミリ秒ほど、2 回目は 40 ミリ秒ほどの間を置く (2026-12-26 に追加、#951)。すぐにやり直すと、待っていた相手より先に同じ lock を取り直し、もう一度待ち合うことがある。

lock の順番だけで待ち合いを無くそうとすると、操作を足すたびにすべての組み合わせを考えることになる。渡した処理は複数回走ることがあるので、transaction の中に DB の外への作用を置かない。`afterCommit` で登録した処理は、commit した試行の分だけが 1 回走る。

### `invitation_accept_rejected` audit event の運用契約

- **発火経路**: acceptInvitation use-case の reject (double_accept / revoked / expired / inviter_not_owner_or_missing)。受諾の UPDATE が 0 行だった時は、招待を読み直して実際の状態から理由を選ぶ (2026-12-26 変更 (#917)。それより前の行は、取消と期限切れも `double_accept` になっている)
- **payload keys** (固定): `invitation_id` / `company_id` / `invited_by_user_id` / `attempted_role` / `inviter` / `reason`。`invited_by_user_id` は、招待者のアカウントが消えていれば `null` になる。`inviter` は再検証で見た招待者の状態 `{ _tag: "Demoted", role }` / `{ _tag: "Missing" }` で、それ以外の理由では `null` になる (2026-09-17 より前の行は旧 key `inviter_current_role` を持つ)。**PII (email など) は含めない**。invitation_id から辿れる
- **at-least-once の近似**: accept tx を rollback した後、console.warn (structured payload の JSON) を先に出力し、その後に別 tx で audit_log に記帳する。INSERT が isolate の crash や DB 断で落ちても、wrangler tail に痕跡が残る。正常な accept 経路では warn / audit を発火しない
- **監視クエリ**: Datadog logs は `logs("service:taimei-auth invitation_accept_rejected").index("*").rollup("count").last("5m") > 3`。長期の傾向は `SELECT payload FROM audit_log WHERE event_type = 'invitation_accept_rejected' AND created_at > now() - interval '1 day'`
- **alert 閾値**: 5 分間で 3 件超 (`> 3 / 5m`)。false-positive を抑えるため、散発の 1 件ではページしない。誤検知が続く場合はこの ADR を re-open して調整する
- **owner**: taimei auth 担当 (現状は @YasuakiOmokawa 個人が対応。チーム化した時に auth-oncall に委譲する)

## Consequences

- 現役の OWNER でない inviter が過去に出した OWNER 招待の accept は 410 で拒否される。SPA は期限切れ / 使用済みと同じ 410 の表示を出す

## Did not adopt

- **operation entry を Transport 側の helper (`hono/factory` の createFactory) に置く案**: Guard 層の Hono 非依存性が失われ、identity DB を分離する将来に Transport ごと差し替える必要が出る。
- **OWNER 招待の再検証を entry 側で行う案 (tx 外)**: 判定と membership INSERT の commit の間に降格の UPDATE が入る TOCTOU の窓が残る。tx 内の FOR SHARE だけが構造的に閉じられる。
- **audit event に email を含める案**: 監視の可読性は上がるが PII の露出面が広がる。invitation_id から audit_log と invitation の join で辿れるため冗長である。
