# Changelog

## 9.0.0 — 2026-12-26

SDK の変更は無い。本番以外の package が major の版になるので、同じ版にそろえる。

### 移行

版を上げるだけでよい。本番以外の package の移行は、その package の `CHANGELOG.md` の 9.0.0 の「移行」にある

## 8.1.0 — 2026-12-26

SDK の変更は無い。本番以外の package と版をそろえるために上げる。

## 8.0.0 — 2026-12-17

SDK が配るものを、consumer の API 契約 (`./consumer-api`) と URL builder (root) だけにした。7.1.0 の Deprecated に並べたものを消した。7.1.0 の移行を終えた consumer は import を変えずに上げられる。

### Features

- package を ESM と宣言した (`"type": "module"`)。Node は `dist/` を ESM として読み、root (URL builder) も bundler を通さずに import できる

### Breaking changes

- Connect の client と、それを組み立てる道具を消した。`createAuthClient`、`createServiceKeyInterceptor`、`createAuthGuard`、`AUTH_RPC_PATH`
- cookie の helper を消した。`buildSessionCookieHeader`、`extractSessionTokenFromCookieHeader`、`getSessionToken`、`hasAuthCookie`、`CookieReader`
- root の手書きの型を消した。`SessionData`、`VerifyResult`、`ListMembersResult`、`Member`、`Role`
- proto から生成した `CompanyActivationStatus` と `Result` を消した
- `COMPANY_ID_PATTERN`、`isJustSignedUp`、`MAGIC_LINK_EXPIRES_IN_SECONDS` を消した
- subpath の `./server`、`./guard`、`./cookie` を消した。残る subpath は `.` (URL builder) と `./consumer-api` である
- peerDependencies の `@bufbuild/protobuf` と `@connectrpc/connect` を外した。残る peerDependency は `effect` だけで、`./consumer-api` を使う時だけ入れる
- 契約の `CompanyId` が確かめる正規表現に u flag を付けた。受け付ける値は変わらない

### 移行

- 7.1.0 の「移行」を終えてから上げる。終えていれば、import と呼び出しは変えなくてよい
- 消えた名前の置き換えは 7.1.0 の「Deprecated」にある
- `package.json` から `@bufbuild/protobuf`、`@connectrpc/connect`、Connect の transport (`@connectrpc/connect-web` など) を外す
- `@taimei-code/auth-client` と `@taimei-code/auth-client-non-production` を、同じ 8.0.0 に上げる

## 7.1.0 — 2026-12-15

consumer の API 契約 (`./consumer-api`) を足した。consumer は auth ホストの session と所属を、service key も Connect の transport も無しに、型のついた client で確かめられる。root と今ある subpath の export は変えていない。

### Features

- `@taimei-code/auth-client/consumer-api` を足した。`ConsumerApi` は Effect の `HttpApi` で、`session` と `checkMemberships` の 2 つの endpoint を宣言する。schema は `SessionAnswer`、`Member`、`MembershipAnswer`、`CompanyId`、`Role`、失敗は `NotSignedIn`、定数は `CONSUMER_API_PATH` と `MAX_CHECKED_USER_IDS` を export する。使い方は README の「consumer の API 契約」にある
- `effect` (`^4.1.5`) を、optional の peerDependency として足した。`./consumer-api` を使う時だけ入れる。使わない consumer は入れなくてよい
- auth ホストは、自分の Worker が export する `WorkerEntrypoint` の class `ConsumerEntrypoint` に service binding で届く呼び出しにだけ、この契約で応える。公開の route (`auth.taimei-code.com`) には置かない
- 試験の環境と開発環境は、同じ契約の path に、auth ホストの URL への HTTP で応える。呼び出し元は確かめない

### Deprecated

次の major で消す。この版では今までどおり動く。

- Connect の client と、それを組み立てる道具。`createAuthClient`、`createServiceKeyInterceptor`、`createAuthGuard`、`AUTH_RPC_PATH`。置き換えは契約の endpoint (`session`、`checkMemberships`) を `HttpApiClient` で呼ぶこと
- cookie の helper。`buildSessionCookieHeader`、`extractSessionTokenFromCookieHeader`、`getSessionToken`、`hasAuthCookie`、`CookieReader`。置き換えは request の cookie header をそのまま `session` の `cookie` に渡すこと
- 手書きの型。root の `SessionData`、`VerifyResult`、`ListMembersResult`、`Member`、`Role`。置き換えは契約の `SessionAnswer`、`Member`、`Role` の型
- proto から生成した `CompanyActivationStatus` と `Result`。置き換えは `checkMemberships` の `MembershipAnswer` (`Active`、`Deleted`、`NotFound`) と、`session` の失敗 `NotSignedIn`
- `COMPANY_ID_PATTERN`。置き換えは契約の `CompanyId` schema
- `isJustSignedUp` と `MAGIC_LINK_EXPIRES_IN_SECONDS`。置き換えは `session` の応答の `justSignedUp`。`MAGIC_LINK_EXPIRES_IN_SECONDS` は auth ホストだけが使う値になるので、置き換えは無い
- subpath の `./server`、`./guard`、`./cookie`
- peerDependencies の `@bufbuild/protobuf` と `@connectrpc/connect`。残る peerDependency は `effect` だけになる
- auth ホストの公開の `/rpc` (Connect) と **Service Key**。契約の呼び出しは service key を送らない

