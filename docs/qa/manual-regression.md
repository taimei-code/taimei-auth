# 手動回帰 QA (QA-MR-*)

自動化できない回帰ケース (実ブラウザと実ドメイン、外部サービスとの実連携、実 workerd、別 repo の build context のいずれかが必要なもの) の台帳である。

- **ID 体系**: `QA-MR-*` はこの文書専用の体系である。自動テストの名前に書いてよい番号は、lint の `taimei/no-design-number-in-test-name` が決める
- **実行契機**: 各ケースの「契機」に書いたイベントが起きる PR のマージ前に実施する。「契機の path」は、変えた file がその glob に当たれば契機に当たることを示す。本番以外の file がどれかの glob に当たることと、どの glob も実在の file に当たることは `src/__tests__/manual-regression-triggers.test.ts` が固定する。加えて本番デプロイ後のスモークとして QA-MR-01 / QA-MR-03 を実施する。QA-MR-12 は merge の後、staging の deploy が済んでから実施する (理由は QA-MR-12 の「契機」)
- **担当**: 該当 PR の作者 (デプロイ後のスモークはデプロイ実施者)
- **記帳**: 実施したら PR コメントに `QA-MR-xx: PASS/FAIL (日付)` を残す

自動化済みの認証動線 (magic link sign-in / sign-up → 事業所作成 / 招待受諾 / 使用済み link 拒否 / 多要素認証 (MFA) の有効化 → チャレンジ通過 / パスキーの登録 → ログイン → 削除 (browser の virtual authenticator)) は `e2e/*.e2e.ts` (`bun run test:e2e`) がカバーするため、この台帳の対象外である。

---

## QA-MR-01: cross-subdomain Cookie の実ドメイン共有 (#30 / #89 家系)

- **契機**: `AUTH_COOKIE_DOMAIN` / `AUTH_TRUSTED_ORIGINS` / better-auth `advanced.crossSubDomainCookies` の周辺を触る PR、および本番デプロイ後
- **契機の path**: `src/cookie-domain.ts`、`src/auth.ts`、`src/env.ts`、`wrangler.jsonc`
- **前提**: production (または *.taimei-code.com を持つ staging)。判定ロジック自体は `src/__tests__/cookie-domain.test.ts` が自動検証済みで、ここで見るのは実ブラウザの Set-Cookie 属性と実ドメイン間の共有である。session cookie の発行者は 2 つで、発行する経路は 3 つある ([GLOSSARY.md「session cookie」](../../GLOSSARY.md))。MFA チャレンジの通過後とパスキーのログインで発行される分の属性が通常ログインと一致することは `src/__tests__/session-cookie-contract.test.ts` が自動検証済みである。ここでは MFA 無効の user でログインし、通常ログインの発行だけを見る
- **手順**:
  1. ブラウザで `https://auth.taimei-code.com` に **MFA 無効の user で** ログインする
  2. DevTools → Application → Cookies で session cookie の `Domain` が `.taimei-code.com`、`Secure` / `HttpOnly` が付与されていることを確認する
  3. `https://app.taimei-code.com` (consumer app) を開き、再ログインなしで認証状態が引き継がれることを確認する
- **期待結果**: cookie domain が `.taimei-code.com` で、subdomain 間で session が共有される。ログイン後に consumer 側で 401 / redirect loop にならない

## QA-MR-02: GitHub OAuth 実連携 (第 2 の認証経路)

- **契機**: better-auth `socialProviders` / OAuth callback / account linking / **MFA チャレンジ** の matcher (`/callback/:id`) を触る PR
- **契機の path**: `src/auth.ts`、`src/auth-plugins/**`
- **前提**: `AUTH_GITHUB_ID` / `AUTH_GITHUB_SECRET` を設定した環境 (local でもよい。未設定だと GitHub ボタン自体が機能しない)
- **手順**:
  1. `/auth/?service_name=accounts&redirect_url=<有効 URL>` を開き「GitHub でログイン」を押す
  2. GitHub の認可画面で許可する
  3. callback 後の遷移先と、`/account` → 外部連携画面に GitHub 連携が表示されることを確認する
  4. 多要素認証 (MFA) を有効にした user で 1〜3 を繰り返す
  5. 多要素認証 (MFA) を有効にした user で browser からログインし、その session の cookie を付けて `POST /api/auth/link-social` に `{"provider":"github"}` を送る
