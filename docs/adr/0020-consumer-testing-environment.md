# ADR-0020: consumer の試験の環境を、SDK に同梱した compose の断片と digest で固定した private の image で配る

## Status

Accepted (2026-10-19)。判断主体は maintainer。実装は taimei-code/taimei-auth#285 の sub-issue に分けて入れる。この ADR は ADR-0014 の前提のうち「consumer は taimei-auth の Dockerfile を build する」を置き換える (ADR-0014 の Status に書いた)。

(2026-12-01 追記) Decision 1 と Decision 8 のうち、断片と上書きの file を配る package (SDK) は [ADR-0032](./0032-sdk-split-production-and-non-production.md) が置き換えた。本番以外のものは `@taimei-code/auth-client-non-production` で配り、SDK の major で SDK から消す。これに伴い、Decision 2 と Consequences の「consumer が固定する版は SDK の 1 か所」は、SDK と本番以外の package を同じ版で固定する 2 か所になる。

(2026-12-26 追記 (#960)) Decision 1・2・8 と、Decision 6 の volume をやめた。試験の環境を起動する方法は、Decision 9 の command だけにする。理由と影響は Decision 10 に書いた。

関連: ADR-0014 (Docker の stage と既定 target)、GLOSSARY.md の **試験 API**。

## Context

consumer app の e2e と手元の確認 (以下、試験の環境) は、taimei-auth の内部を自分で持っていた。

- 起動: submodule に固定した taimei-auth を Dockerfile の dev target で build し、migrate の command と内部の環境変数名を consumer の compose に書く
- 試験の利用者と事業所: consumer が taimei-auth の表の写しを持ち、行を直接 insert する
- ログイン: Better Auth の endpoint を呼び、verification の保存形式から token を読む

このため taimei-auth の内部を変えると consumer の試験の環境が動かなくなった。版の固定も consumer の root の SDK、e2e の SDK、submodule の 3 か所に分かれていた。root の CLAUDE.md は consumer 向けの機能を SDK か公開の endpoint の interface として先に設計し、identity DB を分離する時に consumer 側の変更を版の更新だけにすることを求めている。

試験の環境では、資格情報なしにログインした利用者を作る経路が要る。この経路が本番に出ると、誰でも任意の利用者としてログインできる。

## Decision

1. **起動は SDK に同梱した compose の断片で配る**。断片は `@taimei-code/auth-client` の package に入り、consumer の compose が `include:` する。断片は試験用の image と Postgres を起動し、migrate のあとに試験用の entry `testing/server.ts` を動かす
2. **試験用の image は private の GHCR に置き、SDK と同じ版で出して digest で固定する**。publish の workflow が image を build して push し、その digest を断片に埋めてから npm に publish する。consumer は image を build せず、公開した digest を pull する。consumer が固定する版は root の SDK の 1 か所になる。(2026-10-26 追記) publish は main の CI が成功した後か main からの手動の起動でだけ始まり、build した image を断片の template と断片の変数だけで起動し、`/health`・試験 API の利用者のログイン・開発者ホーム・`APP_ENV=production` で止まることを `scripts/testing-image-smoke.sh` で確かめてから push と npm publish へ進む。PR の CI の docker job も同じ script を流す。workflow の形は `testing/__tests__/publish-workflow.test.ts` が固定する
3. **断片の変数名 (`TAIMEI_AUTH_*`) と service 名 `taimei-auth` は、consumer が依存する公開の契約とする**。内部の環境変数名 (`AUTH_SERVICE_URL` など) と `DATABASE_URL` は断片の中で対応させ、consumer には書かせない
   - (2026-11-28 追記 (#615)) 例外として、開発環境の固定の値の file (`testing/development-environment.env`) の変数名は、内部の環境変数名のまま consumer が読む (Decision 8 の #615 の追記)
   - (2026-11-27 追記 (#616)) service key は断片の変数に含めない。断片は package の中で断片と同じ dir にある `testing/service-key.env` を `env_file` で読み、auth ホストに `AUTH_SERVICE_KEY` として渡す。開発環境の compose も同じ file を読む (#613)。この file の package の中の場所と、その中の変数名 `AUTH_SERVICE_KEY` も公開の契約に加わる。consumer の app が同じ file を読めば、版上げで値が変わっても auth ホストと食い違わない。変数があればその値、無ければ file の値を使う形は、key の渡し方が 2 通りになり、どちらで動いているかを取り違えるので採らない
   - (2026-11-30 追記 (#662)) 断片の変数のうち `TAIMEI_AUTH_SECRET` (auth ホストの session cookie の署名の鍵) は任意にし、渡さなければ断片の既定値 (`bun test` と e2e の既定の secret `TEST_AUTH_SECRET` と同じ値) を使い、渡せばその値を使う。taimei-auth の内部の値を consumer に書かせないためである。service key で採らなかった「変数があればその値、無ければ既定」の形を secret で採るのは、secret を読むのが auth ホストだけで、consumer の app と同じ値を持つ必要が無く、渡し方が 2 通りでも食い違う相手がいないためである
   - (2026-12-17 追記 (#699)) service key の file (本番以外の package の root の `service-key.env`) と、その中の変数名 `AUTH_SERVICE_KEY` を公開の契約から外し、file を消した。auth ホストは service key を読まない ([ADR-0035](./0035-consumer-api-by-httpapi-and-named-entrypoint.md) の Decision 3)
4. **試験の利用者は試験 API と SDK の client で作る**。consumer は `@taimei-code/auth-client/testing` の `createTestingClient(authBaseUrl).createSignedInUser(...)` を呼び、返る `loginUrl` を browser で開いてログインする。`loginUrl` は本物の Magic Link で、試験用の entry だけが Magic Link の URL を記録する `EmailSender` を使う。利用者は `AuthApi.createUser` で作り、事業所と所属は既存の use-case で作る (2026-10-20 改訂: OWNER の所属は事業所の作成で、ADMIN と MEMBER の所属は招待と受諾で作る。2026-11-30 改訂: 既存の事業所の所属は role によらず、その事業所で最も早く所属した OWNER の招待と受諾で作る。所属を足すだけなので「OWNER は常に 1 人以上」を保ち、別の OWNER を足さない。記録する `EmailSender` は招待のメールも記録し、試験 API は記録のうち戻り先が `returnTo` の送信の URL を `loginUrl` として返す)。試験の利用者の現在の事業所も、同じ client の `setCurrentCompany(...)` で既存の切り替えの use-case を通して切り替える
5. **試験 API を本番に出さない守りを 3 段にする**。どの段も単独で、試験 API が本番に出ることを止める
   - 型の境界: 試験のコードを `src/` の外の `testing/` に置く。root の `tsconfig.json` は composite で `testing/` を含まないので、`src/` から `testing/` を import すると typecheck が TS6307 で落ちる。`testing/` は `testing/tsconfig.json` で typecheck する (`tsconfig.check.json` が参照する)
     - (2026-10-24 追記 (#330)) この段は [ADR-0021](./0021-production-code-knows-no-environment.md) の除外した tree からの build に置き換えた。`// @ts-ignore` で消えるので、人の過失への対策に数えない。root の `tsconfig.json` は、`src/` の試験が使う `testing/sent-links.ts`・`testing/local-delivery-log.ts` を含む
   - 本番の bundle の検査: `deploy.yml` は upload の前に本番の bundle を `scripts/check-production-bundle.sh` で検査し、試験 API の path があれば deploy を止める
   - 起動の判定: `testing/server.ts` は boot の前に `APP_ENV` が `development` か `test` かを確かめ、違えば exit 1 する。(2026-10-26 改訂) 2 つの entry の判定は `testing/serve-only-outside-production.ts` の `isOutsideProduction` の 1 本で、lint の `taimei/app-env-only-in-outside-production-check` が `APP_ENV` の直接の比較を止める
     - (2026-10-24 追記 (#330)) Bun の server は `testing/bun-server.ts` に移した。`testing/server.ts` は `--preload=./testing/redirect-hosts-plugin.ts` を付けて起動し、付けていなければ exit 1 する。service key と proxy の段数も必須で、断片は `TAIMEI_AUTH_SERVICE_KEY` を求める ([ADR-0021](./0021-production-code-knows-no-environment.md))
     - (2026-11-27 追記 (#616)) 断片は `TAIMEI_AUTH_SERVICE_KEY` を求めず、service key を Decision 3 の file から読む。service key が必須であることは変わらない
     - (2026-12-17 追記 (#698)) 試験用の entry は service key を求めない。proxy の段数は必須のまま
   - (2026-10-22 追記) 開発環境と taimei-auth 自身の e2e が使う本番以外の entry `testing/worker.ts` は workerd で動いて exit できないので、`APP_ENV` が `development` か `test` でない時は app に届く前にすべての request を 500 で拒む (taimei-code/taimei-auth#318)。(2026-11-23 追記) 開発環境は、同じ判定を通る別の entry `testing/dev-worker.ts` で動く ([ADR-0030](./0030-feature-flags-by-flagship.md) の Decision 6、#565)。(2026-11-26 追記) その entry は Flagship の代わりの実装を渡さず、フィーチャーフラグを wrangler の手元の置き場 (`wrangler dev` が手元に持つ flag の保存先) で評価する (同じ Decision 6、#594)
   - (2026-10-23 追記) **開発者ホーム** は本番以外の entry (`testing/worker.ts`、開発環境の `testing/dev-worker.ts`、試験の環境の `testing/server.ts`) だけが載せ、`TESTING_PATH` の下でなく `/dev-home` に置く。本番の bundle の検査は試験 API の path に加えて `/dev-home` も探し、同じ 3 段で守る。`/dev` にしないのは、本番の bundle に関係のない `/dev` があり検査が最初から落ちるため (taimei-code/taimei-auth#322)
   - (2026-10-21 追記) アカウント選択画面とその API も `testing/` に置き、form の送り先を `TESTING_PATH` から組むので、同じ 3 段で守る (2026-10-25 に画面ごと削除 (#354)。Decision 7)
6. **試験の環境の auth の DB と session は volume に残す (2026-10-21 追加)**。断片の Postgres は名前付き volume に data を置き、試験用の entry は **TTL store** を同じ DB の表に置く (本番は変えない)。`down` → `up` の後も利用者・事業所・所属・session が残り、`down -v` で一緒に消える。版を上げて image が変わっても、起動の migrate は未適用の分だけを当てる
7. **開発用アカウントと開発者ホーム (2026-10-21 追加)**。試験用の entry は listen の前に、固定の id の **開発用アカウント** のうち無い行だけを足す。利用者を選ぶ画面は **開発者ホーム** だけで、選んだ利用者は Decision 4 と同じく本物の Magic Link でログインさせる。**共通ログイン画面** と **共通サインアップ画面** は本番と同じ画面を出す
   - (2026-10-25 改訂 (#354)) 2026-10-21 から、共通ログイン画面の URL (`GET /auth/`) にアカウント選択画面を返していた。開発者ホームで利用者の選択・切り替え・ログアウトができるようになったので、consumer の開発者が試験の環境で本番と同じログイン画面を見られるよう、差し替えをやめた。本番の共通ログイン画面は開発者ホームへの link を持てない (Decision 5 の bundle の検査が `/dev-home` を探す) ので、consumer は試験の環境で開発者ホームの URL を自分で開く
   - (2026-10-24 追記) **開発者ホーム** の候補は、開発用アカウントと、その browser でログインしたことがある利用者だけにする。本番以外の環境を複数の人が共有しても、資格情報なしに他人の利用者を見たりその利用者でログインしたりできないようにするためである。browser は開発者ホームを開いた時に置く鍵の cookie で見分ける。ログイン中に開発者ホームを開くと、その利用者を鍵に結びつけて表 `testing_browser_account` に残し、選ぶ POST はその鍵に結びついた利用者と開発用アカウントだけを受ける。表は本番以外の entry が起動の時に作り、本番の migration には入れない。browser を見分けずに一覧を隠すだけの案は、POST で任意の id を送ればログインできるので採らない。持ち主を「その browser で作った利用者」に限る案は、試験 API が server から作った利用者を候補に出せず、新規登録の処理 (`src/`) に試験の記録を入れることになるので採らない

8. **consumer の auth ホストを、SDK の上書きの file で開発環境への中継に差し替えられる (2026-11-27 追加 (#617))**。SDK は `testing/compose.development.yml` を配る。consumer が自分の compose の後ろに 2 つ目の `-f` で足すと、断片の `taimei-auth` は、試験用の image の中継 (`testing/dev-environment-relay.ts`、#614) を起動し、同じ machine の開発環境へ通信を渡す。service の名前、network の上の別名、`environment`、health check は変えないので、consumer の compose が `taimei-auth` の healthy を待つ形は、そのまま開発環境が答えるまでの待ちになる。試験用の image の DB は profile で起動させず、`ports` と `depends_on` は `!reset` で消す (Docker Compose 2.24 以降が要る)。この file の package の中の場所と名前は、Decision 3 の公開の契約に加わる
   - 宛先は開発環境の compose が名前を付けた network `taimei-network` の中の service `auth-service` とする (host の port にしない理由は「採らなかった案」)。宛先を network の上の別名 (`auth.taimei-code.localhost`) にしないのは、consumer が `TAIMEI_AUTH_HOSTNAME` に同じ名前を選ぶと、中継の container 自身がその別名を持ち、名前が自分に向きうるためである
   - 上書きの file は変数を持たない。consumer は断片の変数を `include:` に閉じた env の file で渡すので、2 つ目の `-f` の file からは見えない
   - 上書きを足した consumer の環境は **試験の環境** ではない (GLOSSARY.md の **試験の環境**)
   - (2026-11-28 追記 (#615)) 開発環境は consumer が渡した値を使わず、自分の固定の値で動く。そのうち auth ホストの URL、cookie の domain、開発環境が信頼する consumer の origin の 3 つは、service key と同じく、SDK の `testing/development-environment.env` に置く。開発環境の compose はこの file を `.env` より後ろの `env_file` で読み、consumer の app は開発環境につなぐ時に同じ file を `env_file` で読む。信頼する origin の一覧 (`AUTH_TRUSTED_ORIGINS`) は consumer の origin と auth ホストの URL を直に並べ、同じ file の 2 つの値と等しいことを test が固定する。consumer の TypeScript も同じ file を標準の関数で読む (読み方は本番以外の package の README の「開発環境につなぐ」にある (2026-12-01 に SDK の README から移した))。この file の package の中の場所と変数名は、Decision 3 の公開の契約に加わる。変数名は auth が決め、consumer の app はその名前で読む。値の意味を知っているのは auth だけだからである。値を変えると、consumer のログインが通らないか cookie が届かなくなるので、SDK の版の扱いを決めてから変える。consumer の origin は consumer の host を含むが、開発環境の compose がもともと 1 つに決めて consumer が合わせる値なので、SDK に置いても SDK が consumer を知ることには当たらない ([ADR-0028](./0028-sdk-public-interface.md) の 5 層目の例外)
9. **試験用の server を、package の command でも起動できる (2026-12-26 追加 (#932))**。`@taimei-code/auth-client-non-production` に、server・migration・画面をまとめた file と command `taimei-auth-testing` を入れる。consumer の CI は image (圧縮で 638 MB) の取得だけで 29 秒かかっていたが、まとめた file は圧縮で 1.2 MB で、package と一緒に届く。断片と image は残す
   - 変数名は Decision 3 の契約と同じにする。command の名前と `DATABASE_URL` も公開の契約に加わる。command が作る環境変数と README の表を `src/__tests__/testing-environment.test.ts` が固定する
   - Decision 5 の守りは migration を流す前に確かめる。host の環境変数は作った値のほかを消してから server を動かす。container と違い、consumer の `.env` や CI の変数が混ざるためである
   - DB は taimei-auth だけが使うものを求め、ほかの表か migration の記録がある DB を拒む。consumer の app も drizzle を使うと migration の記録を共有し、どちらかの migration が黙って飛ばされるためである
   - 待ち受けは `127.0.0.1` だけにする。資格情報なしに session を作れる server を、LAN に開かないためである
   - server は command と同じ process で動かす。子の process にすると、command を SIGKILL で止めた時に server が残る
10. **断片、試験用の image、開発環境への中継をやめる (2026-12-26 追加 (#960))**。唯一の consumer の taimei が、どれも使わなくなった (YasuakiOmokawa/taimei#841)。方法を 1 つにすると、consumer は 2 つの違いを覚えなくてよく、CI は image を build しなくてよい。repo の中身を写した image を配らないので、除外の書き漏れで手元の秘密が出ることも無い
   - Decision 3 の公開の契約は、command が読む変数、package の `development-environment.env` の場所と変数名、command の名前になる。service 名 `taimei-auth`、compose の `default` network、`node_modules` からの `include:` は契約から外れる
   - 開発環境につなぐ時は、consumer の app を開発環境の固定の値で起動する。開発環境は host の port で待ち受けるので、間に置く物は無い
   - session と利用者は、consumer が用意した DB に残る。消す時は、その DB を作り直す
   - 公開済みの 8.x の断片と image は消さない。8.x に留まる consumer はそのまま使える
   - 失うもの: consumer の app を compose の container で動かしたまま、試験の環境や開発環境につなぐことはできない。試験の環境は `127.0.0.1` だけで待ち受け、開発環境につなぐ network は上書きの file と一緒にやめたためである

## 採らなかった案

- **submodule に置いた断片を `include:` する**: 起動の手順は consumer から消えるが、版の固定が SDK と submodule に分かれたまま残り、taimei-auth の更新に consumer の手順が 2 つ要る
- **本番のコードからの import を lint (oxlint の `no-restricted-imports`、採用時は biome の `noRestrictedImports`) で禁じる**: 呼び出し箇所に `oxlint-disable-next-line` を 1 行書けば越えられ、その directive は repo で許されている。型の境界は `tsconfig.json` そのものを書き換えないと越えられない
- **現在の事業所の切り替えに、本番の `/api/account/current-company` を consumer の試験から呼ぶ**: SPA のための endpoint が consumer の依存する公開の契約になり、SPA の都合で変えられなくなる。切り替えを試験 API に置けば、本番の公開面は増えない
- **試験用の鍵や opt-in の環境変数で、本番の app の中の試験 API を開く**: 鍵は `APP_ENV=production` でも鍵があれば開く。環境変数は設定を誤ると開き、試験のコードが本番の bundle に入る。entry を分ければ、本番の artifact に試験のコードが入らない

- **アカウント選択画面を SPA に置き、build の時の `APP_ENV` で本番の bundle から消す** (2026-10-21): 「env の判定で隠す」形になり、本番の SPA の bundle を検査する仕組みが別に要る。`testing/` に置けば Decision 5 の 3 段で守れる
- **選んだ利用者の session を `AuthApi.issueSession` で張る** (2026-10-21): 資格情報を確かめずに session を出す呼び手は第二要素の検証の後に固定しており、MFA を有効にした利用者の第二要素を飛ばす経路になる
- **session を名前付き volume の file に置く** (2026-10-21): volume が 2 つになり、`down -v` で利用者と session が一緒に消えることを 2 か所で保つことになる
- **session を better-auth の session の表にも書く (`storeSessionInDatabase`)** (2026-10-21): 試験の環境だけ session の置き場が本番と変わり、TTL store を前提にした session の削除と食い違う
- **開発用アカウントを既存の use-case で作る** (2026-10-21): use-case は id を自分で作り、ADMIN と MEMBER の所属は招待と受諾を経るので、固定の id で冪等に書けない
- **中継の宛先を host の port (`host.docker.internal:3100`) にする** (2026-11-27): 開発環境を落としていても、同じ port で動く別の auth (ほかの project の試験用の image など) に黙ってつながり、つながった先が開発環境かどうかを consumer が見分けられない
- **中継に既製の image (socat など) を使う** (2026-11-27): consumer が pull して信頼する配布物が、SDK と試験用の image の 2 つから増える
- **`taimei-auth` を消して中継を置かない** (2026-11-27): consumer の compose の `depends_on` が無い service を指し、compose が不正になる
- **開発環境の固定の値を、SDK の定数と開発環境の compose の両方に書き、test で一致を確かめる** (2026-11-28): 同じ値を taimei-auth の中で 2 か所に手で書くことになる。consumer の app も値を自分の compose に書き写して定数と比べることになり、写しが consumer の数だけ増える
- **信頼する origin の一覧を、同じ file の変数の参照 (`${AUTH_CONSUMER_ORIGIN},${AUTH_SERVICE_URL}`) で組み立てる** (2026-11-28): Compose は `env_file` の中の参照を、file の前の行より先に shell の環境変数とプロジェクトの `.env` から埋める。開発者の `.env` に `AUTH_SERVICE_URL` があると、一覧だけがその値で組み立てられる
- **SDK が同じ値を、file から生成したコードの定数としても公開する** (2026-11-28): 値の写しと、生成の script と、生成し忘れの検査が増え、SDK の公開物に開発環境の値が入る。consumer の TypeScript は標準の関数で同じ file を読める

## Consequences

断片、image、中継、上書きの file に触れている項目は、2026-12-26 に無効になった (#960。Decision 10)。

- taimei-auth の更新に consumer が追従する手順は、SDK の版上げ 1 つになる (Dependabot の PR 1 本)
- 断片の変数名、service 名、compose の project の `default` network、`node_modules` からの `include:` が公開の契約になる。変えると consumer の compose が動かなくなるので、SDK の版の扱いを決めてから変える
- consumer の CI は断片を `include:` する前に root の SDK を install し、private の image を pull するために `docker login ghcr.io` を行う
- ADR-0014 の位置契約 (既定 target は dev) は残る (理由は ADR-0014 の Status。(2026-12-26 追記 (#961)) stage を分けるのをやめたので無くなった)。変わるのは、consumer が Dockerfile を build するという前提だけである
- QA-MR-09 は consumer の compose からの build ではなく試験用の image の起動と試験 API のログインを確かめる手順になる
- 本番の `AuthApi` に、試験からしか呼ばない `createUser` が残る。本番の worker の bundle には method として入るので、型の境界では守れない。呼び手が試験の利用者を作る use-case だけであることを lint の `taimei/create-user-only-in-test-user-use-case` が止める。作る利用者はメール確認済みになる (2026-12-26 変更 (#956))。email の持ち主を確かめていないので、本番の登録には使えない
- 試験の利用者も、consumer が受け取る現在の事業所の契約 (consumer の API の `session`) を満たす。`testing/` の中で現在の事業所を書き換える呼び手を lint の `taimei/current-company-write-only-in-testing-use-cases` が止める
- 資格情報なしの session 発行 (`AuthApi.issueSession`) の呼び手の固定 (lint の `taimei/issue-session-only-in-establish-sign-in`) は変えない。試験 API は本物の Magic Link でログインさせる
- `bun test` の preload は `testing/__tests__/preload.ts` になり、taimei-auth 自身の試験の runtime も Magic Link の URL を記録する
- (2026-10-21) 試験の環境の Postgres の major を上げると、残った volume を読めずに起動しない。断片の Postgres の image を上げる時は、consumer に `down -v` を求める版の扱いを決めてから上げる
- (2026-10-21) ADR-0019 の「Bun の TTL store は in-memory」の例外が試験用の entry に 1 つできる。`testing-server.test.ts` が本物の entry を local の DB に向けて起動するので、開発者の local の DB にも試験用の TTL store の表と開発用アカウントの行ができる
- (2026-10-21) 開発用アカウントを退会させ、同じ email で別の利用者を作った後に起動すると、開発用アカウントの所属を足せずに起動が止まる。`down -v` で戻す
- (2026-11-27) 開発環境の compose の network の名前 `taimei-network`、service の名前 `auth-service`、その container の中の port 3100 は、SDK の上書きの file を通じて consumer が依存する契約になる。変える時は SDK の版の扱いを決めてから変える。上書きの file と開発環境の compose の一致は `src/__tests__/testing-fragment.test.ts` が固定する
- (2026-11-28) SDK の `testing/development-environment.env` の場所と変数名も、consumer が依存する契約になる (Decision 8 の #615 の追記)
