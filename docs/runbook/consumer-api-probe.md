# consumer の API への probe が落ちた時の手順

**auth ホスト** は consumer の API 契約を、名前付き entrypoint だけで受ける ([ADR-0035](../adr/0035-consumer-api-by-httpapi-and-named-entrypoint.md) の Decision 2)。公開の入口からその entrypoint に届かないことが、この設計のただ 1 つの守りである。`scripts/preview-smoke.sh` は **staging** と本番の deploy のたびに、公開の host の契約の 2 つの path に probe を送る。応答が公開の default export から返ったことを確かめる。

default export が返すはずの応答は、`scripts/preview-smoke.sh` の `expect_default_export` が method ごとに持つ。落ちた行にも、期待した応答が出る。それ以外の応答で smoke が落ちる。落ち方は 2 つある。

## 「the consumer API contract answered on the public host」で落ちた

応答が `application/json` だった。契約は probe の request に JSON で答え (`NotSignedIn`・`NotFound` など)、default export はこの 2 つの path で JSON を返さない。守りが破れている。

1. 今 100% で動いている version も同じく届くとみなす。default export が契約の path に応えないことは Worker の export の試験 (`testing/__tests__/worker-entries.test.ts`) が deploy の前に止めるので、原因は Cloudflare の振る舞いの変化と考える。deploy の gate (`.github/actions/gate-deploy`) が smoke の失敗で前の version に戻しても直らない
2. 今の version に、version を指名する header (`Cloudflare-Workers-Version-Overrides`) を付けずに同じ request を送って確かめる。`<base>` は、本番なら `https://auth.taimei-code.com`、**staging** なら `https://taimei-auth-staging.taimei-staging.workers.dev` である。**staging** では Access の service token の header (`CF-Access-Client-Id`・`CF-Access-Client-Secret`) も付ける

   ```bash
   curl -i <base>/consumer-api/session
   curl -i -X POST -H 'Content-Type: application/json' \
     --data '{"companyId":"cmp_AAAAAAAAAAAAAAAAAAAAAAAA","userIds":[]}' \
     <base>/consumer-api/check-memberships
   ```

3. 届くなら、名前付き entrypoint を閉じ、consumer app を **Service Key** で守る経路に戻す
   - 公開の `/rpc` と **Service Key** を消す前 (#698・#700 が閉じる前): consumer app を `/rpc` と **Service Key** の経路に戻す。その後で **auth ホスト** の 4 つの入口から `ConsumerEntrypoint` の export を外して deploy する。export を求める検査 (`scripts/check-consumer-entrypoint-export.sh` を呼ぶ 2 つの script と、`testing/__tests__/worker-entries.test.ts` の名前付き entrypoint の期待) も同じ変更で外す。残すと deploy の前に CI が止める
   - 消した後: 消した commit を revert し、**Service Key** を使う version を deploy し直す。鍵の配り方は [Service Key 緊急 rotation 手順](./service-key-rotation.md) に従う
   - その後、ADR-0035 の戻り先 (公開の default export に契約を置き、**Service Key** で守る案。Considered Options の最後の行) に移る時は、この probe を、鍵の無い request が拒まれることを確かめる probe に替える。今の probe は契約の JSON を受けて smoke を落とす
4. 届かないなら、落ちた deploy の version だけが届いている。その version を出さずに、差分のどこが契約を公開の route に載せたかを調べる

## 「not the default export's answer」で落ちた

応答が JSON でなく、期待した応答とも違う。probe は何も確かめていない。契約に届いていないとも言い切れない。契約の handler が落ちて JSON でない 5xx を返すこともあるので、まず `curl -i` で応答の本文と header を見る。

- 000 (`curl error`): runner から host に届かなかったか、30 秒で応えなかった。base の URL と、同じ smoke の `/health` の結果を見る
- 302 (`*.cloudflareaccess.com` へ) か 403: Access が止めた。**staging** の service token が切れたか、Access の policy が変わった。[staging の 6 節](./staging.md#6-access) を見る
- 5xx: Worker か Cloudflare の edge が落ちた。同じ smoke の `/health` の結果と合わせて調べる
- 期待と違う 2xx・4xx: 静的な file の配信の振る舞いが変わった。default export の応答であることを確かめてから、`expect_default_export` の期待する応答を直す