- **期待結果**: callback が 500 にならず、新規 user は事業所登録へ、既存 user は redirect_url へ遷移する。audit log に `sign_in` (method=github) が記録される。**MFA 有効ユーザーは callback 後にチャレンジ画面 (`/auth/mfa`) へ遷移し、TOTP 通過後に本来の遷移先へ着地する** (その時点で `sign_in` が 1 件記録される)。ログイン済みの user による連携の追加は 404 で失敗し、外部連携画面の連携は増えず、既存 session は維持される

## QA-MR-03: workerd 固有挙動 (Worker hung 非再発、#91)

- **契機**: `db/client.ts` (RoutingPool) / `src/worker.ts` / 常駐リソースのライフサイクル / wrangler.jsonc を触る PR、および本番デプロイ後
- **契機の path**: `db/client.ts`、`src/worker.ts`、`wrangler.jsonc`
- **前提**: 実 workerd と実バインディングでしか再現しない (local の miniflare では出ない。src/CLAUDE.md「gotcha」を参照)。このため確認は手動でなく `deploy.yml` の smoke (`scripts/preview-smoke.sh`) が毎デプロイ自動で行う。gate の action (`.github/actions/gate-deploy`) が alchemy で上げた version を 0% で deployment に加え、`Cloudflare-Workers-Version-Overrides` header で指名して本番 URL の `/health` を 20 回連続で呼び、全部 200 でなければ 100% に切り替えない (Preview URL は DO を持つ Worker では生成されないため header 方式にしている。ADR-0019)
- **手順**:
  1. PR を main にマージし、Deploy workflow の本番の job の "Smoke the version through the override header" step が緑であることを確認する
  2. step のログで `/health: 20 / 20 returned 200` を確認する
  3. 手で見たい場合だけ: `docs/runbook/production.md` の「0% の version を手で確かめる」の手順で version を 0% に加え、`bash scripts/preview-smoke.sh https://auth.taimei-code.com taimei-auth <id> public` を実行し、終わったら `<現在の id>@100%` に戻す (例外が起きていないことは、応答が 1101 の 500 でないことで判定する)
- **確認項目**: `src/worker.ts` で pool を閉じる (`pool.end()`) のは、`waitUntil` に渡した background の処理がすべて終わった後であること。先に閉じると、background の書き込みが閉じた接続で止まる (bun の test は `cloudflare:workers` を読めず、この順序を観測できない)
- **期待結果**: smoke が exit 0 で、`/health` が 20 回すべて 200。"Worker hung" による 500 が発生しない

## QA-MR-04: Resend 実メールのレンダリング

- **契機**: `src/email/` (テンプレート / sanitize / 差出人) を触る PR
- **契機の path**: `src/email/**`
- **前提**: `AUTH_RESEND_KEY` を設定した環境 (local は console 出力のみで実メールが飛ばない)。受信できるテスト用アドレス
- **手順**:
  1. magic link ログインを実行し、受信メールの件名、本文、リンクを実メールクライアントで確認する。リンクを開いてログインする
  2. 招待メール (事業所名と招待者名入り) を送信し、表示名に日本語や記号を含むケースで崩れないことを確認する
- **期待結果**: リンクが正しい環境の URL を指す。リンクを開くとログインでき、ログインを始めた画面が渡した戻り先 (query を含む) へ移る。表示名は `toDisplayText` 適用後の内容で、ヘッダ崩れや方向制御文字による偽装表示がない

## QA-MR-05: magic link の期限切れ (5 分)

- **契機**: better-auth `magicLink.expiresIn` / verification の保存方式を触る PR
- **契機の path**: `src/auth.ts`、`src/ttl-store-better-auth.ts`、`src/ttl-rules.ts`、`src/kv-store.do.ts`
- **前提**: local でよい (使用済み link の拒否は `e2e/auth-flow.e2e.ts` が自動化済み。実時間の経過が必要な期限切れのみ手動で見る)
- **手順**:
  1. magic link を発行し、クリックせず 5 分以上待つ
  2. 期限切れの link を開く
- **期待結果**: session は作られず、エラー (EXPIRED_TOKEN 系) 付きで sign-in 画面へ戻される
- **追加の手順 (本番の TTL store の getAndDelete)**: `wrangler dev` か本番で magic link を発行し、同じ link を 2 つのタブでほぼ同時に開く。確認用の値は DO の input gate が get と delete を 1 つにするので、session ができるのは 1 つのタブだけであること (bun の test の偽の storage には input gate が無く、DO の原子性は見ない。`src/__tests__/kv-store-do.test.ts`、`src/__tests__/kv-store-memory.test.ts`)
- **追加の手順 (TTL store の writeSession)**: `wrangler dev` で同じ利用者の session を 2 つ作り、片方から `POST /api/auth/update-user` を並行に送り続けながら、もう片方で `POST /api/auth/revoke-other-sessions` を送る。送り終えた後、失効させた session の `GET /api/auth/get-session` が `null` を返すこと。印を読む操作と書く操作を DO の input gate が 1 つにするので、何度繰り返しても `null` になる

