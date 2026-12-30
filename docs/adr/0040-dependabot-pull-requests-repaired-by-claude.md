# ADR-0040: CI が落ちた Dependabot の PR を Claude が直し、人が merge する

## Status

Accepted (2026-12-30)。判断主体は maintainer。設計は taimei-code/taimei-auth#1078。repo の変数 `DEPENDABOT_REPAIR` を `on` にするまで動かない。

関連: [ADR-0039](./0039-dependabot-pull-requests-judged-by-claude.md) (判定と自動の merge)。

## Context

ADR-0039 の仕組みは、必須 check が落ちた PR を「判定なし」と知らせるだけで、調査と修正は人に残していた。2026-12-30 の時点で、open の 8 件のうち 7 件がこの状態だった。

直すには、外の人が書いた release note と package の中身を読み、branch に push する必要がある。読む側に書く権限を持たせると、仕込まれた指示で code を push される。

## Decision

1. **必須 check が落ちた PR は判定の代わりに修復へ渡す**。選ぶ条件は `scripts/dependabot-repair-plan.ts` が決める。1 回に 2 件まで、1 つの PR に 2 回までとする
2. **Claude は file を編集するだけにする**。job `repair` の権限は読み取りだけで、App の鍵を持たない。Claude が編集できるのは、PR の code を写した dir だけである。shell と web の道具は渡さず、PR の code も `bun install` も動かさない
3. **commit は Claude を動かさない job `publish` が作る**。直してよい path、大きさ、試験の削除と数、検査を外す語、Claude の token に似た文字列を `scripts/dependabot-repair-check.ts` が調べる。1 つでも当たれば、修正の全部を捨てる。commit する script は送る直前に同じ条件をもう一度調べる
4. **直してよい path は `scripts/dependabot-repair.ts` の表だけに書く**。直せるのは code の拡張子の file だけである。検査の設定、検査を流す file とその準備の file、依存の版、この仕組み自身は直させない
5. **commit は `createCommitOnBranch` で作り、直した時の head を指定する**。head が動いていれば失敗し、次の回にやり直す。GitHub App の token で作るので、CI が動く
6. **直した PR は必ず人が merge する**。App の commit がある PR を、`scripts/dependabot-gate.ts` は自動の merge の候補にしない。CI が通れば、次の回に、別の会話の Claude が差分を判定する。直した側の理由は判定の資料に入れない
7. **同じ commit の修復は 1 度だけ試す**。試した印は判定と同じ形で comment に置く
8. **成績は label で数える**。直した PR に `dependabot-repaired` を付ける。修正が誤りだと思った人は `dependabot-repair-wrong` を付ける。この label がある PR は、もう直さない

### 動かす手順と、止め方

1. ADR-0039 の App と secret をそのまま使う。新しい鍵は要らない
2. label `dependabot-repaired` と `dependabot-repair-wrong` を作る
3. repo の変数 `DEPENDABOT_REPAIR` を `on` にする。止める時はこの変数を消すか、ほかの値にする。判定と自動の merge は動き続ける

## Considered Options

| 案 | 選ばなかった理由 |
|---|---|
| Claude に検査の command を許し、通るまで直させる | 直る率は上がるが、PR の依存の code を、OAuth token のある job で動かすことになる |
| `claude-code-action` の公式の自動修復の例を使う | 書き込みの権限を持つ job で PR の code を動かす |
| CI が終わるたびに直す | 入口が 2 つになる。急ぐ時は workflow を手で起動できる |
| 道具の更新だけは、直した後も自動で merge する | 修復の成績がまだ無い |

## Consequences

- release note に仕込まれた指示で、悪い code が PR に載ることはありうる。その code は CI で動くが、`ci.yml` は secret を読まず、書き込みの権限も持たない。本番へ出る前に、判定と人の merge がある
- 検査を外す語の一覧はすべての緩め方を止めない。期待する値の書き換えは判定と人が見る。試験の file を変えた時は comment にそう出る
- 修復の commit が付いた PR は、Dependabot が rebase しなくなる。main と衝突したら、人が `@dependabot recreate` と書く。修復の commit は消え、回数は 0 に戻る
- 必須 check が終わっていない PR、GitHub が衝突をまだ調べていない PR、GitHub から読めなかった PR は、知らせずに次の回へ回す。読めなかった時は run の log に error が出る
- 修復をもう一度試すには、comment を消して workflow を手で起動する
- App の名前を変えると、修復の commit を人の commit と読み、2 回目の修復をしなくなる
- Claude の利用枠を、判定に加えて 1 日に最大 2 件分使う
- 成績は次の検索で数える。`is:pr label:dependabot-repaired`、`is:pr label:dependabot-repair-wrong`、`is:pr is:merged label:dependabot-repaired`
