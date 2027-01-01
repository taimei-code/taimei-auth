# ADR-0016: MFA (TOTP) を otpauth + 自前 schema で完全自前化し、twoFactor プラグインを撤去する

## Status

Accepted (2026-08-30)。better-auth の twoFactor プラグインを土台にした構成を置き換えた。

デプロイ ② (旧オブジェクトの DROP) は 2026-08-31 に適用済みである。以降、デプロイ ① より前へはロールバックできない。

## Context

ログインの手段にパスワードは無く、**Magic Link** と GitHub OAuth の両方の一次認証の後に **MFA チャレンジ** を要求する。
片方だけに掛けると、もう片方が MFA を迂回する経路になる。

以前は better-auth の twoFactor プラグインを土台に、チャレンジ強制、封じ込め、登録遷移 guard を自前で積み上げた。
コストの源泉はプラグインが所有する書き込み (トランザクションでない 2 回の書き込みと、flag と行の複製) にあり、
そこから 5 状態の状態機械、遷移 guard、内部形式を書き写した封じ込めの静的テスト群、
`temporarily_unavailable` の運用が派生していた。

TOTP 検証、暗号保管、チャレンジ、session 発行の全書き込みを自前の単文または 1 tx に置けることを確認した
(検証した挙動は `src/mfa/totp/__tests__/` と `db/__tests__/mfa-totp.race.test.ts` が固定する)。既存の MFA
登録データは移行せず破棄し、再セットアップを案内する判断が承認されたため、移行期間なしで切り替えられた。

## Decision

- MFA (TOTP、リカバリーコード、ログインチャレンジ、チャレンジ通過時の session 発行) を自前で所有する。
  TOTP 計算は `otpauth`、暗号は WebCrypto (AES-256-GCM、AAD は user_id、key_version 付きの鍵 ring
  `MFA_TOTP_ENCRYPTION_KEYS`) を使う。better-auth はログイン (Magic Link / GitHub OAuth)、session、user
  管理に残す併用構成とする
- 状態の実体は `mfa_totp` 行のみとする (行なしは未登録、`verified_at` が NULL は登録済み未有効、非 NULL は
  有効の 3 状態。用語の定義は GLOSSARY.md「MFA 登録状態」)。flag 列は持たず、「中断した有効化 / 無効化」は構造的に存在しない