## QA-MR-06: 実機の認証アプリでの TOTP 登録・検証 (QR スキャン)

- **契機**: TOTP / QR / `otpauth://` URI の生成 (MFA 登録の経路) / `src/auth-plugins/mfa-challenge.ts` / MFA の有効化の dialog (`mfa-enrollment`) を触る PR
- **契機の path**: `src/mfa/totp/**`、`src/auth-plugins/mfa-challenge.ts`、`web/src/mfa/mfa-enrollment.ts`
- **前提**: 実機のスマートフォンと認証アプリ (できれば 2 種類以上)。TOTP の計算そのものは `e2e/mfa-flow.e2e.ts` が自動化済みで、ここで見るのは実アプリが QR コードと URI を解釈できるかである
- **手順**:
  1. `/account/security` の「多要素認証 (MFA)」を有効化し、表示された QR コードを認証アプリのカメラで読み取る
  2. アプリ側に表示されるアカウント名と発行者を確認する
  3. アプリが表示する 6 桁コードを入力して有効化を完了する
  4. ログアウトして再ログインし、チャレンジ画面で同じアプリのコードを入力する
  5. QR を使わず、画面の secret 文字列を手入力して登録した場合も 3〜4 が成立することを確認する
- **期待結果**: QR がどの認証アプリでも読み取れ、アプリ側の表示がサービス表示名 + 本人のメールアドレスで他アカウントと区別できる。生成されたコードで有効化とチャレンジの両方を通過できる。手入力の secret でも同じ結果になる

## QA-MR-07: MFA とパスキーの通知の実 Resend メール

