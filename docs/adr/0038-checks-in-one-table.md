# ADR-0038: 検査を 1 つの表に書き、手元と CI が同じ command を流す

## Status

Accepted (2026-12-26)。判断主体は maintainer。設計は taimei-code/taimei-auth#935、実装はその sub-issue。

関連: ADR-0009 (依存を入れる前の検査)、ADR-0022 (CI の後の deploy)、ADR-0025 (型検査の command)。

## Context

PR に push するたびに、CI の結果を p50 で 176 秒、p99 で 495 秒待っていた (2026-12-26、直近 100 run)。

- 検査の command が `package.json`・shell・`ci.yml` に分かれ、手元で通っても CI で落ちることがあった
- 1 つの事実を何度も確かめていた。型検査は同じ file を 2 つの project で検査し、道具の設定の試験は `tsc` と `oxlint` を何十回も起動していた
- p99 の上位 5 回は、apt が詰まった 3 回 (#944) と、main の前の run を待った 2 回 (#946) だった

## Decision

1. **検査の command は `scripts/checks.ts` の表だけに書く**。行は `command`・`needs` (先に済ませる用意)・`job` を持ち、欠けると型エラーになる。`package.json` の `typecheck`・`lint`・`test`・`test:e2e` は、表の行を呼ぶ別名である。`bun audit` の除外の一覧だけは `package.json` の `audit` に残る (毎日の advisory の報告 `scripts/report-advisories.ts` も、そこから除外を読む)
2. **CI の job の名前は、手元で `bun run check` に渡す引数と同じにする**。`e2e --shard=2/4` が落ちたら、`bun run check e2e --shard=2/4` で再現できる
3. **CI は matrix 1 つで流す**。matrix のどの job も、checkout、setup-bun、`bun scripts/check.ts <名前>` の 3 step である。依存の install も表の用意なので、CI の準備のための composite action は作らない
4. **1 つの run の job は 10 個までにする**。organization で同時に走らせられるのは 20 個で、超えると、重なった run が runner を待つ
5. **runner は `ubuntu-24.04-arm` に固定する**。割り当て待ちが短く、今の試験と同じ major の PostgreSQL 16 が入っている
6. **待ち時間の合格の線は、直近 100 run の p99 で 49.5 秒**。待ち時間は、workflow の開始から最後の job が終わるまでとし、runner の割り当て待ちを含める。1 回の遅さは runner の当たり外れで決まるので、超えても CI は落とさず、issue で知らせる (#966)

## 比べた形

基準は、誰が書いても間違えようがなく、同じ見た目になるか。

| 順位 | 形 | 検査を足し忘れない | command が 1 か所 | 手元と CI が同じ |
|---|---|---|---|---|
| 1 | 型の付いた表 1 つ (採用) | ◎ 型と試験 | ◎ | ◎ |
| 2 | `package.json` の `check:*` を並べて流す | ○ 名前の規則だけ | ◎ | ○ 用意の共有を書けず、build が重なる |
| 3 | `ci.yml` に job ごとの step を書く (前の形) | × | × | × |

runner は 3 種類を比べた (1〜2 回ずつの測定)。`ubuntu-latest` (x64) は、試験が 63〜70 秒で、割り当て待ちの p99 が 24〜35 秒だった。`ubuntu-24.04-arm` は 48 秒と 9 秒。`ubuntu-26.04-arm` は速さが同じで、PostgreSQL が 18 だった。

## Consequences

- PoC では、この形の 32 回で、待ち時間が p50 39 秒、p99 44 秒、失敗 0 だった
- x64 では、merge の前に何も確かめなくなる。x64 だけの不具合 (lockfile に x64 用の binary が欠けるなど) は、deploy か publish が止まって分かる。壊れた物が出るのではなく止まる側なので、受け入れる
- runner の PostgreSQL は、image の一覧に載っていない。無くなった時は `testing/postgres.sh` が compose の PostgreSQL を起こす。遅くなるだけで、落ちない
- 表に job を足すか shard の数を変える時は、branch 保護の必須の検査も変える。足した名前は、branch 保護に書くまで必須にならない。名前が消える時は、matrix の全部の結果を受けて旧い名前を報告する job を先に足し、branch 保護を替え、その job を消す、の順に進める。その job は `needs: check` と `if: always()` を持ち、`test "${{ needs.check.result }}" = success` を流す。`if: always()` が無いと matrix が落ちた時に skip になり、結果を比べないと成功になって、どちらも必須の検査を通った扱いになる
