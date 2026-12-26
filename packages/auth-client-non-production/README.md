# @taimei-code/auth-client-non-production

taimei-auth (認証サービス) を本番以外で使うための package。試験の環境を起動する command、開発環境の固定の値の file、開発者ホームの URL、試験 API の client を提供する。consumer の本番のコードが使うものは `@taimei-code/auth-client` (SDK) にある。

## 導入

SDK と同じく GitHub Packages で公開している (registry と token の設定は SDK の README の「導入」にある)。consumer の本番のコードは使わないので、devDependencies に入れる。

この package は SDK を同じ版に固定した peerDependency で宣言する。SDK と同じ版を入れ、版を上げる時も 2 つを同じ版にそろえる。違う版にすると、試験の環境の auth ホストと本番の client が違う版で動く。

## 試験の環境 (e2e と手元の確認)

開発者ホームと試験 API の path は consumer のコードに直接書かず、`DEV_HOME_PATH`、`TESTING_PATH` を使う。

### 起動

`bunx --no-install taimei-auth-testing` は、試験用の server を host の process で起動する。server・migration・画面はこの package に入っているので、Docker の image は要らない。Bun 1.4 以降が要る。

```sh
DATABASE_URL=postgres://postgres:password@127.0.0.1:5432/auth \
TAIMEI_AUTH_URL=http://auth.example.localhost:3100 \
TAIMEI_AUTH_COOKIE_DOMAIN=example.localhost \
TAIMEI_AUTH_CONSUMER_ORIGINS=http://app.example.localhost:3000 \
TAIMEI_AUTH_APP_NAME=example \
bunx --no-install taimei-auth-testing
```

| 変数 | 値 |
|---|---|
| `DATABASE_URL` | 必須。taimei-auth だけが使う空の DB。手元の host の DB だけを受け、consumer の表がある DB は拒む |
| `TAIMEI_AUTH_URL` | 必須。試験の環境での auth ホストの URL (例 `http://auth.example.localhost:3100`)。session cookie には `Secure` が付くので、http で動かす時の host は `localhost` か `*.localhost` にする (browser は http の `Secure` cookie を、この 2 つの host の時だけ受け取る) |
| `TAIMEI_AUTH_COOKIE_DOMAIN` | 必須。session cookie の domain (例 `example.localhost`)。localhost で動かす時は空にする |
| `TAIMEI_AUTH_CONSUMER_ORIGINS` | 必須。consumer の origin。複数なら `,` でつなぐ |
| `TAIMEI_AUTH_APP_NAME` | 必須。メールなどに出す service の表示名 |
| `TAIMEI_AUTH_PORT` | 任意。待ち受ける port (既定 3100) |
| `TAIMEI_AUTH_SECRET` | 任意。session cookie の署名の鍵。渡さなければ、この package の既定値を使う。既定値は package に入って配られるので、試験の環境の外で使わない。渡す時は 32 文字以上にする |

- consumer の app は試験の環境の auth ホストに consumer の API 契約で問い合わせる (client の作り方は SDK の README の「consumer の API 契約」にある)
- `--no-install` を付けると、package を入れていない場所で打った時に、公開の npm から同じ名前の package を取らずに止まる
- 変数が足りない時、port が使用中の時、`APP_ENV` に本番以外でない値が入っている時も、DB に書く前に理由を出して 0 以外で終わる
- migrate を終えて `/health` が 200 を返すと使える。DB の中身は command を止めても残る
- `127.0.0.1` だけで待ち受ける。container や別の machine からは届かない
- consumer の `.env` を読まない。上の変数のほかの環境変数は、`DATABASE_URL` に無い利用者名とパスワードを補う `USER` と `HOME` だけが server に届く

### 開発環境につなぐ

試験の環境の auth ホストの代わりに、同じ machine で動いている taimei-auth の開発環境 (taimei-auth の開発者が、taimei-auth の repo の compose で手元に動かし続ける auth ホスト) を使う時は、consumer の app を、開発環境の URL に向けて起動する。開発環境は host の port で待ち受けるので、間に置くものは無い。

