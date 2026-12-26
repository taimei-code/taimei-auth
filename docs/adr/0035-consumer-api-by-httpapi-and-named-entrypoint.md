# ADR-0035: consumer の API を Effect の HttpApi の契約で宣言し、名前付き entrypoint だけで受ける

## Status

Accepted (2026-12-10)。判断主体は maintainer。設計の全体は taimei-code/taimei-auth#682、実装は #682 のサブ issue で行う。この ADR は、consumer 向けの RPC を Connect で提供し、契約を `.proto` に置くという以前の決定を置き換える。[ADR-0028](./0028-sdk-public-interface.md) の Decision 1 を改める (ADR-0028 の Decision 1 に書いた)。

移行は expand–contract で進める ([ADR-0032](./0032-sdk-split-production-and-non-production.md) と同じ進め方)。expand では consumer の API 契約と名前付き entrypoint を足し、Connect と **Service Key** を残す。consumer app が移った後の contract (taimei-code/taimei-auth#698・#700) で、公開の `/rpc`、Connect、**Service Key** を消す。

(2026-12-17 追記) contract は #698・#700 で終えた。本番以外の package の service key の file は #699 で消した。

関連: SDK を `effect` の対象外とした以前の決定 ([ADR-0017](./0017-effect-v4-full-adoption.md)) は、この ADR の Decision 5 が改める (ADR-0017 に書いた)。ADR-0017 の「`effect` は exact pin する」は、**auth ホスト** の root の依存について保つ。

## Context

以前の決定は「consumer は TypeScript とは限らない」を前提に、言語に依存しない Connect と `.proto` を選んだ。この前提が変わった。consumer app は **auth ホスト** と同じく、Effect と TypeScript で書いた Cloudflare Worker である。言語に依存しない仕組みは要らない。

以前の仕組みには、次の費用があった。

- 契約の書き方が 2 つある。consumer app 向けの RPC は `.proto`、**SPA の API 契約** は Effect の `HttpApi` である。`.proto` から生成したコードの写しが **auth ホスト** と SDK に 1 つずつあり、domain の値と proto の値を写し替えるコードも要る
- consumer app は transport、**Service Key** の interceptor、enum の写し直し、cookie からの token の取り出しを自分で書いている
- 認証できない時は `ok: false` と enum の reason で返り、通信の失敗は Promise の reject で届く。失敗が 2 つの道で届く
- RPC が公開の route (`/rpc`) にあり、インターネットから届く。そのため **Service Key** とその入れ替えの手順が要る。consumer app は本番では service binding で呼んでいるので、公開の route を使う理由は無い

## Decision

この ADR では、consumer app が **auth ホスト** に問い合わせる API の、endpoint、受け取る値、成功の応答、失敗をまとめた宣言を「consumer の API 契約」と呼ぶ。

1. consumer の API 契約は Effect の `HttpApi` で 1 か所に宣言し、SDK が配る。**auth ホスト** は同じ宣言を `HttpApiBuilder` で実装し、consumer app は同じ宣言から `HttpApiClient` で client を作る。**SPA の API 契約** と同じ仕組みである
2. 本番と **staging** の **auth ホスト** は consumer の API を、Worker が export する名前付き entrypoint (`WorkerEntrypoint` を継いだ class) だけで受ける。公開の default export (公開の route) には置かない。例外は Decision 4 の 2 つの入口である。本番と **staging** の consumer app は、その entrypoint に service binding を張って呼ぶ (**auth ホスト** は #690、consumer app は YasuakiOmokawa/taimei#736)
3. **Service Key** を contract で無くす。本番にも **本番以外** にも呼び出し元を確かめるコードを置かない。本番では、entrypoint に届くこと自体が、同じ Cloudflare account の Worker が binding を張って呼んだことを示す
4. consumer app が URL で呼ぶ 2 つの入口 (**試験の環境** と **開発環境**) は、同じ handler を HTTP に載せる。**staging** と taimei-auth 自身の e2e の入口には載せない。**staging** に載せると、deploy の後の probe が契約の応答を受け取り、届かないことを確かめられなくなる。taimei-auth 自身の e2e は consumer の API を呼ばない。本番と **本番以外** の違いは「どこから届くか」だけで、handler の code は同じである
5. SDK は `effect` に依存する。`effect` を `peerDependencies` に入れ、版は範囲 (`^4.1.5`) で書いて固定しない。`HttpApi`・`HttpApiBuilder`・`HttpApiClient` は Effect 4.1.5 で `@stability unstable` である。これと、**auth ホスト** と consumer app で `effect` の版がずれることを受け入れる
6. consumer の API 契約の破壊的変更は、契約から出して commit した OpenAPI の写しを、base の ref の写しと比べて見つける ([ADR-0028](./0028-sdk-public-interface.md) の Decision 3)。破壊的変更があって SDK の major が上がっていなければ CI を落とす

## Considered Options

| 案 | 選ばなかった理由 |
|---|---|
| Connect と `.proto` を続ける | 言語に依存しないことの利点を使う consumer がいない。契約の書き方が **SPA の API 契約** と 2 つに分かれ、生成したコードの写しと写し替えのコードが残る。RPC が公開の route にある限り **Service Key** が要る |
| Workers のネイティブ RPC (entrypoint の method を直接呼ぶ) | consumer app の e2e は、Bun で動く **試験の環境** を URL で呼ぶ。Bun の container は Workers のネイティブ RPC を受けられないので、本番と **本番以外** で呼び方が分かれ、handler も 2 つになる。**試験の環境** を workerd に移したら、この案は候補に戻る |
| `ctx.props` で呼び出し元を知る | 呼び出し元を確かめるコードが残る。今の alchemy は deploy の時に service binding の `props` を落とすので、この案は deploy できない。信頼の境界は account のままで、守りは強くならない |
| 公開の route に契約を置き、鍵で守る (**Service Key** を残す) | 鍵の配布と入れ替えの手順が残る。インターネットから `checkMemberships` のような問い合わせが届き、鍵だけが守りになる。下の probe が落ちた時の戻り先として残す |

## Consequences

- 信頼の境界は Cloudflare の account になる。同じ account の Worker はどれでも名前付き entrypoint に binding を張れる。account に Worker を置ける人は、consumer の API を呼べる
- 「名前付き entrypoint に、Cloudflare の公開の入口から届かない」ことは、2026-12-09 に本番の account で観測した。使い捨ての Worker を `wrangler deploy` で置き、workers.dev と本番の zone の custom domain に 9 通りの probe を送った。どれも default export に届くか Cloudflare の edge で止まり、名前付き entrypoint には届かなかった。binding 経由では届いた。ただし Cloudflare の docs には明記が無い。alchemy での deploy と **staging** への probe は、まだ観測していない
- 守りがこの 1 点なので、**staging** と本番の deploy のたびに、公開の host から consumer の API 契約の path へ probe を送り、応答が default export から返ったことを確かめる (#691)。**staging** の probe は Cloudflare Access の service token で通す。Access や Cloudflare の edge が止めた応答では、何も確かめたことにならないためである。deploy と deploy の間に Cloudflare の振る舞いが変わると、次の deploy まで気付かない。この間隔は受け入れる。probe が落ちたら、**Service Key** を残す案 (Considered Options の最後の行) に戻る。契約と client はそのまま使える。contract の後に落ちたら、contract の commit を revert して **Service Key** の版を出し直す
- 本番と **staging** の入口の公開の default export が consumer の API 契約の path に応えないことは、Worker の export の試験で止める。契約の path は名前付き entrypoint が使うので本番の bundle にも入り、本番の bundle の検査では守れない
- `effect` を上げて wire の形が変わった時は、型と試験では見つからないことがある。consumer app の **staging** での確認で見つける
- deploy の順番は **auth ホスト** を先、consumer app を後にする。Decision 6 の検査が「古い client と新しい handler」の向きだけを見るのは、この順番を前提にしている
- consumer app からの session の確認は、session の発行の後に user の email が変わっていたら、session を終えて拒否を返す (session を消せなかった場合も拒否する。2026-12-26 改訂 (#878))。それまでは、名前、画像、email を確かめたかどうか、パスワードの変更でも終えていた。確認の答えは DB の user の行から作るので、session の写しの名前と画像が古くても consumer app に渡らない。保存が重なって写しが入れ替わっただけで、ログアウトさせてしまっていた。パスワードでのログインは使っておらず、email を確かめていない account の昇格では better-auth が session を消す
- TypeScript 以外の consumer が現れたら、この判断を見直す。consumer の API 契約から出す OpenAPI (#694) は、契約の差分を PR で読むことと互換の検査に使い、ほかの言語の client の生成には使わない