- **契機**: 多要素認証 (MFA) の有効化 / 無効化、パスキーの登録 / 削除の通知メールテンプレート (`src/email/`) を触る PR (QA-MR-04 の通知版。同じ観点で見る)
- **契機の path**: `src/email/**`
- **前提**: [QA-MR-04](#qa-mr-04-resend-実メールのレンダリング) と同じ
- **手順**:
  1. 多要素認証 (MFA) を有効化し、受信メールを実メールクライアントで確認する
  2. 続けて無効化し、同様に確認する
  3. アカウント管理画面のセキュリティ (`/account/security`) でパスキーを登録し、受信メールを確認する
  4. 続けてそのパスキーを削除し、同様に確認する
- **期待結果**: 有効化通知・無効化通知・登録通知・削除通知が本人宛に 1 通ずつ届く。文言は canonical 用語 (「多要素認証 (MFA)」「リカバリーコード」「認証アプリ」「パスキー」) で、TOTP secret やリカバリーコードの実体を本文に含まない。パスキーの通知には提供元の名前 (Google パスワードマネージャーなど) と、心当たりがない時の手順が出る。本文中のリンクが正しい環境の URL を指す

## QA-MR-08: 実機スマートフォンでのコード入力 (数字キーボード / OTP 自動入力)

- **契機**: `MfaChallenge` / 有効化・無効化ダイアログ (`mfa-enrollment`・`mfa-disabling`) のコード入力欄を触る PR
- **契機の path**: `web/src/mfa/mfa-disabling.ts`、`web/src/mfa/pages/MfaChallenge.ts`、`web/src/mfa/mfa-code.ts`、`web/src/mfa/mfa-enrollment.ts`
- **前提**: 実機スマートフォン (iOS Safari / Android Chrome)。入力支援属性の付与自体は自動テストで確認済みで、ここで見るのは実 OS がその属性にどう反応するかである
- **手順**:
  1. 実機で `/auth/mfa` を開き、コード入力欄をタップする
  2. 認証アプリからコードをコピーし、入力欄に貼り付けて送信する
  3. リカバリーコード入力に切り替え、同様に貼り付けて送信する
- **期待結果**: 6 桁入力欄で数字キーボードが開く。OS が OTP 自動入力の候補を出した場合はタップだけで 6 桁が入る。貼り付け時に全角数字や空白が混ざっても半角詰めに正規化されて通り、`invalid_code` にならない。リカバリーコード入力に切り替えると 6 桁前提の入力制限が外れ、コードをそのまま入力・貼り付けできる

## QA-MR-09: consumer が受け取る試験用の image の画面と版上げ

- **契機**: Dockerfile の stage 構成 / `packages` の COPY 方式、試験の環境 (`testing/`・`db/testing/`)、本番以外の画面、本番以外の package、断片と publish の手順を変える PR
- **契機の path**: `Dockerfile`、`testing/**`、`db/testing/**`、`packages/auth-client-non-production/*.yml`、`packages/auth-client-non-production/*.env`、`packages/auth-client-non-production/src/**`、`web/non-production/**`、`web/vite.config.ts`、`scripts/generate-testing-fragment.sh`、`scripts/testing-image-smoke.sh`、`.github/workflows/publish-auth-client.yml`
- **前提**: consumer は試験用の image を build せず、本番以外の package に同梱した compose の断片が、publish の workflow が出した image を digest で参照する (ADR-0020 の Decision 1・2)。断片のとおりに起動した image と、本番以外の package の上書きの file (`packages/auth-client-non-production/compose.development.yml`) を足して開発環境への中継として同じ image を起動した container の、起動と応答は `scripts/testing-image-smoke.sh` が確かめ、PR の CI の docker job と publish の workflow が同じ script を流す。このケースは browser でしか見られない画面と、版上げで volume を引き継ぐことを見る。port 3100 と開発環境の network `taimei-network` が競合するため、本 repo の compose を先に落とす (`docker compose down`)。SDK と本番以外の package を build しておく (`bun run build:packages`)。`qa` を使う手順は、次で試験の値と断片を起動する関数を入れた同じ shell で、repo の root から実行する: `export TAIMEI_AUTH_URL=http://localhost:3100 TAIMEI_AUTH_HOSTNAME=localhost TAIMEI_AUTH_COOKIE_DOMAIN= TAIMEI_AUTH_CONSUMER_ORIGINS=http://localhost:3000 TAIMEI_AUTH_APP_NAME=qa-mr-09; unset TAIMEI_AUTH_SECRET; qa() { printf 'services:\n  taimei-auth:\n    image: taimei-auth-testing:local\n    ports: ["127.0.0.1:3100:3100"]\n' | docker compose -p qa-mr-09 -f packages/auth-client-non-production/compose.template.yml -f - "$@"; }`
- **手順**:
  1. `docker build --platform linux/amd64 --target dev -t taimei-auth-testing:local .` (`packages/auth-client-non-production/compose.template.yml` の `taimei-auth` の `platform` に合わせる。手順 5 も同じ)
  2. `bash scripts/testing-image-smoke.sh taimei-auth-testing:local`
  3. `qa up --wait` の後、Chrome で `http://localhost:3100/auth/?service_name=accounts&redirect_url=http://localhost:3100/account` と `http://localhost:3100/auth/signup?service_name=accounts&redirect_url=http://localhost:3100/account` を開き、続けて同じ browser で `http://localhost:3100/dev-home?service_name=accounts&redirect_url=http://localhost:3100/account` を開いて `dev-owner@example.com` を選ぶ
  4. `qa down` → `qa up --wait` の後、手順 3 の browser で `http://localhost:3100/account` を開き直す
  5. 版上げの確認: `git worktree add /tmp/qa-mr-09-main main && docker build --platform linux/amd64 --target dev -t taimei-auth-testing:main /tmp/qa-mr-09-main` で main の image を build し、`qa down -v` の後に image を `taimei-auth-testing:main` に替えた override で `up --wait` → `down` し、`qa up --wait` で branch の image を同じ volume で起動し、`http://localhost:3100/dev-home` を開く。`git worktree remove /tmp/qa-mr-09-main` で後片付けする
  6. 手順 3 の browser で `http://localhost:3100/dev-home?service_name=accounts&redirect_url=http%3A%2F%2Flocalhost%3A3100%2Faccount%3Fa%3D1%26b%3D2` を開いて `dev-admin@example.com` を選び、戻った開発者ホームの「アプリケーションに戻る」を押す。次に `http://localhost:3100/dev-home?service_name=accounts&redirect_url=https://evil.example/` を開く
  7. 手順 3 の browser で `http://localhost:3100/auth/?service_name=accounts&redirect_url=http://localhost:3100/account`、`http://localhost:3100/dev-home` を順に開き、`qa logs taimei-auth` を流す
  8. 後片付け: `qa down -v`
- **期待結果**: 手順 2 は 0 で終わる。手順 3 の `/auth/` と `/auth/signup` は本番と同じ共通ログイン画面と共通サインアップ画面 (メールの入力欄。サインアップは名前の欄も) を出し、利用者の一覧と「本番以外の環境」の帯を出さない。開発者ホームは開発用アカウントの一覧を出す。`dev-owner@example.com` を選ぶと、同じ query の開発者ホームに戻って「… でログインしました」とその利用者を出し、「アプリケーションに戻る」を押すと、`/account` に移ってその利用者でログインした状態になる。手順 4 はログインしたまま `/account` を表示する。手順 5 は branch の image が healthy になり、開発者ホームの一覧に開発用アカウントが出る。手順 6 の開発者ホームは上端に「本番以外の環境」の帯、ログイン中の利用者の名前とメール、利用者の一覧 (候補が 8 人を超えた時は「利用者を絞り込む」欄も)、戻り先の URL と「アプリケーションに戻る」を出し、一覧で `dev-admin@example.com` を押すと、同じ query の開発者ホームに戻って「… でログインしました」と `dev-admin@example.com` を出し、「アプリケーションに戻る」を押すと、`/account?a=1&b=2` (query が `&` で 2 つに分かれたまま) に移って `dev-admin@example.com` でログインした状態になる。許可されない `redirect_url` を付けた開発者ホームを開くと `/auth/error?reason=invalid_redirect_url` に移る。手順 7 の共通ログイン画面に「パスキーでログイン」が出る (Chrome はパスキーに対応する)。開発者ホームに「フィーチャーフラグ」の link が出ない。log に `feature-flags:` を含む warning が出ない

## QA-MR-10: 事業所作成直後の `/account` 即表示 (Hyperdrive query cache 非再発)

- **契機**: 本番 Hyperdrive config の作り直し / `wrangler.jsonc` の `hyperdrive` を触る PR、`db/client.ts` / `db/repositories/membership.ts` の読み取り経路を触る PR、および本番デプロイ後
- **契機の path**: `wrangler.jsonc`、`db/client.ts`、`db/repositories/membership.ts`
- **前提**: production。Hyperdrive の query cache (既定 max_age 60s) が有効だと、作成前に cache された空の membership 一覧が作成直後の読み取りに返り、`/account` が `/auth/signup/company` へ戻す (2026-09-03 に本番で再現。ADR-0011 Consequences 参照)。local の Hyperdrive local mode は cache しないため再現せず、実 Hyperdrive でしか確認できない
- **手順**:
  1. `bunx wrangler hyperdrive get <hyperdrive.id>` で `caching.disabled` が `true` であることを確認する
  2. 未使用のメールアドレスで `/auth/signup?service_name=accounts&redirect_url=<origin>/account` から Magic Link 登録し、事業所登録画面に着地する
  3. 事業所名を入力して「事業所を作成」を押す
  4. DevTools → Network で作成直後の `GET /api/account/memberships` の応答本文を確認する
- **期待結果**: 作成の直後 (60 秒待たず) に `/account` が「現在の事業所」に作成した事業所を表示し、事業所登録画面へ戻らない。手順 4 の応答に作成した membership が 1 件含まれる

## QA-MR-11: Effect runtime と ALS の共存 (remote workerd、ADR-0017)

- **契機**: `effect` の version 変更、runtime / adapter / ports / Guard / Use-case の Effect 様式 (ADR-0017) を切り替える PR、および本番デプロイ後
- **契機の path**: `package.json`、`src/runtime.ts`
- **前提**: ALS と Effect scheduler の組み合わせは実 workerd でしか観測できない (local の miniflare では再現しない)。runtime が実 workerd と実 binding で動くことと、guard の failure が client への応答の形に変換されることは、`deploy.yml` の preview smoke (`scripts/preview-smoke.sh`) が毎デプロイ自動で確認する (`/health` を 20 回連続で呼ぶことと、未認証の `GET /api/account/memberships` が 401 `{"_tag":"Unauthorized"}` を返すこと)。認証付き経路は session cookie が要るため自動化せず、デプロイ後のブラウザ確認に留める (runtime の機構は `/health` と同じである。残るリスクには、adapter と SPA の API の ErrorReporter が Sentry に送る 500 で気づき、`wrangler rollback` で戻す)
- **手順**:
  1. Deploy workflow の "Preview smoke (gate)" step が緑で、ログに `/api/account/memberships (no cookie): 401 {"_tag":"Unauthorized"}` が出ていることを確認する
  2. デプロイ後、本番にブラウザでログインして `/account` を開き、現在の事業所と所属一覧が表示されることを確認する (guard の actor 解決 → ports → RoutingPool が Effect runtime 上で動くことの観測)
  3. `/account/members` で自分以外の member の役割を 1 段変えて戻す (use-case の tx が request の ALS pool で commit することの観測。変更は元に戻す)
  4. `handler` tag の値が `src/sentry.ts` の `TRANSPORT_HANDLER_TAGS` のどれかである新規 event が Sentry に出ていないことを確認する
- **期待結果**: 1 が緑、2〜3 が期待どおり、4 に新規 event が無い (用語は ADR-0017 の Decision)

## QA-MR-12: 実機のパスキーの登録・ログイン・削除

- **契機**: パスキーの登録、ログイン、削除の server の処理か、パスキーの画面 (共通ログイン画面の入口、`/account/security` のパスキーの欄) を触る PR。staging は main からしか deploy しないので、この項目は merge の前には行えない
- **契機の path**: `src/passkey/**`、`src/handlers/passkey-http-api.ts`、`web/src/passkey/**`、`web/src/auth/pages/SignInOrSignUp.ts`
- **前提**: staging (`https://taimei-auth-staging.taimei-staging.workers.dev`) で行う。登録、ログイン、削除の流れは `e2e/passkey-*.e2e.ts` が browser の virtual authenticator で自動化済みで、ここで見るのは実機の OS と browser が WebAuthn の呼び出しにどう応えるかである
- **機材**: Mac の Touch ID (Chrome と Safari)、iPhone (Safari)、Mac の Chrome に入れた 1Password の拡張は必須。1Password の拡張は browser の WebAuthn の API を自前の実装に差し替え、仕様と違う形の応答を返すことがある (#555)。Windows Hello と Android は機材がある時だけ行う
- **手順**: 1〜4 は機材ごとに、MFA を有効にしていない user と有効にした user を 1 人ずつ用意して行う
  1. 多要素認証 (MFA) を有効にしていない user でログインし、`/account/security` でパスキーを登録する
  2. ログアウトし、`/login` から開いた共通ログイン画面で「パスキーでログイン」を押し、1 のパスキーでログインする
  3. `/account/security` で 1 のパスキーを削除し、ログアウトして 2 をもう一度行う
  4. 多要素認証 (MFA) を有効にした user で 1〜2 を行う
  5. パスキーに対応していない browser (例: Firefox の `about:config` で `security.webauth.webauthn` を `false` にしたもの) で、`/login` から開いた共通ログイン画面と `/account/security` を開く
- **期待結果**: 1 で一覧に、同梱の表 (`src/passkey/passkey-providers.ts`) で aaguid から引いた提供元の名前が出る (表に無い提供元は「パスキー」)。2 で `/account` に移る。3 で削除したパスキーではログインできず、共通ログイン画面に失敗の文言が出て、そのまま Magic Link を送れる。4 でログインは MFA チャレンジの画面 (`/auth/mfa`) を経ずに `/account` へ移る。5 で共通ログイン画面に Magic Link の入力欄が出て「パスキーでログイン」は出ず、`/account/security` にも登録の入口が出ない。FAIL の時は本番の新しい version を 100% にせず、直す PR を出す

## QA-MR-13: 開発環境のフィーチャーフラグを Local Explorer で切り替え、worker の読み直し、再起動、image の作り直しの後も残る

- **契機**: 開発環境の compose の起動、開発環境の入口、本番以外の wrangler の設定、フィーチャーフラグの評価を変える PR
- **契機の path**: `docker-compose.yml`、`Dockerfile`、`scripts/wrangler-dev.sh`、`testing/dev-worker.ts`、`testing/wrangler.jsonc`、`testing/non-production-routes.ts`、`testing/non-production-worker.ts`、`src/feature-flags.ts`
- **前提**: 開発環境がフィーチャーフラグを wrangler の手元の置き場 (`wrangler dev` が手元に持つ flag の保存先) で評価することは ADR-0030 の Decision 6 にある。`bun test` は workerd の中の手元の置き場に届かないので、ここで compose ごと見る。`docker compose up --build --watch` で開発環境を起動しておく。flag は機能に使っていない見本の key `qa-example` で作る。手元の置き場に `qa-example` が残っていれば、手順 2 の画面の「Row actions」の「Delete」で消しておく。`docker compose down -v` は使わない (開発環境の DB も消える。同じ Decision 6)
- **手順**:
  1. `http://auth.taimei-code.localhost:3100/dev-home` を開く
  2. 1 の開発者ホームの「フィーチャーフラグ」の link を押して Local Explorer の Flagship の画面 (`http://localhost:3100/cdn-cgi/local/explorer/flagship/FLAGS`) を開き、「Create flag」で Key に `qa-example` を入れ、Default は off のまま、「Add rule」の後に「Remove condition」で条件の無いルール (Serve は `on`) にして作る
  3. 2 の画面の `qa-example` の「Row actions」で「Disable」を押す
  4. `src/` の file を 1 つ保存し直し、worker が読み直された後に 2 の画面を開き直す
  5. `docker compose restart auth-service` の後に、2 の画面を開き直す
  6. `package.json` の末尾に空行を 1 つ足して保存し、watch が image を作り直して `docker compose ps auth-service` の CREATED が新しくなった後に、2 の画面を開き直す。足した空行を消して保存し直し、watch がもう一度 image を作り直し終えるのを待つ
  7. `docker compose down` の後に `docker compose up --build --watch` で起動し直し、2 の画面を開き直す
  8. `http://auth.taimei-code.localhost:3100/testing/v1/feature-flags/qa-example` を開く。2 の画面で `qa-example` の「Row actions」で「Enable」を押し、同じ URL を開き直す
  9. 後片付け: 2 の画面で `qa-example` を「Delete」で消し、8 の URL を開き直す
- **期待結果**: 1 の開発者ホームに「フィーチャーフラグ」の link が出る。2 で link を押すと Local Explorer の Flagship の画面が開き、URL は手順 2 の URL と同じである。2 の後の画面に `qa-example` が出る。4〜7 の画面で `qa-example` は Disabled のまま残る。8 の診断の応答は Disabled の時に `{"on":false}`、Enable の後に `{"on":true}` になる。9 で消した後は `{"on":false}` になる (flag が無い時も未公開。ADR-0030 の Decision 3)

## QA-MR-14: 実物の consumer (taimei) を開発環境につなぎ、開発環境のログインが consumer から見える

- **契機**: 開発環境の compose、本番以外の package の compose の上書きの file、開発環境の固定の値の file、試験用の image の中継を変える PR
- **契機の path**: `docker-compose.yml`、`packages/auth-client-non-production/compose.development.yml`、`packages/auth-client-non-production/development-environment.env`、`testing/dev-environment-relay.ts`
- **前提**: 中継の起動と応答は `scripts/testing-image-smoke.sh` が確かめる。このケースは、実物の consumer の compose と開発環境を組み合わせた時の、browser のログインと失敗の止まり方を見る。macOS で行う (Linux の host は範囲の外)。taimei の repo を手元に置き、その `bun install` で入る `@taimei-code/auth-client-non-production` が上書きの file を含む版である。taimei の image を build するので、taimei の `NPM_TOKEN` が有効である。taimei の compose と開発環境の compose は、どちらも `down -v` を使わない (taimei の DB は 2 つの場面で同じものを使い続け、手順 7 がそれを見る)。起動は開発環境が先、taimei が後で、落とす時は taimei が先である。以下、「開発環境」は本 repo の compose、「つなぐ方」は taimei の `bun run up:auth-dev`、「つながない方」は taimei の `docker compose up --build --watch` を指す
- **手順**:
  1. 本 repo で `docker compose up --build --watch` で開発環境を起動し、taimei の repo でつなぐ方を起動する。`http://app.taimei-code.localhost:3001/dev-home` を開いて `dev-owner@example.com` を選び、`http://app.taimei-code.localhost:3001/dashboard/teams` でチームを 1 つ作る
  2. ログインしていない別の browser (Chrome の別の profile など) で `http://app.taimei-code.localhost:3001/auth` を開く
  3. taimei の `src/` の file を 1 つ保存し直し、watch が taimei の app を読み直した後に、手順 1 のチームの一覧と手順 2 の共通ログイン画面を開き直す。保存し直した変更は戻す
  4. taimei の compose を落とし (`docker compose -f docker-compose.yml -f ./node_modules/@taimei-code/auth-client-non-production/compose.development.yml -f docker-compose.auth-dev.yml down`)、開発環境を動かしたまま、つながない方を起動する。止まったら `docker compose down` で落とす
  5. 本 repo で `docker compose stop auth-service` の後に、つなぐ方を起動し、止まったら taimei の repo で `docker compose -f docker-compose.yml -f ./node_modules/@taimei-code/auth-client-non-production/compose.development.yml -f docker-compose.auth-dev.yml logs taimei-auth` を見て、手順 4 と同じ command で落とす
  6. 本 repo で `docker compose down` の後に、つなぐ方を起動する
  7. 開発環境を落としたまま、つながない方を起動し、`http://app.taimei-code.localhost:3001/dev-home` で `dev-owner@example.com` を選び直して (場面ごとに auth が違い、前の場面の session は使えない)、チームの一覧を開き、チームを 1 つ作る。taimei を落とし、開発環境を起動してからつなぐ方を起動し、同じく開発者ホームで `dev-owner@example.com` を選び直して、チームの一覧を開く
  8. 後片付け: 手順 1 と 7 で作ったチームを「チームを削除」で消し、taimei を手順 4 と同じ command で落とす
- **期待結果**: 手順 1 の開発者ホームは auth ホスト (`http://auth.taimei-code.localhost:3100`) に開き、「フィーチャーフラグ」の link を出す (試験用の image は出さないので、開発環境が応えていることが分かる)。選んだ利用者で taimei のチームの一覧に入り、チームを作れる。手順 2 で開発環境の auth ホストの共通ログイン画面が開く。手順 3 は watch が app を読み直してもログインしたままで、共通ログイン画面も開く。手順 4 は `port is already allocated` で止まり、taimei の DB と試験用の image の DB の container が起動したまま残る。手順 5 は約 1 分で `container taimei-taimei-auth-1 is unhealthy` で止まり、`taimei-auth` の log に `開発環境 (auth-service:3100) に届かない` が出る。手順 6 は数秒で `network taimei-network declared as external, but could not be found` で止まる (中継の container は作られず、log は出ない)。手順 7 は、つながない方の開発者ホームが「フィーチャーフラグ」の link を出さず、どちらの場面のチームの一覧にも、手順 1 と 7 で作ったチームが両方出る

## QA-MR-15: 名前付き entrypoint を service binding で呼ぶ (実 workerd)

- **契機**: Worker の入口、本番以外の入口を作る共通の file、consumer の API の handler を変える PR
- **契機の path**: `src/worker.ts`、`testing/non-production-worker.ts`、`src/handlers/consumer-http-api.ts`、`src/handlers/web-handler-http-api.ts`
- **前提**: bun の試験 (`testing/__tests__/worker-entries.test.ts`) は `cloudflare:workers` を差し替えて入口を動かすので、workerd が名前付き entrypoint を見つけて呼ぶことは確かめない。このケースは e2e の入口を `wrangler dev` で動かし、binding を張った別の Worker から呼ぶ。手順 1 の前提は `bun run test:e2e` と同じである (`e2e/CLAUDE.md`)
- **手順**:
  1. 本 repo で `bash e2e/start-server.sh` を起動し、`curl -s -o /dev/null -w '%{http_code}' http://localhost:3110/health` が `200` を返すまで待つ
  2. repo の外の空の dir に、次の `wrangler.jsonc` と `probe-worker.js` を置く

     ```jsonc
     {
       "name": "consumer-entrypoint-probe",
       "main": "probe-worker.js",
       "compatibility_date": "2025-04-01",
       "services": [{ "binding": "AUTH", "service": "taimei-auth-non-production", "entrypoint": "ConsumerEntrypoint" }]
     }
     ```

     ```js
     export default {
       async fetch(request, env) {
         const url = new URL(request.url);
         const init = { method: request.method, headers: request.headers, redirect: "manual" };
         if (request.method === "POST") init.body = await request.text();
         const response = await env.AUTH.fetch(new URL(url.pathname, "https://taimei-auth"), init);
         return Response.json({ status: response.status, body: await response.text() });
       },
     };
     ```

  3. 手順 1 の起動が済んでから、その dir で本 repo の `node_modules/.bin/wrangler dev --port 8793 --inspector-port 9333` を起動する。手順 1 の server の起動中に probe を起動した時は、binding の行が `[connected]` でも、要求が `Network connection lost` で返ったことがある (2026-12-13)。その時は、手順 1 の server が file の変更で読み直した後に届いた
  4. `curl -s http://127.0.0.1:8793/consumer-api/session` と `curl -s -X POST -H 'content-type: application/json' -d '{"companyId":"cmp_xxxxxxxxxxxxxxxxxxxxxxxx","userIds":[]}' http://127.0.0.1:8793/consumer-api/check-memberships` を送る
  5. 同じ 2 つを、probe を通さずに `http://localhost:3110` (公開の default export) へ送る
  6. 後片付け: probe と手順 1 の server を止め、手順 2 の dir を消す
- **期待結果**: 手順 4 は `{"status":401,"body":"{\"_tag\":\"NotSignedIn\"}"}` と `{"status":200,"body":"{\"_tag\":\"NotFound\"}"}` を返す (DB に届く `check-memberships` も名前付き entrypoint で応える)。手順 5 は、session が `200` で SPA の `index.html` を返し、`check-memberships` が `405` を返す (どちらも consumer の API 契約の応答ではない)