開発環境は自分の固定の値で動く。固定の値はこの package の `development-environment.env` にある。consumer の設定がこの値と違うと、ログインが通らないか cookie が届かない。

| 変数 | 値 |
|---|---|
| `AUTH_SERVICE_URL` | auth ホストの URL |
| `AUTH_COOKIE_DOMAIN` | cookie の domain |
| `AUTH_CONSUMER_ORIGIN` | 開発環境が信頼する consumer の origin |
| `AUTH_TRUSTED_ORIGINS` | 開発環境が信頼する origin の一覧。`AUTH_CONSUMER_ORIGIN` と `AUTH_SERVICE_URL` を並べたもの |

- consumer の app は開発環境につなぐ時にこの file を読み、上の変数名で値を読む。app を compose で動かす時は、app の service の `env_file` に `./node_modules/@taimei-code/auth-client-non-production/development-environment.env` を足す
- consumer の app の service の `environment` には、file と同じ名前の変数を書かない。`environment` の値は `env_file` の値に勝つ
- consumer の TypeScript (E2E など) も同じ file を `node:util` の `parseEnv` (Node 20.12 以降と Bun) で読み、返った object から値を取る (`@types/node` は戻り値を `object` と書くので、`Record<string, string>` として受ける)。`process.loadEnvFile` は `process.env` にすでにある変数を上書きしないので、shell や CI の値が file の値に勝つ。path は consumer の repo の root から数える

  ```ts
  import { readFileSync } from "node:fs";
  import { parseEnv } from "node:util";

  const { AUTH_SERVICE_URL, AUTH_COOKIE_DOMAIN, AUTH_CONSUMER_ORIGIN } = parseEnv(
    readFileSync("node_modules/@taimei-code/auth-client-non-production/development-environment.env", "utf8"),
  ) as Record<string, string>;
  ```

- file から読めない consumer の設定 (compose の `ports` と host 名、dev server の port) は、consumer の repo の試験で、file の値と一致することを確かめる
- 応える auth は開発環境なので、試験の環境とは違い、taimei-auth の版は開発環境の checkout の版で、フィーチャーフラグは開発環境で切り替えたとおりになる
- 開発環境を落としている時は、接続できずに失敗する

### 開発者ホームで開発用アカウントにログインする

試験の環境で利用者を選んでログインする時は、開発者ホーム (`buildDevHomeUrl` の URL) を開く。ログイン画面 (`buildAuthLoginUrl` の URL) は本番と同じ画面を出し、そこでは利用者を選べない。開発者ホームの一覧には次の開発用アカウントと、その browser の一覧に足された利用者が出る。利用者はログイン中にその browser で開発者ホームを開いた時に足される。試験 API で作った利用者は、その browser で `loginUrl` を開いてから開発者ホームを開く。ほかの browser でログインした利用者は出ず、選べない。

| 利用者 | 事業所 1 | 事業所 2 |
|---|---|---|
| `dev-owner@example.com` | OWNER | OWNER |
| `dev-admin@example.com` | ADMIN | MEMBER |
| `dev-member@example.com` | MEMBER | — |

- auth ホストは起動するたびに、開発用アカウントのうち無いものだけを足す。利用者と事業所の id は何度起動しても変わらない。現在の事業所は事業所 1 である

```ts
import { buildDevHomeUrl } from "@taimei-code/auth-client-non-production";

const devHomeUrl = buildDevHomeUrl({
  authBaseUrl: "http://auth.example.localhost:3100",
  service: "example-service",
  returnTo: "http://app.example.localhost:3001/current-page",
});
```

