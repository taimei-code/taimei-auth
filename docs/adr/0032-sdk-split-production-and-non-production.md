# ADR-0032: SDK を本番と本番以外の 2 つの package に分ける

## Status

Accepted (2026-12-01)。判断主体は maintainer。設計の全体は taimei-code/taimei-auth#660、実装は #660 のサブ issue で行う。この ADR は [ADR-0020](./0020-consumer-testing-environment.md) の Decision 1 と Decision 8 のうち、断片と上書きの file を配る package (SDK) を置き換える (ADR-0020 の Status に書いた)。試験の環境の実体、試験 API を本番に出さない守り、開発者ホームの決めごとは ADR-0020 のまま有効である。

関連: [ADR-0028](./0028-sdk-public-interface.md) (SDK の公開の口)、GLOSSARY.md の **本番以外**、**試験の環境**、**開発環境**。

## Context

ADR-0020 は consumer の試験の環境 (compose の断片と、digest で固定した private の image) を SDK に同梱すると決めた。その後、開発環境につなぐ上書きと env file、開発者ホームの URL も SDK に入り、SDK は consumer の本番のコードが使うもの (client、guard、cookie、URL builder、型) と本番以外が使うものを混ぜて配るようになった。README の半分以上が本番で使わないものの説明になり、どれが本番の契約かを package から見分けにくくなった。

## Decision

1. SDK (`@taimei-code/auth-client`) は consumer の本番のコードが使うものだけを配る。本番以外のもの (試験 API の client と型、開発者ホームの URL builder と path、試験の環境の断片と service key の file、開発環境につなぐ上書きと固定の値の file) は `@taimei-code/auth-client-non-production` で配る。package の名前を **試験の環境** でなく **本番以外** にするのは、consumer の staging の入口も開発者ホームの URL を使うためである (2026-12-17 追記: service key の file は #699 で消した)
2. 2 つは同じ版で同時に publish する。本番以外の package は SDK を同じ版に固定した peerDependency で宣言する。本番以外の package は SDK の公開の口に依存してよく、SDK は本番以外の package に依存しない
3. 移行は expand–contract で行う。expand の間 (6.x) は SDK の `/testing` と `testing/` を残し、本番以外の package が配る code と file の元も SDK に置く。本番以外の package は SDK の `/testing` を re-export し、file は publish の前に SDK の `testing/` から写す。写しを手で直す道を作らないためと、依存の向き (本番以外 → SDK) を保ったまま写せるためである。SDK の major で `/testing` と `testing/` を消し、code と file の元を本番以外の package に移す
4. 本番以外の package は file を package の root に置く。consumer の移行は import と file の path の `@taimei-code/auth-client/testing` を `@taimei-code/auth-client-non-production` に置き換える 1 つの規則で済む
5. 試験の環境の実体 (本番と同じコードの testing image を digest で指す断片) は変えない ((2026-12-26 追記 (#960)) やめた。実体は package の command になった。[ADR-0020](./0020-consumer-testing-environment.md) の Decision 10)

## Considered Options

- 1 つの package のまま、README の章を分ける: 混ざる構造が残り、増えるのを止める仕組みが無い
- 本番以外をさらに「試験の環境」と「開発環境への接続」に分ける: 読み手は同じ consumer の開発者で、版の固定が増えるだけである
- testing image を npm の package (本番と同じコードとプロセス内の DB) に置き換える: 本番以外の package がサーバーの bundle と DB の差し替えを抱え、かえって理解しにくくなる。GHCR と emulation の負担が問題になったときに改めて決める ((2026-12-26 追記 (#932)) consumer の CI で問題になり、image を残したまま server の bundle も package に入れた。DB は consumer が用意する。[ADR-0020](./0020-consumer-testing-environment.md) の Decision 9)
- expand の間に code と file の元を本番以外の package へ移し、SDK に写しを commit する: SDK は本番以外の package に依存できないので、SDK の写しを手で直すことになり、一致を試験でしか止められない

## Consequences

- consumer は 2 つの package を入れ、版を揃える。consumer が片方だけを上げると、試験の環境と本番の client が違う版で動きうる (consumer 側の試験で止める)
- publish の workflow は SDK の後に本番以外の package を出す。本番以外の package の中身の検査と build は SDK の publish の前に済ませるので、SDK の後に失敗しうるのは registry への送信だけである。2 つ目の publish だけが失敗すると、release の tag が無いので、再実行は SDK の publish で止まる。その時は tag を打つ commit で `bun run build:packages && bun run build:testing-server` を流し、本番以外の package を手で publish し、tag `auth-client-v<版>` を手で打つ (2026-12-01 改訂: 7.0.0 で断片が SDK から本番以外の package に移るまでは、publish 済みの SDK の tarball の断片を使った)
- 本番以外の使い方の説明は、6.7.0 から本番以外の package の README だけが持ち、SDK の README はそこを指す。SDK の `/testing` が残る expand の間も、説明を 2 か所に置かない
