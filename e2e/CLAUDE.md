# e2e/ 実行と利用者の規則

- 走らせるのは `bun run test:e2e` (1 つなら `bun run test:e2e e2e/<name>.e2e.ts`)。前提は local の Postgres と `.env` の `DATABASE_URL` である。起動のたびに、空の DB と空いた port を使う。
- 利用者は、test ごとに `helpers.ts` の `signInNewUser` などで作る。