URL の builder (`buildAuthLoginUrl`、`buildAccountUrl`、`buildMembersUrl`、`buildCompanySignupUrl`、`buildAuthErrorUrl`、`AUTH_ERROR_REASONS`) は、これからも配る。

### Breaking changes

なし。`COMPANY_ID_PATTERN` は定義の場所を移しただけで、名前と型は同じである

### 移行

7.0.0 から、consumer の Worker を次の順で移す。

- `@taimei-code/auth-client` と `@taimei-code/auth-client-non-production` を、同じ 7.1.0 に上げ、`effect` (`^4.1.5`) を足す
- service binding に `entrypoint: "ConsumerEntrypoint"` を足す。wrangler の設定と、IaC の binding の定義の両方に書く
- client は README の「consumer の API 契約」のとおりに作る。例の `redirect: "manual"` も外さない
- `fetch` は `FetchHttpClient.Fetch` で差し込む。本番と staging に deploy する consumer の Worker は、binding の `fetch` を binding から切り離さずに `(input, init) => binding.fetch(input, init)` の形で渡す。試験の環境と開発環境では、URL への普通の `fetch` を渡す
- `baseUrl` は binding を使う時も要る。渡さないと URL を組めず、呼び出しが失敗する。binding では使われない値なので、auth ホストの origin を 1 つ持てばよい
- timeout は `transformClient` と `HttpClient.timeout` で付ける
- 古い呼び出しを、新しい endpoint に替える
  - guard の `getSession()` と `listMembers()`、client の `verifySession`・`getSession`・`listCurrentCompanyMembers` は、`session` 1 回にする。応答は `user`、`currentCompany`、`members`、`justSignedUp` を持つ
  - `findUserByEmail` に当たる endpoint は無い。次の major で消える
  - `checkMemberships` は `checkMemberships` に替える。応答は `Active`、`Deleted`、`NotFound` のどれかである
  - `COMPANY_ID_PATTERN` で作っていた brand は契約の `CompanyId` にする
- 失敗の扱いを替える。`Result` の理由 (`SESSION_EXPIRED`、`USER_DELETED` など) は、`session` では `NotSignedIn` の 1 つにまとまる。理由ごとに振る舞いを分けていたら、分けずに扱う。ほかの失敗の扱いは README の「consumer の API 契約」にある
- service key の interceptor は、移した呼び出しから外す
- consumer の Worker を staging で確かめてから本番に出し、次の major の前に移り終える

## 7.0.0 — 2026-12-01

本番以外のもの (`/testing` の export と `testing/` の file) を SDK から消した。SDK は consumer の本番のコードが使うものだけを配る。本番以外のものは同じ版の `@taimei-code/auth-client-non-production` が配る。

### Breaking changes

- `@taimei-code/auth-client/testing` (`createTestingClient`、`buildDevHomeUrl`、`DEV_HOME_PATH`、`TESTING_PATH`) を消した
- `testing/` の file (`compose.yml`、`compose.development.yml`、`service-key.env`、`development-environment.env`) を package に入れなくなった

### 移行

6.7.0 の「移行」がまだなら、先に済ませる。済んでいれば、この package と `@taimei-code/auth-client-non-production` を同じ 7.0.0 に上げる

## 6.7.0 — 2026-12-01

本番以外のもの (`/testing` の export と `testing/` の file) を、新しい package `@taimei-code/auth-client-non-production` でも同じ版で配る。SDK は consumer の本番のコードが使うものだけを配る形に向かい、次の major で `/testing` と `testing/` を消す。

### Features

- `@taimei-code/auth-client-non-production` 6.7.0 を、この版と同時に出す。SDK を同じ版に固定した peerDependency で宣言する
- README の「試験の環境」の章を、本番以外の package の README に移した。この README には、本番以外の package を指す節だけを残した

### Breaking changes

なし。`/testing` の export と `testing/` の file は、この版でも今までどおり配る

### 移行

devDependencies に `@taimei-code/auth-client-non-production` をこの package と同じ版で足し、import と file の path の `@taimei-code/auth-client/testing` を `@taimei-code/auth-client-non-production` に置き換える。版のそろえ方は、本番以外の package の README の「導入」にある

## 6.6.0 以前

tag `auth-client-v8.0.0` の `packages/auth-client/CHANGELOG.md` にある。
