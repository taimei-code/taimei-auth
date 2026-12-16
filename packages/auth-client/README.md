# @taimei-code/auth-client

taimei-auth (認証サービス) を consumer の server から使うための SDK。session の確認、現在の事業所のメンバー一覧、taimei-auth の画面の URL、taimei-auth が決める値を提供する。

SDK は runtime に依存しない。transport は consumer が組み立てて渡し、redirect と cookie の読み出しは consumer が行う。consumer の API 契約 (`./consumer-api`) だけが、peerDependencies の `effect` に依存する。

## 導入

GitHub Packages で公開している。`.npmrc` に registry と、`read:packages` を持つ token を設定する。

```ini
@taimei-code:registry=https://npm.pkg.github.com
//npm.pkg.github.com/:_authToken=${NPM_TOKEN}
```

peerDependencies の `@bufbuild/protobuf` (^2) と `@connectrpc/connect` (^2) に加えて、transport を 1 つ入れる。fetch で動く `@connectrpc/connect-web` は Node、Cloudflare Workers、Bun、Deno のどれでも使える。`./consumer-api` を使う時は `effect` (^4.1.5) も入れる。

## 組み立て

<!-- typecheck-skip: `@connectrpc/connect-web` は consumer が入れる transport で、この repo には無い -->
```ts
import { createConnectTransport } from "@connectrpc/connect-web";
import {
  AUTH_RPC_PATH,
  createAuthClient,
  createAuthGuard,
  createServiceKeyInterceptor,
  extractSessionTokenFromCookieHeader,
} from "@taimei-code/auth-client";

const client = createAuthClient({
  transport: createConnectTransport({
    baseUrl: `${authBaseUrl}${AUTH_RPC_PATH}`,
    interceptors: [createServiceKeyInterceptor(serviceKey)],
  }),
});

export const guardOf = (request: Request) =>
  createAuthGuard({
    client,
    getSessionToken: async () =>
      extractSessionTokenFromCookieHeader(request.headers.get("cookie") ?? ""),
  });
```

- `authBaseUrl` は auth ホストの origin、`serviceKey` は consumer に発行された service key である。
- auth ホストは、local 以外ではすべての RPC に service key を求める。interceptor を付けないと、すべての RPC が拒否され、guard の結果は `reason: Result.UNSPECIFIED` になる。
- `createAuthGuard` は request ごとに作る。`getSessionToken` がその request の cookie を読むためである。
- `cache` (省略可) に `(fn) => fn` の形の関数を渡すと、`getSession()` と `listMembers()` が 1 回の RPC を共有する。省略すると、呼ぶたびに RPC を送る。

## session とメンバー一覧

<!-- typecheck-skip: request の処理の本体の断片で、top level に return がある -->
```ts
import { buildAuthLoginUrl } from "@taimei-code/auth-client";

const session = await guardOf(request).getSession();
if (!session.ok) {
  return Response.redirect(buildAuthLoginUrl({ authBaseUrl, service, returnTo: request.url }), 302);
}
```

- `getSession()` は `{ ok: true, data: SessionData } | { ok: false, reason: Result }` を返す。cookie が無い時は RPC を送らず、`reason: Result.SESSION_NOT_FOUND` を返す。
- `listMembers()` は現在の事業所のメンバー一覧を返す。`getSession()` が失敗する時は同じ `reason` で失敗する。
- RPC の失敗 (通信の失敗、service key の拒否、auth ホストの障害) は例外にならず、`reason: Result.UNSPECIFIED` になる。session が無い・失効した時の `reason` (`SESSION_NOT_FOUND`・`REVOKED` など) と区別して、監視に記録する。
- `SessionData.currentCompany` は、現在の事業所と、その事業所での role の組である。値がある時は `currentCompany.role` で権限を決め、`undefined` の時は権限なしとして扱う。
- 事業所が未選択かは `SessionData.companyId` で分け、`undefined` の時は `buildCompanySignupUrl` の画面へ移す。`currentCompany` だけで分けると、role が SDK の知らない値の user も事業所作成の画面へ移り、戻ってくる。
- `SessionData.companyId` と `SessionData.role` は deprecated で、値は今までと同じである。
- 現在の事業所があり role が SDK の知らない値の時も、`getSession()` は成功する。`currentCompany` は持たず、`companyId` は今までの値、`role` は `undefined` である。
- `Member.role` が `undefined` の時は、権限なしとして扱う。
- 新規登録の直後かは `isJustSignedUp(session.data)` で判定する。user を作ってから Magic Link の有効期限の内側なら `true` を返す。`user.createdAt` と有効期限を自分で比べない。
- redirect は consumer が行う。SDK は redirect をしない。
- 1 request で auth ホストに送る RPC は `/rpc/auth.v1.AuthService/GetSession` の 1 回である。auth ホストが `GetSession` を持たない (`Unimplemented`) 時だけ、`VerifySession` と `ListCurrentCompanyMembers` を順に送る。

