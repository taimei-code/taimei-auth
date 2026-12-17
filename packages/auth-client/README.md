# @taimei-code/auth-client

taimei-auth (認証サービス) を consumer の server から使うための SDK。consumer の API 契約と、taimei-auth の画面の URL を組み立てる関数 (URL builder) を配る。

URL builder (`@taimei-code/auth-client`) は runtime に依存しない。consumer の API 契約 (`./consumer-api`) だけが、peerDependencies の `effect` に依存する。

## 導入

GitHub Packages で公開している。`.npmrc` に registry と、`read:packages` を持つ token を設定する。

```ini
@taimei-code:registry=https://npm.pkg.github.com
//npm.pkg.github.com/:_authToken=${NPM_TOKEN}
```

`./consumer-api` を使う時は peerDependencies の `effect` (^4.1.5) も入れる。

## URL builder

taimei-auth が変えた時に SDK の版上げで届くよう、taimei-auth の画面の URL を consumer のコードに直接書かない。

| 書かないもの | 使う export |
|---|---|
| login 画面の URL (`/auth/`) | `buildAuthLoginUrl({ authBaseUrl, service, returnTo, signUpUrl?, hash? })` |
| エラー画面の URL (`/auth/error`) と理由 | `buildAuthErrorUrl({ authBaseUrl, reason })`、`AUTH_ERROR_REASONS` |
| 事業所作成画面の URL | `buildCompanySignupUrl({ authBaseUrl, service, returnTo })` |
| メンバー画面の URL | `buildMembersUrl({ authBaseUrl, service, returnTo })` |
| アカウント管理画面の URL | `buildAccountUrl({ authBaseUrl })` |

`authBaseUrl` は auth ホストの origin、`service` は consumer が taimei-auth に登録した service 名である。URL を組む関数は `authBaseUrl` の末尾の `/` の有無に左右されない。redirect は consumer が行う。

## consumer の API 契約

`@taimei-code/auth-client/consumer-api` は、auth ホストが consumer に提供する API の宣言を配る。`ConsumerApi` は Effect の `HttpApi` で、auth ホストと consumer が同じ宣言を読む。client は `HttpApiClient` で作る。

<!-- typecheck: declare const authBaseUrl: string; -->
```ts
import { Effect } from "effect";
import { FetchHttpClient } from "effect/http";
import { HttpApiClient } from "effect/http-api";
import { ConsumerApi } from "@taimei-code/auth-client/consumer-api";

const client = Effect.runSync(
  HttpApiClient.make(ConsumerApi, { baseUrl: authBaseUrl }).pipe(
    Effect.provide(FetchHttpClient.layer),
    Effect.provideService(FetchHttpClient.RequestInit, { redirect: "manual" }),
  ),
);

const checkSession = (cookie: string | undefined) =>
  client.consumer
    .session({ headers: { cookie } })
    .pipe(Effect.catchTag("NotSignedIn", () => Effect.succeed(undefined)));
```

- `authBaseUrl` は auth ホストの origin である。endpoint の path は `ConsumerApi` が持つので、`baseUrl` に足さない。
- client は 1 度作って使い回す。request ごとに作らない。
- `redirect: "manual"` を外さない。`follow` にすると、`fetch` が auth ホストの 302 を辿り、辿った先の応答を client が契約の応答として読む。辿った先が契約の形の JSON を返すと、成功になる。
- `session` は cookie header を渡すと `SessionAnswer` を返す。cookie の無い要求も `cookie: undefined` で送れる。cookie header は request のものをそのまま渡す。session cookie の名前と値の形は、consumer が知らなくてよい。
- `SessionAnswer` の `currentCompany` は現在の事業所と、その事業所での role の組である。`null` の時は現在の事業所が無い。
- `SessionAnswer` の `justSignedUp` は新規登録の直後なら `true` である。
- `checkMemberships` は `{ companyId, userIds }` を受けて `MembershipAnswer` を返す。`userIds` は `MAX_CHECKED_USER_IDS` 件ずつに分けて送る。`companyId` は `Schema.decodeUnknownSync(CompanyId)(value)` で作る。
- 通信は `HttpClient` が行う。`FetchHttpClient.layer` が使う fetch は、`Effect.provideService(FetchHttpClient.Fetch, fetchOfYours)` で差し替えられる。
- 失敗のうち、`NotSignedIn` (`session` だけが返す) だけが「sign in していない」を表す。`HttpClientError` (通信の失敗、auth ホストの障害) と `SchemaError` (応答や入力の形が契約に合わない) は「確かめられなかった」として扱い、「sign in していない」や「事業所が無い」にしない。

export は次のとおりである。値の形は `dist/consumer-api.d.ts` にある。

| export | 内容 |
|---|---|
| `ConsumerApi` | consumer の API 契約 (`HttpApi`) |
| `CONSUMER_API_PATH` | endpoint の path の接頭辞 |
| `SessionAnswer` | `session` の成功の schema |
| `Member` | `SessionAnswer` の `members` の要素の schema |
| `MembershipAnswer` | `checkMemberships` の成功の schema |
| `MAX_CHECKED_USER_IDS` | `checkMemberships` に 1 回で渡せる `userIds` の上限 |
| `CompanyId` | 事業所 id の schema |
| `Role` | role の schema |
| `NotSignedIn` | `session` の失敗。sign in していない |

## 本番以外 (試験の環境、開発環境、開発者ホーム、試験 API)

試験の環境の compose の断片、開発環境につなぐ上書き、開発者ホームの URL、試験 API の client は、本番以外の package `@taimei-code/auth-client-non-production` が配る。使い方はその package の README にある。6.x から移る手順は `CHANGELOG.md` の 7.0.0 の「移行」にある。

## 版上げ

この package の `CHANGELOG.md` に、版ごとの変更と移行の手順がある。版を上げる時は、今の版から上げる先の版までの「Breaking changes」と「移行」を読む。
