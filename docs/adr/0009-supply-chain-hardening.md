# ADR-0009: npm サプライチェーン攻撃に対する preventive hardening

## Context

2026-05-11、TeamPCP の **Mini Shai-Hulud worm** が `@tanstack/*` の 42 パッケージに悪性 version を publish し、npm の 169 パッケージへ自己増殖した。攻撃は `pull_request_target` の Pwn Request から GitHub Actions の cache poisoning、runner のメモリからの OIDC token の抜き取り、正規の release workflow からの publish という順に連鎖した ([TanStack postmortem](https://tanstack.com/blog/npm-supply-chain-compromise-postmortem) / [StepSecurity 詳細](https://www.stepsecurity.io/blog/mini-shai-hulud-is-back-a-self-spreading-supply-chain-attack-hits-the-npm-ecosystem))。このリポジトリに侵害は無かったが、「悪性 version が publish されてから yank されるまでの窓」を将来の同種攻撃から塞ぐため、予防的な多重防御を導入する。

## Decision

### H. `minimumReleaseAge = 7d` で publish 直後の version を install しない

`bunfig.toml` の `[install]` に `minimumReleaseAge = 604800` (秒指定で 7 日) を置く。除外 (`minimumReleaseAgeExcludes`) は持たず、CVE の緊急 patch などで「7 日待てない」場合にだけ、ADR の改訂と PR で明示的に追加する (bypass の監査証跡を git 履歴に残すため)。

Bun 1.3 以降で対応している (このリポジトリの Bun の版は `Dockerfile` と workflow でそろえ、一致を `src/__tests__/workflow-action-pin.test.ts` が確かめる)。既に `bun.lock` にある version はそのまま install され続けるため、この設定は **`bun add` / `bun update`** の時点で働く。Dependabot が PR の `bun.lock` を作る時にも働くかは、確かめていない。

`.github/dependabot.yml` の bun の `cooldown` も同じ 7 日にする (`default-days: 7`)。7 日未満の版を止めるのは、この `cooldown` と、lockfile に無い版を resolve する時の `minimumReleaseAge` と、CI の検査の 3 つである。CI の `bun install --frozen-lockfile` は、lockfile が固定した版の公開からの日数を調べない (`minimumReleaseAge` を 8 日にしても通る)。`cooldown` を `minimumReleaseAge` より短くすると、Dependabot は CI の検査で落ちる版の PR を出す。

機械検証: `src/__tests__/dependabot-cooldown.test.ts` が、bun の `cooldown` の日数が `minimumReleaseAge` と同じであることと、npm の update が無いことを確かめる。下の「CI の検査」については、`src/__tests__/lockfile-release-age-check.test.ts` が step の置き場所と `bunfig.toml` の値を確かめる。依存を import しないことは lint の行 `scripts-import-only-node-builtins` が確かめる

CI の検査: `.github/workflows/ci.yml` の check job の step "Release age of the versions this PR adds to bun.lock" が、`scripts/check-lockfile-release-age.ts` を走らせる。PR が `origin/main` との merge-base から `bun.lock` に足した entry の版を、registry の公開日時と比べ、`minimumReleaseAge` に満たない版があれば落ちる。閾値・例外 (`minimumReleaseAgeExcludes`)・registry は `bunfig.toml` の `[install]` だけから読むので、7 日を待てない時に例外にする方法は install と同じである。registry に届かない時や、公開日時を読めない時は、通さずに落ちる。検査は `bun install` の前に走り、依存の package を import しない。検査する対象の package が、検査の結果を書き換えられないようにするためである。全 entry でなく足した entry だけを調べるのは、7 日を超えた版は日がたっても 7 日未満に戻らないからである。lockfile と同じ版を依存に書いた project で `bun install --lockfile-only` を流す方法は、lockfile と違う版まで resolve するので採らなかった。

Dependabot の bun は security update に対応しない ([GitHub の supported ecosystems の表](https://docs.github.com/en/code-security/dependabot/ecosystems-supported-by-dependabot/supported-ecosystems-and-repositories))。Dependabot alerts も有効にしない (#452)。GitHub の dependency graph は `bun.lock` を読まず ([dependency graph の対応表](https://docs.github.com/en/code-security/supply-chain-security/understanding-your-software-supply-chain/dependency-graph-supported-package-ecosystems))、直接の依存の範囲しか見ないため、推移的な依存の advisory を出せず、誤検知も出す。advisory を止めるのは CI の `bun audit --audit-level=high` (§B) だけで、high 未満の advisory と `--ignore` に書いた advisory は止めない。CI は PR と main への push でだけ走るので、lockfile が固定した版に後から出た advisory は、次に CI が走るまで止まらない。これらの advisory も届くように、`.github/workflows/dependency-advisories.yml` が毎日 `bun audit --json` を流し、label `dependency-advisories` の 1 つの issue に全件を書く。前の日に無かった advisory (同じ advisory が別の package に出た時を含む) が出た日は comment する。comment の通知は issue を subscribe した人と repo を watch した人にだけ届く。7 日未満の修正版が要る時は、上の `minimumReleaseAgeExcludes` の運用に従う。

**override と lockfile の直し方**:

- `overrides` は依存元が宣言した範囲を無視して 1 つの版を入れる。修正版の下限として置いた版は、依存元が後から範囲を上げても古いまま残る。範囲を満たす版があるものは override を上げ、満たせない組は理由とともに `src/__tests__/overrides-satisfy-dependents.test.ts` の例外の表に置く。この test は、範囲の外にある組の一覧が表と一致しなければ落ちる
- 間接依存の family だけを更新する時は `bun update` を使わない (間接依存を直接依存に昇格させる)。main の `bun.lock` を起点に、対象の entry を registry の実際の metadata (version・integrity・dependencies) で差し替え、clean でない `bun install` でその family だけが変わることを確かめ、`bun install --frozen-lockfile` で検証する。clean でない `bun install` と lockfile の広い削除を組み合わせると、無関係な minor bump が起きる
- platform 別の binary を持つ package を `minimumReleaseAgeExcludes` に足す時は、glob (`@esbuild/*`) が使えないので全 platform を列挙する。欠けると lockfile から落ち、CI の frozen install が失敗する

### A. GitHub Actions を commit SHA pin に変更

`uses:` は tag でなく **commit SHA pin と末尾コメントの version 注釈** にする。tag は動く参照であり、付け替えられれば検知できないまま悪性 version を実行してしまう。

更新は `.github/dependabot.yml` の `package-ecosystem: "github-actions"` に任せ、Dependabot が SHA pin を維持したまま update PR を出す。`package-ecosystem: "bun"` も有効にし、依存の更新を Dependabot に集約する。`"npm"` の update は `bun.lock` を変えず、CI の `bun install --frozen-lockfile` を通らないので使わない (#441)。

機械検証: `src/__tests__/workflow-action-pin.test.ts` (全 workflow の `uses:` が SHA pin であることを assert する)

### B. CI に lockfile audit step を追加

`.github/workflows/ci.yml` の install 直後に `bun audit --audit-level=high` を走らせる。high と critical だけで fail させ、`bun.lock` 全体を既知脆弱性 DB と照合する。

command は `package.json` の script `audit` に置く。workflow に `--ignore` を直に書くと `src/__tests__/report-advisories.test.ts` が落ちる。`--ignore=GHSA-vfj7-8cjw-p6xm` (braces の DoS) は、修正版が無く、braces は tailwindcss 経由の dev 依存で Worker に入らないので付けた (#246)。braces の修正版が出たら外す。`--ignore=GHSA-fc5q-39xc-vjpf` (picomatch の ReDoS) も、修正版が無く (4.0.7 以下がすべて対象)、picomatch は alchemy、vite、tailwindcss 経由の dev 依存で Worker に入らないので付けた (#518)。picomatch の修正版が出たら外す。

### C. Install lifecycle scripts を明示的に封じる

1. `package.json` に `"trustedDependencies": []` を明示的に置く (空配列の宣言で意図を表明する)
2. CI と Dockerfile の `bun install` に `--ignore-scripts` を明示的に付ける

Bun の既定では `trustedDependencies` に列挙したパッケージだけが scripts を実行でき、動作の差は無い。**多重防御** として宣言と CLI flag を冗長に書く。native binding 系の依存 (例: `better-sqlite3`、`sharp`) を入れる時は、`trustedDependencies` への追加を PR で議論する。

## Why

- **`minimumReleaseAge = 7d` を最優先で入れる**: 主要なサプライチェーン事件では悪性 version の生存時間が 4〜6 時間だった (axios、Solana web3.js、Ledger Connect Kit、ua-parser-js)。いずれも 7 日以内に yank されている。コストは install が若干遅くなることと、緊急 patch で除外の手動追加が要ることだけである
- **SHA pin**: tag の付け替え (例: GitHub Action 作者のアカウント乗っ取り) があっても、content hash が違えば実行されない。Dependabot が対応しているので、運用コストは weekly の PR トリアージだけである
- **`bun audit`**: `minimumReleaseAge` は、既知の CVE で yank されていないものに対処できない。別の層を作る
- **`trustedDependencies: []` + `--ignore-scripts`**: install 時の RCE は TanStack worm の主経路だった (payload は postinstall で起動する)。bun の既定が変わった場合や、誤って追加した場合の保険になる

## Consequences

- CVE の緊急 patch 時は `minimumReleaseAgeExcludes` への手動追加が要る。Bun は security update でも bypass しない (bun issue #26065)
- Dependabot の依存更新の PR が、公開から 7 日未満の推移的な依存を `bun.lock` に足すと、§H の CI の検査で落ちる。CI は時間がたっても流し直されないので、版が 7 日を超えてから人が CI を流し直すか、PR を閉じる
- `bun audit` の false positive で CI が壊れる場合は、`--audit-level=critical` への緩和か `continue-on-error: true` での warn 化を判断する
- registry に届かない間も、`bun.lock` を変えない PR は §H の CI の検査で落ちない
- §H の CI の検査は、main への push では merge-base が `HEAD` になり、何も調べない。PR を経ずに main へ入れた版は止めない
- 7 日未満の security patch と、既定の registry 以外 (git・tarball・別の registry) から入れる package を足す PR は、`minimumReleaseAgeExcludes` に足すまで §H の CI の検査で落ちる
- CI の docker job は buildx の `type=gha` で image layer を cache する (ADR-0014)。cache への書き込みは同一 workflow run の `GITHUB_TOKEN` に閉じ、PR からの cache write は base branch の cache を汚染できないので受容する。docker job の `permissions` は `contents: read` に絞る

## Did not adopt

### D. publish-auth-client.yml の environment + required reviewers
`publish-auth-client.yml` は GitHub Packages (org 内) への publish で、public な npm registry には出ない。tag trigger も org member 以外は実質的に実行できない。required reviewer の運用コストが攻撃面の薄さに見合わないため見送った。public な npm への publish が発生したら導入する。

### E. 開発者マシン用 IoC scan script
IoC は worm の version ごとに変わるため、固定した script は古くなりやすい。手で調べる時は postmortem の IoC を使い、見つかった場合は **token を revoke する前に persistence daemon を削除** する (revoke が wiper の trigger になる挙動が報告されている)。

### F. `bun.lock` 差分の CODEOWNERS 必須レビュー化
lockfile を作る側では `minimumReleaseAge` が、PR の側では §H の CI の検査が、7 日未満の版を止める。lockfile 経由の侵害の主な窓はこの 2 つで塞いだので、bun.lock 専用の reviewer を上乗せしても効果が薄い。

### G. base image `oven/bun` の digest pin
Actions は §A で SHA pin する一方、Dockerfile の base image は minor tag 止まり (patch は動く) という非対称がある。承知のうえで当面は pin しない。patch のずれでリポジトリに変更が無いまま docker job が赤くなった場合は都度切り分け、頻発するようなら digest pin へ切り替える。
