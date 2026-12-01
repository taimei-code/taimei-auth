# Changelog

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
