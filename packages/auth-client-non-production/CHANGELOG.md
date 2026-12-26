# Changelog

## 9.0.0 — 2026-12-26

試験の環境を起動する方法を、command `taimei-auth-testing` の 1 つにする。

### Breaking changes

- compose の断片 `compose.yml` と、開発環境につなぐ上書き `compose.development.yml` を package から消した。試験用の image は、この版から出さない。公開済みの 8.x の断片と image は残る
- command は `127.0.0.1` だけで待ち受ける。断片と違い、compose の network の中の container からは届かない
- peerDependency の SDK を 9.0.0 に上げた

### Changes

- 試験 API が作る利用者は、最初からメール確認済みになる。試験 API の応答は変わらない

### 移行

- consumer の compose から、断片の `include:`、`taimei-auth` への `depends_on`、2 つ目の `-f` に渡していた上書きを消す
- 断片に渡していた変数を、`taimei-auth-testing` に環境変数で渡して起動する。`TAIMEI_AUTH_HOSTNAME` は使わない。`DATABASE_URL` を足す。書き方は README の「起動」にある
- 開発環境につなぐ時は、consumer の app を host の process として、`development-environment.env` の値で起動する。container の中の app からはつなげない。file の名前と中身は変わらない

## 8.1.0 — 2026-12-26

### Features

- 試験用の server を Docker を使わずに起動する command `taimei-auth-testing` を足した。使い方は README の「Docker を使わずに起動する」にある。断片と試験用の image は変わらない

## 8.0.0 — 2026-12-17

SDK (`@taimei-code/auth-client`) 8.0.0 が古い export を消したので、同じ major に上げる。試験の環境と開発環境は、service key の file 無しで起動する。

### Breaking changes

- `service-key.env` を package から消した。断片 (`compose.yml`) の `taimei-auth` は、service key の `env_file` を読まない
- peerDependency の SDK を 8.0.0 に上げた

### 移行

- consumer の app の compose から、`node_modules/@taimei-code/auth-client-non-production/service-key.env` を読む `env_file` を外す。残すと、file が無いので compose が起動しない
- SDK と同じ 8.0.0 に上げる。SDK の移行は SDK の `CHANGELOG.md` の 8.0.0 の「移行」にある

## 7.1.0 — 2026-12-15

SDK (`@taimei-code/auth-client`) 7.1.0 が consumer の API 契約を足したので、この版の試験の環境もその契約に応える。export と file は 7.0.0 と同じである。

### Features

- この版の試験の環境の image は、consumer の API 契約の path に、`TAIMEI_AUTH_URL` への HTTP で応える。service key は要らない。client の作り方は SDK の README の「consumer の API 契約」にある
- peerDependency の SDK を 7.1.0 に上げた

### Deprecated

- `service-key.env` と、断片 (`compose.yml`) の service key の `env_file` の行は、次の major (SDK と同じ major) で消す

### 移行

SDK と同じ 7.1.0 に上げる。consumer の Worker を契約に移す手順は、SDK の `CHANGELOG.md` の 7.1.0 の「移行」にある

## 7.0.0 — 2026-12-01

SDK (`@taimei-code/auth-client`) 7.0.0 が `/testing` と `testing/` を消したので、本番以外のものはこの package だけが配る。export と file は 6.7.0 と同じである。

### Features

- package を ESM と宣言した (`"type": "module"`)。Node は `dist/` を ESM として読み、形を推測しない
- peerDependency の SDK を 7.0.0 に上げた

### Breaking changes

なし。export の名前と値、package の root の file の名前は 6.7.0 と同じである。`dist/` はもとから ESM なので、import する consumer への影響は無い

### 移行

SDK と同じ 7.0.0 に上げる

## 6.7.0 — 2026-12-01

最初の版。SDK (`@taimei-code/auth-client`) 6.7.0 の `/testing` の export と `testing/` の file を、同じ版で配る。

### Features

- 試験 API の client と型 (`createTestingClient`)、開発者ホームの URL (`buildDevHomeUrl`、`DEV_HOME_PATH`)、試験 API の path (`TESTING_PATH`) を、package の root から export する
- 試験の環境の compose の断片 (`compose.yml`)、開発環境につなぐ上書き (`compose.development.yml`)、service key の file (`service-key.env`)、開発環境の固定の値の file (`development-environment.env`) を、package の root に置く。中身は同じ版の SDK の `testing/` の file と同じである

### 移行

SDK の `/testing` と `testing/` から移る手順は SDK の `CHANGELOG.md` の 6.7.0 の「移行」にある。
