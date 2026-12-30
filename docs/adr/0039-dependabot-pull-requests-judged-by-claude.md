# ADR-0039: Dependabot の PR を、自動で merge できる範囲かを決める script と Claude で毎日判定する

## Status

Accepted (2026-12-29)。判断主体は maintainer。設計は taimei-code/taimei-auth#1050。判定、通知、自動の merge が動いている。始める条件は `APPROVE` 10 件としていたが、maintainer の判断で待たずに動かした。最初の自動の merge は #1075 で、main の CI と本番の deploy まで進んだ。

関連: [ADR-0009](./0009-supply-chain-hardening.md) (依存の更新を Dependabot に任せる)、[ADR-0040](./0040-dependabot-pull-requests-repaired-by-claude.md) (CI が落ちた PR の修復)。

## Context

Dependabot の PR は 53 件のうち 1 件も merge されていなかった (2026-12-29)。1 件ずつ release note と使い方を調べる手間が、人に残っていたためである。main への merge は人の承認を挟まずに本番の deploy まで進む。間違えて merge した時の影響は大きい。

この repo は公開なので、PR の comment と Actions の log は誰でも読める。release note と package の中身は、外の人が書く。

## Decision

1. **`.github/workflows/dependabot-review.yml` が毎日 1 回、Dependabot の PR を判定する**。1 回に Claude へ渡すのは 5 件までで、残りは次の日に回す
2. **自動で merge してよい範囲は、Claude でなく script が決める**。`scripts/dependabot-gate.ts` が、作成者、変わる file、必須 check、許可リスト、上げ幅、許可リストの外の依存への影響を調べる。範囲の外の PR も、必須 check が通っていれば Claude が判定する
3. **Claude には file を読む道具だけを渡す**。資料は `scripts/dependabot-material.ts` が先に集める。中身は PR の説明、PR の差分、registry の旧い版と新しい版の差分、GitHub Actions の commit の間の差分である。shell も web の道具も渡さず、作業 dir の外は読めない
4. **判定する job と、PR に書く job を分ける**。判定する job の権限は読み取りだけで、OAuth token を持つのもこの job だけである。書く job は Claude を動かさない
5. **読めない答えは人へ回す**。`APPROVE`、`NEEDS_HUMAN`、`REQUEST_CHANGES` のどれかと理由がそろわない時、error、時間切れ、token の期限切れ、利用枠の上限が当たる
6. **同じ commit には、判定も CI の失敗も 1 度ずつしか知らせない**。CI が落ちた後で通れば、その commit を判定する。知らせた印は comment に置き、`github-actions[bot]` が書いた物だけを数える
7. **判定の成績は label で数える**。`APPROVE` とした PR には `dependabot-approve` を付ける。`APPROVE` が誤りだと思った人は `dependabot-approve-wrong` を付ける。どの label も、自動では外さない
8. **merge する job は、GitHub App の token で merge する**。`GITHUB_TOKEN` で merge すると、main の CI が起動せず、deploy も走らない。App の token は、merge してよいと決まった後に作り、判定する job には渡さない
9. **merge する直前に、2 の範囲をもう一度調べる**。判定した commit を指定して merge する。commit が変わった PR、判定に渡せなかった file がある PR、`node_modules/.bin` の command が増える PR は merge しない。`dependabot-needs-human`、`dependabot-request-changes`、`dependabot-approve-wrong` のどれかが付いた PR も、人が label を外すまで merge しない
10. **1 回に merge するのは 1 件まで**。範囲の中の PR は 1 回に 1 件だけ判定し、残りは次の日に回す

### 自動の merge を動かす手順と、止め方

1. GitHub App を作り、この repo だけに入れる。権限は `contents: write` と `pull-requests: write` だけにする
2. App の Client ID を repo の変数 `DEPENDABOT_MERGE_APP_CLIENT_ID` に、秘密鍵を Actions secret `DEPENDABOT_MERGE_APP_PRIVATE_KEY` に入れる
3. repo の変数 `DEPENDABOT_AUTO_MERGE` を `on` にする。止める時は、この変数を消すか、ほかの値にする

## Considered Options

| 案 | 選ばなかった理由 |
|---|---|
| Claude に web を読ませる | release note に書かれた指示で、token を外へ送る道ができる |
| Claude に `gh` を使わせる | 読むだけの command に絞っても、許す command の書き方の漏れを確かめ続けることになる |
| 1 つの会話で全部の PR を判定する | 1 件の release note に書かれた指示が、ほかの PR の判定まで変えてしまう |
| Claude Approvals | Team か Enterprise の契約が要る。CI の結果を読めない |
| 開発者の PC で常駐させる | PC を閉じている間は止まる |

## Consequences

- OAuth token は 1 年で切れる。切れると、どの PR も「判定なし」で人へ回り、run は失敗になる。`claude setup-token` で作り直し、Actions secret `CLAUDE_CODE_OAUTH_TOKEN` を入れ替える
- 判定をやり直すには comment を消して workflow を手で起動する
- 自動の merge を動かす前に判定した PR は、動かした後も自動では merge されない。人が merge するか、判定をやり直す
- 自動で merge すると、許可リストの package の中身を人が見る前に本番まで進む。侵害された版が公開から 7 日を超えて見つからず、Claude の判定もすり抜けると、止める人がいない。自動の merge を動かすことは、この危険を受け入れることである
- PR の CI は、古い main の上で通った結果かもしれない。その後に main へ入った code を新しい版の道具が落とすと、merge した後の main の CI が落ち、直すまで deploy が止まる
- main の `bun.lock` が分岐の後に変わっただけの PR は、知らせずに rebase を待つ
- 必須 check が終わっていない PR と、GitHub から check を読めない PR は知らせず、次の回に見直す。必須 check の名前が変わる前の結果しか持たない PR は、rebase されるまで知らせが来ない
- 5 MB を超える file と package、文字でない file は、判定の資料に中身が入らない。platform ごとの binary の中身は誰も見ていない
- 差分が数十 MB になる更新では、Claude は全部を読まず検索で確かめる。渡した差分の大きさと、中身を渡せなかった物の数は comment に出る
- `claude-code-action` は commit で固定しているが、その中で Claude Code と、action が使う package を install する。それらが侵害された時に漏れるのは、OAuth token と、公開 repo の読み取りの token である
- 判定の成績は次の検索で数える。`is:pr label:dependabot-approve` と `is:pr label:dependabot-approve-wrong`