| 画面 | ログインしていない時 | ログイン中 |
|---|---|---|
| 開発者ホーム (`buildDevHomeUrl`) | 一覧を出し、選ぶと開発者ホームに戻る | ログイン中の利用者の名前、メール、所属する事業所と role を出し、一覧で別の利用者を押すと切り替えて開発者ホームに戻り、「○○ でログインしました」を出す。「アプリケーションに戻る」で `returnTo` へ移る。候補が 8 人を超えると、一覧の上の欄に名前かメールの一部を入れて一覧を絞れる。「ログアウト」のボタンでログアウトすると開発者ホームに戻る |

- 開発者ホームは、ログイン画面と同じく、`service` に許可されない `returnTo` を受けるとエラー画面へ移す。`returnTo` の origin は `TAIMEI_AUTH_CONSUMER_ORIGINS` に含める
- 開発者ホームの「アプリケーションに戻る」は、ログインし直さずに `returnTo` へ戻る
- 開発者ホームの form の POST は、Origin が `TAIMEI_AUTH_URL` の origin の時だけ受け付け、それ以外は 403 になる。browser では開発者ホームを `TAIMEI_AUTH_URL` と同じ host で開く。browser を通さずに POST する時は `Origin: <TAIMEI_AUTH_URL の origin>` を付ける

### 試験 API で試験の利用者を作る

```ts
import { createTestingClient } from "@taimei-code/auth-client-non-production";

const testing = createTestingClient("http://auth.example.localhost:3100");
const signedIn = await testing.createSignedInUser({
  companies: [{ role: "OWNER" }, { role: "MEMBER" }],
  returnTo: "http://app.example.localhost:3001/after-sign-in",
});
await page.goto(signedIn.loginUrl);
await testing.setCurrentCompany({ userId: signedIn.userId, companyId: signedIn.companyIds[1] });
```

- `createSignedInUser` は、利用者と、`companies` の順に所属を作る。最初の要素の事業所が現在の事業所になる。
- `companies` の要素は新しい事業所 `{ name?, role }` か既存の事業所 `{ companyId, role }` のどちらかで、1 回の呼び出しで混ぜて書ける。1 つの要素に `name` と `companyId` を並べて書けない。
- 新しい事業所を作る時、`OWNER` 以外の role なら、別の利用者が `OWNER` として入る。
- 既存の事業所に入れる時は、別の利用者を `OWNER` として足さない。`role` に `OWNER` を渡すと、作った利用者がもう 1 人の `OWNER` として入る。同じ事業所の同僚は先に作った利用者の `companyIds` を `companyId` に渡して作る。
- 既存の事業所には、その事業所で最も早く所属した `OWNER` が招待し、作った利用者が受諾する。その `OWNER` の招待の送信と、作った利用者の受諾が、その事業所の招待の記録と、taimei-auth が利用者の操作を追記だけで残す履歴に残る。招待は事業所ごとに 1 時間あたりの上限 (既定で 50 件) を使い、超えると 500 になる。
- 存在しない事業所か削除済みの事業所を渡すと 404、同じ `companyId` を 2 度書くと 400 になり、どちらも利用者を作らない。
- 戻り値の `loginUrl` を browser で開くと、session cookie が付いて `returnTo` へ移る。一度だけ使える。
- `returnTo` の origin は `TAIMEI_AUTH_URL` か `TAIMEI_AUTH_CONSUMER_ORIGINS` に含める。含まないと 400 になる。
- `returnTo` に招待の URL を渡さない。招待のメールが送られてログイン URL を返せず、500 になる。
- `createTestingClient` を使わずに試験 API を呼ぶ時は `Content-Type: application/json` を付ける。付けないと 400 になる。
- `setCurrentCompany` は現在の事業所を切り替える。所属しない事業所を渡すと 400、無い利用者を渡すと 404 になる。
- 失敗した時、client は status を message に含めた `Error` を投げる。
- 試験 API は誰でもログインした利用者を作れるので、試験の環境を外から届く場所で動かさない。

## 版上げ

この package と SDK の `CHANGELOG.md` に、版ごとの変更と移行の手順がある。
