# e2e/ 実行と利用者の規則

- 走らせるのは `bun run test:e2e` (1 つなら `bun run test:e2e e2e/<name>.e2e.ts`)。前提は local の Postgres と `.env` である。
- 利用者は、test ごとに `helpers.ts` の `signInNewUser` などで作る。固定の email の行を前提にしない。
