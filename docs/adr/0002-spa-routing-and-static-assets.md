# ADR-0002: 共通画面 SPA は単一 Vite build を `/auth/*` と `/account/*` の両方で配信する

## Context

**共通画面 SPA** (GLOSSARY.md) は `web/dist` に build する。**共通ログイン画面** は `/auth/` 配下、**アカウント管理画面** は `/account/` 配下にある。両者を別の build に分けず、1 つの build を 2 つのパスで配信し、route だけを SPA の router で分ける。router の選択は ADR-0036 にある。

## Decision

- Vite の `base` は `/auth/` に固定する (`web/vite.config.ts`)。生成される asset の URL (script や link の href) はすべて `/auth/assets/*` を指す。
- **auth ホスト** は `/auth/*` を、`/auth` を剥がして `web/dist` から配信し、`/account/*` には `web/dist/index.html` を返す (SPA fallback)。
- router は Vite の `base` から path を導かない。route に `/auth` と `/account` の絶対パスを直接書く。

### 拡張子付きのパスは SPA fallback しない

`/account/foo.js` のように拡張子のあるリクエストは asset として扱い、存在しなければ 404 を返す。SPA fallback で index.html を返すと、ブラウザがそれを script として解釈し、パースエラーで画面が壊れる。拡張子は正規表現 `/\.[a-zA-Z0-9]+$/` で検知する。

### session に応じた redirect は静的配信より前に置く

`/auth/` と `/auth/signup` でログイン済みの session を検知したら、行き先へ直接 302 する (ログイン画面を再表示して改めてメールアドレスを入力させる冗長な UX を避けるため)。対象は session の cookie と、検査を通る query を持つ訪問だけである。移し先は **redirect_url**、所属が無ければ事業所の登録、**invitation** の token があれば招待の受諾である。静的配信は `/auth/` に index.html を返して後続の handler に渡さないので、この redirect は静的配信より前に登録する。`/` と `/login` は、session があれば **アカウント管理画面** へ移す (**`/login` ショートカット**)。

`/auth/error` と `/auth/verify-magic-link` は対象外である。`signup_already_completed` の表示や Magic Link の着地では、session があっても画面を表示する必要がある。

ログアウトや退会の後に開くログイン画面は、意図して `/auth` (スラッシュ無し) にする。2 つの入口は `web/src/app/leave-spa.ts` が定義する。

### document を読み直す規則

`/auth` と `/account` をまたぐ遷移と、認証の状態が変わった後の遷移は、client 側の遷移ではなく document を読み直す。認証の状態は「誰の session か、session があるか」で、変える操作は sign-in、sign-out、MFA の challenge の通過、招待の受諾 (未ログインから)、退会 (最後の事業所の削除と、最後の事業所から抜けることを含む) である。現在の事業所の切り替えと、ほかの事業所が残る時の事業所の削除は session を変えないので、document は読み直さず、現在の事業所を読み直して page を入れ直す。

理由は 2 つある。1 つは、session に応じた redirect が document の要求でしか動かないことである。もう 1 つは client に持つ値の鮮度で、古い所属の一覧が残ったまま `/account` を開く前の確認がそれを読むと、事業所の作成や招待の受諾の直後でも事業所登録へ戻してしまう。

### security の header は buildApp の最初の middleware で付ける (#463)

- CSP・`X-Frame-Options`・`Referrer-Policy` などの header は、`src/security-headers.ts` の `securityHeaders` を `buildApp` の最初の middleware に置いて付ける。Worker (`src/worker.ts`) と Bun (`testing/bun-server.ts`) の両方が `buildApp` を通るので、API・RPC・静的な file (`ASSETS.fetch` の応答を含む) のすべてに同じ値が付く。workerd の `ASSETS.fetch` の応答の headers は書き換えられる (`wrangler dev` で確かめた)
- CSP は `'self'` の allowlist にする。document は静的で inline の script が無く、nonce や hash を差す仕組みが要らない。外の origin を許すのは `img-src` と `connect-src` だけである。`img-src` の `data:` は MFA の QR コード (`data:` URL) のため、`https://avatars.githubusercontent.com` と `https://*.public.blob.vercel-storage.com` は avatar (GitHub のログインで得た画像と、upload した画像) のため。`https:` 全体を許すと、差し込まれた `<img>` が任意の host へ値を送れる。`connect-src` の `https://vercel.com` は、avatar の upload (`@vercel/blob/client` の `upload`) が `https://vercel.com/api/blob` に要求を出すため
- CSP は Trusted Types を強制する (`require-trusted-types-for 'script'`、`trusted-types 'none'`。2026-12-26 追記 (#476))。画面は `innerHTML` などへ文字列を書かず、policy を作る library も無い。強制にして e2e の全画面を流し、違反が 0 件だったので、report-only を挟まない。HTML の文字列を書く library を足す時は、名前を決めた policy を許す
- hono の既定から 3 つの値を変える。`Strict-Transport-Security` は `max-age=86400` で `includeSubDomains` を付けない (長い max-age は誤った時に browser の cache が切れるまで戻せないので、短く始めて様子を見る)。`Cross-Origin-Opener-Policy` は `same-origin-allow-popups` (GitHub の OAuth のような、画面が開く popup を壊さない)。`Permissions-Policy` は camera・microphone・geolocation・payment・usb を止める (画面が使わない)。document の `<meta name="referrer">` は、header と同じ値を 2 か所に持たないよう外した
- `Cross-Origin-Resource-Policy: same-origin` を付ける (2026-12-26 変更 (#477))。ほかの origin の document が auth ホストの resource を読む箇所は無い。consumer は link と server 間の呼び出しだけで、メールのロゴは Vercel Blob にある。この header は応答を読ませないだけで要求は止めないので、canary (ADR-0005) の検知は続く。CORS の要求にも影響しない
- sign-out の成功の応答には `Clear-Site-Data: "storage"` を付ける。`"cookies"` は応答の登録 domain 全体 (consumer の subdomain を含む) の cookie を消すので入れない。session の cookie は better-auth の sign-out が `Set-Cookie` で消す
- `"cache"` も入れない (2026-11-22 変更、#559)。browser は HTTP cache を消し終えるまで、sign-out の応答を header ごと page に渡さない。消す時間は別の origin の分も含む browser の HTTP cache 全体の件数に応じて伸びる。手元の Chrome 157 (Mac) では、別の origin の cache が 2 万件ある時に約 1 秒かかった。staging では応答の受け取りに約 17 秒かかり、その間ログアウトの後の画面が移らなかった。`"storage"` は cache の量に関わらず数 ms で済む。`"cache"` を消さない代わりに、私的な応答を HTTP cache に入れさせない。`buildApp` が `/api/*` の応答に `Cache-Control: no-store` を付ける (2026-11-23、#561。付ける範囲は `src/__tests__/security-headers.test.ts` が固定する)。そのため `"cache"` で消すものは静的な file だけである

## Why

- 1 つの build で済むので、bundle や chunk hash の重複を避けられる
- **auth ホスト** の静的配信の配置を 1 箇所に集約できる
- `/account` を「**共通画面 SPA** 内のサブ画面」として、GLOSSARY.md の **session-aware redirect** と **`/login` ショートカット** に整合させやすい

## Consequences

- `/auth` と `/account` を別の build に分けたくなったらこの ADR を再検討する。