- 並行制御は遷移 guard でなく操作文が担う。enroll は PK + ON CONFLICT、activate は識別子照合と
  verified 化と timestep (TOTP の 30 秒刻みの counter) 消費を条件に付けた単文 UPDATE、コード消費は識別子照合と単調比較、または `used_at IS NULL` の単文で行う。
  無効化の削除も、コードを照合した登録の識別子を条件に付ける (2026-12-26 追記 (#883)。前の登録のコードで、登録し直した後の登録を消さない)。
  勝者はちょうど 1 つになる
- リカバリーコードの行は登録の行に属する (`mfa_recovery_code.user_id` は `mfa_totp.user_id` を `ON DELETE CASCADE` で指す)。
  登録を消すとコードも消え、利用者を消すと登録と一緒にコードも消える。登録の無い利用者のコードは書けない
- チャレンジ状態は **TTL store** の 1 key (`mfa:login-challenge:*`、TTL 600 秒) と自前で署名した cookie
  `__Host-mfa_login_challenge` (HMAC 鍵は AUTH_SECRET を共有) で持つ。単回消費は getAndDelete で行う。試行枠は
  per-challenge 5 回で fail-closed とする。
  (2026-12-27 追記 (#1016)) アカウントごとにも数え、最初の試行から 24 時間に 50 回を超えたコードは照合しない。コードが通るか、
  MFA を登録し直して有効にすると、0 回に戻す。チャレンジごとの枠だけでは、一次認証を通るたびに新しい枠を得られるためである。上限に達した本人は、最長で 24 時間待つか、
  登録済みの **パスキー** でログインする。一次認証を奪った人が次の 24 時間も試し続ければ、本人はパスキーでしか入れない。総当たりを止めるほうを優先して受け入れる。上限を超えた送信は Sentry に warning を送る。session 発行は `AuthApi` の `issueSession` (`src/auth-wiring.ts`) の 1 窓口で行う
  (`internalAdapter.createSession` と公開 export の `makeSignature` を使い、Max-Age を明示的に付与する)
- チャレンジの要否は、一次認証成功後の after-hook が `mfa_totp.verified_at` の最小射影を読んで決める (+1 SELECT、
  PK で引く 1 行、secret 列には触れない)。flag の複製は再導入しない
- 有効化と無効化は、操作した session 以外の session を revoke する
- 検証順序: activate は復号とコード検証、revoke、確定 UPDATE、記帳と通知、2 度目の revoke の順に行う。誤コードは他の session を失効させない。
  2 度目の revoke は、1 度目の後にまだ有効でないと読んで第二要素なしで始まったログインの session を切る
  (2026-12-26 追記 (#877))。その間に操作中の session が切られていれば、利用者の session をすべて切る。2 度目が TTL store の失敗で終わった時は、有効化を成功として返し、Sentry に warning を送る。
  session の rotate は行わない。(2026-10-01 追記) disable も、コードの照合、revoke、コードの消費の順に行う。
  消費を revoke の後に置くので、revoke が拒否されても、送ったリカバリーコードは使用済みにならない
- リカバリーコードは secret と同じ鍵 ring で可逆暗号にする (登録済み未有効の間に再表示する契約と hash 保管は
  両立しない)。書式は `xxxxx-xxxxx` を 10 個
- sign_in audit はチャレンジ通過の手続が記録する (一次認証の観測は `primary-auth` の after hook に残る)。
  チャレンジを出した時点では `sign_in` を記録せず、1 回のログインで記録する `sign_in` は 1 件である
- wire contract の変更は 3 点: `temporarily_unavailable` の削除 (発生源が消滅した)、
  `MfaActivateRequest.enrollment_id` の必須化、`MfaStatusResponse.in_effect` の削除 (2026-09-23 追記。常に `enabled` と
  同じ値だった)。他の endpoint の形は変えない
- (2026-09-28 追記) チャレンジの試行枠を使い切った送信には、チャレンジを破棄すると同時に 401 `challenge_expired` を
  返す。使い切った送信とは、試行枠の最後の 1 回を誤コードで使った送信と、枠を超えて届いた送信である。破棄に失敗しても
  同じ応答を返す。残ったチャレンジへの次の送信は枠を超えるので、通過はできない。

  共通画面 SPA は `invalid_code` の後に状態を再照会しない。並行して送った他方の送信がチャレンジを消費した直後に
  誤コードが届くと、`invalid_code` が返り、期限切れと分かるのは次の送信になる。余分な送信が 1 回増えるだけで
  通過はできないので、これは受け入れる

### kill switch と fail-closed

- deploy の rollback なしでチャレンジの強制を止められるよう `MFA_CHALLENGE_ENABLED` を持つ。既定は強制する側 (on) にし、
  off になるのは明示的な `"false"` だけで、未設定、空文字、不正値は on とする。読めない値 (大文字、空白、綴り違い) の時は、止めようと
  した設定が効いていないことを通報する
- off で動作している間は Sentry に warning を 6 時間おきに出し続ける (「止めたまま気付かない」を防ぐ)。1 回きりに
  しないのは、通知済みフラグが isolate 常駐の module state になるためである。warm isolate は初回の後ずっと通知を出さず、
  放置が長引いて状態が落ち着いた頃に通知が無くなる。cold isolate が並んで同じ時間帯に複数出るぶんは、同一 message の Sentry 側の
  集約に委ねる
- kill switch はログイン境界 (`src/auth-plugins/`) だけに作用する。登録状態の判定に混ぜると、off の間は全ユーザーの
  disable が `not_enabled` になり、利用者が自分で無効化する手段が無くなる
- チャレンジを出すと決めた後の発行の失敗は fail-closed にする。session を破棄し、チャレンジの cookie 無しで
  `/auth/mfa` へ移す (チャレンジの無い画面は期限切れとして出るので、user はログインし直す)。元の 302 をそのまま通す
  fail-open は取らない
- disable の試行上限は fail-closed にする。disable は session ありの経路なので、session cookie を盗んだ攻撃者による
  6 桁の総当たりを止めるのは、アカウント単位のカウンタ (`src/mfa/disable-attempt-budget.ts`、5 回 / 15 分、TTL は
  試行のたびに引き直すスライディング窓) だけである。session でなくアカウントごとに数えるのは、攻撃者が session を
  取り直すたびに枠を得るのを防ぐためである。ログインの枠をアカウントごとにも数えるのも同じ理由で、そちらも fail-closed にする。経路ごとの汎用の試行枠は availability を優先して fail-open にするが、
  このカウンタは数えられない時に必ず拒否する。このカウンタを fail-open にすると、TTL store を落とすだけで第二要素の総当たり防御が消える。
  代償として、TTL store の障害中は全ユーザーが MFA を無効化できない (救済は `management/disable-user-mfa.ts`)。
  数えられない時に fail-open にするのは、経路ごとの IP や session 単位の上限 (Magic Link、canary token、MFA チャレンジの
  API、MFA の状態の変更、パスキーの登録と削除とログイン) と、招待の上限 (事業所ごとと、招待する人ごと) である

### 共通画面 SPA のチャレンジフロー

- 初期観測、コード検証、表示する error の決定は共通画面 SPA の 1 つの module に集約する。画面は HTTP status や
  wire response を直接判別しない
- 初期の状態取得に失敗した場合は、チャレンジが存在しないと推測せず、コードの入力を許す。通信の失敗だけでは
  不存在を証明できず、認証の最終判定は検証 API が担うためである。検証 API が `challenge_expired` を返した場合は、
  継続できないものとして入力を閉じる
- 状態取得の GET は画面離脱時に中断できるが、送信済みの検証の POST は中断しない。POST は auth ホストでチャレンジを
  消費し、新しい session を `Set-Cookie` で渡すので、途中で中断すると、auth ホストでは成功したのに session cookie を
  受け取れず、成否が分からない状態になり得る
- 検証成功時の redirect 先は、auth ホストが応答を返す直前の出口検証で決める (ADR-0003)。チャレンジの遷移先を URL の
  クエリで持ち回らない。共通画面 SPA は allowlist を複製せず、検証済みの先へ遷移するだけである

### 受容したリスクと採らなかった案

- 有効化と無効化の両方で、本人に best-effort の通知メールを送る (勝手な有効化は本人を締め出し、勝手な無効化は保護を
  外す)。調査には audit log を使う。process の crash をまたぐ durable delivery は保証しない
- 登録と有効化の直前の再認証は、置かないと決めていたが、[ADR-0031](./0031-reauthentication-by-recent-sign-in.md) が改めた
- チャレンジ保留中は session が破棄されているので、consumer app には単に未認証に見える。`SessionAnswer` に MFA の
  状態を入れず、consumer app が MFA の有無で分岐する手段は提供しない
- メールによる第二要素とメール fallback は採らない。ログイン手段がメール (Magic Link) なので、メールの到達性を
  第二要素にするのは MFA の無効化と等価である (再評価はログイン手段にパスワードが加わった時)

## Consequences

- 全ログイン (一次認証成功時) に +1 SELECT が加わる。発火点は after-hook のみで、リクエスト毎ではない
- better-auth の非公開形式への結合はゼロになり、残る依存は公開 export (`makeSignature`) と `src/auth-wiring.ts` 内の
  `internalAdapter` / `createAuthCookie` のみになる
- AUTH_SECRET を差し替えても、登録済みユーザーはロックアウトされない。鍵ローテーションは version を追記する手順になる
  (手順は README の「運用」節に定義する)
- 既存の MFA 登録は切替時点で全ユーザーが「未登録」になった (データ移行を行わない判断)
- 既存行の一括再暗号化バッチは持たない。旧 key_version の廃止は再登録の案内による (将来バッチを足す選択は妨げない)
- `management/disable-user-mfa.ts` は、認証アプリとリカバリーコードを両方失ったユーザーの唯一の救済経路である
  (実行内容は README の運用節に定義する)。削除・退避してはならない
- `/api/mfa/challenge*` はチャレンジの cookie を認証材料とする経路で、`requireActor` を通らない。認可スモークの対象に
  明示的に含め、cookie 無し、改ざん、期限切れの 3 ケースを固定する