値の約束の詳細は、この package の `dist/types.d.ts` と `dist/gen/auth/v1/auth_pb.d.ts` のコメントにある。

## SDK の export を使い、自分で書かないもの

taimei-auth が変えた時に SDK の版上げで届くよう、次の値を consumer のコードに直接書かない。

| 書かないもの | 使う export |
|---|---|
| session cookie の名前と cookie header の解析 | `extractSessionTokenFromCookieHeader(header)`、`getSessionToken(readCookie)`、`hasAuthCookie(readCookie)` |
| 試験で送る session cookie の header | `buildSessionCookieHeader(token)` |
| RPC の path (`/rpc`) | `AUTH_RPC_PATH` |
| login 画面の URL (`/auth/`) | `buildAuthLoginUrl({ authBaseUrl, service, returnTo, signUpUrl?, hash? })` |
| エラー画面の URL (`/auth/error`) と理由 | `buildAuthErrorUrl({ authBaseUrl, reason })`、`AUTH_ERROR_REASONS` |
| 事業所作成画面の URL | `buildCompanySignupUrl({ authBaseUrl, service, returnTo })` |
| メンバー画面の URL | `buildMembersUrl({ authBaseUrl, service, returnTo })` |
| アカウント管理画面の URL | `buildAccountUrl({ authBaseUrl })` |
| Magic Link の有効期限 (秒) | `MAGIC_LINK_EXPIRES_IN_SECONDS` |
| 新規登録の直後か (`user.createdAt` と Magic Link の有効期限の比較) | `isJustSignedUp(sessionData, now?)` |
| 事業所 id の形 | `COMPANY_ID_PATTERN` |
| role の値 | `Role` 型 (`"OWNER" \| "ADMIN" \| "MEMBER"`) |

`service` は、consumer が taimei-auth に登録した service 名である。URL を組む関数は、`authBaseUrl` の末尾の `/` の有無に左右されない。

## server 間の RPC

`createAuthClient` の戻り値から、session を持たない処理 (batch など) で呼ぶ。

- `companyService.checkMemberships({ companyId, userIds })`: 事業所の答え (`companyActivationStatus`) と、`userIds` のうち今所属している人 (`memberUserIds`) を返す。consumer の DB に残る、抜けた人や削除された事業所のデータを見つけるために使う。答えは `CompanyActivationStatus` の `ACTIVE` (使える)・`DELETED` (削除済み)・`NOT_FOUND` (auth ホストに記録が無い) である。
  - `memberUserIds` は `ACTIVE` の時だけ値を持つ。
  - 事業所のデータを消すのは `DELETED` の時だけにする。`NOT_FOUND` と `UNSPECIFIED` を消す根拠にしない理由は、`CompanyActivationStatus` の JSDoc に書いてある。
  - `companyActive` (`ACTIVE` の時だけ true) は deprecated で、削除済みと記録の無い事業所を区別しない。
  - RPC の失敗を「事業所が無い」と扱わない。
- `userService.findUserByEmail({ email })`: メールアドレスで user を引く。いなければ `user` は `undefined` である。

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
- `session` は cookie header を渡すと `SessionAnswer` を返す。cookie の無い要求も `cookie: undefined` で送れる。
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
