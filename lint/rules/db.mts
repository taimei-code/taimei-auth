import { calleeNameOf, withoutAssertion } from "../engine/ast.mts";
import { pathsOf } from "../engine/referent.mts";
import type { Rules } from "../engine/rule.mts";
import { DB, E2E, PRODUCTION_ROOTS, REPO } from "./scopes.mts";

export const dbRules = {
  "db-import-only-in-db": {
    in: REPO,
    by: ["db/**"],
    allow: {
      "src/auth.ts": ["db/client", "db/schema"],
      "src/worker.ts": ["db/client"],
    },
    anyTarget: /^drizzle-orm(\/|$)|^db\/(client|schema)(\/|\.|$)/,
    target: /^pg(\/|$)/,
    message:
      "DB への接触は db/ に閉じる (identity DB を別 process へ分けるため)。db/ の外は pg・drizzle-orm・db/client・db/schema を import せず、db/repositories を src/repositories.ts の service で使う。例外は、better-auth の DB adapter を結線する src/auth.ts (db/client・db/schema) と、request ごとの pool を供給する src/worker.ts (db/client。ADR-0011) だけ",
    bad: ['import "drizzle-orm";', 'import "@/db/schema";', 'import "pg";'],
    ok: 'import "some-pg";',
  },
  "db-value-import-only-in-db-in-tests": {
    in: ["**/__tests__/**"],
    tests: true,
    by: ["db/**"],
    target: /^drizzle-orm(\/|$)|^db\/(client|schema)(\/|\.|$)|^pg(\/|$)/,
    message:
      "test も pg・drizzle-orm・db/client・db/schema を値で import しない (型の import は可)。seed・観測・cleanup は db/testing/* を通す",
    bad: ['import "drizzle-orm";', 'import "@/db/schema";', 'import "pg";'],
  },
  "db-import-in-src-tests-only-in-test-db": {
    in: ["src/**/__tests__/**"],
    tests: true,
    by: ["src/__tests__/test-db.ts"],
    target: /^db\//,
    message:
      "src の test の DB 接触は TestDb の面 (src/__tests__/test-db.ts) に閉じる。db/ を値で import しない (型の import は可)",
    bad: 'import { findUser } from "@/db/repositories/user";',
  },
  "db-import-in-e2e-only-db-testing": {
    in: E2E,
    target: /^db\/(?!testing\/)/,
    message:
      "e2e が値で import する db/ は db/testing/* だけ (seed・観測・cleanup の実体は db/ が持つ。spec の process に pg の Pool を開くと閉じる手段が無く、runner が止まらない)",
    bad: 'import { findUser } from "@/db/repositories/user";',
  },
  "db-testing-import-only-in-listed-files": {
    in: REPO,
    tests: true,
    by: ["db/**", "testing/**", "src/__tests__/test-db.ts", "e2e/fixtures.ts"],
    target: /^db\/testing(\/|$)/,
    message:
      "db/testing/* (test の seed・観測・cleanup) を値で import するのは、src の test の面 src/__tests__/test-db.ts (ADR-0017)、e2e の seed (e2e/fixtures.ts)、本番以外の entry の testing/** (ADR-0020・ADR-0022) だけ",
    bad: 'import { createSeed } from "@/db/testing/seed";',
  },
  "non-production-database-mark-only-in-tests": {
    in: REPO,
    by: ["**/__tests__/**"],
    target: /^db\/testing\/non-production-database-mark(\.ts)?$/,
    message:
      "本番以外の DB の印を付け外すのは test だけ。staging の入口が印を付けると、本番の DB に向けた staging が試験の表と行を書く (印の表は、その書き込みを止める守り)",
    at: "testing/staging-worker.ts",
    bad: 'import { markNonProductionDatabase } from "../db/testing/non-production-database-mark";',
  },
  "pg-import-only-in-db-client": {
    in: DB,
    tests: true,
    by: ["db/client.ts"],
    target: /^pg(\/|$)/,
    message:
      "pg の Pool を作るのは db/client.ts だけ。workerd は別の request で開いた socket を再利用できないので、db は単一のまま、中の Pool を request ごとに差し替える (ADR-0011)",
    at: ["db/probe.ts", "db/__tests__/probe.ts"],
    bad: 'import { Pool } from "pg";',
    ok: 'import "some-pg";',
  },
  "no-effect-in-db": {
    in: DB,
    tests: true,
    text: /^effect(\/.*)?$/,
    message:
      "db/ は effect を import しない (Repository の境界。Effect の面は src/repositories.ts が持つ。ADR-0017)",
    at: ["db/probe.ts", "db/__tests__/probe.ts"],
    bad: 'import { Effect } from "effect";',
    ok: 'import "some-effect";',
  },
  "no-src-import-in-db": {
    in: DB,
    text: /^(\.\.\/)+src\//,
    message: "db/ は src/ を import しない (identity DB を分離する時に逆向きの依存を作らない)",
    bad: 'import { failure } from "../../src/failures";',
  },
  "company-join-only-with-active-company": {
    in: ["db/repositories/**"],
    check: (report) => ({
      CallExpression: (node) => {
        const [table, condition] = node.arguments ?? [];
        if (
          /^(inner|left|right|full)Join$/.test(calleeNameOf(node.callee) ?? "") &&
          table?.name === "company" &&
          condition?.name !== "activeCompanyOfMembership"
        ) {
          report(node);
        }
      },
    }),
    message:
      "membership から company を結ぶ時は、ON 条件に db/active-company.ts の activeCompanyOfMembership を渡す (使える事業所への所属の絞り込みを 1 つの定義にする。ADR-0010 の二重の安全弁)",
    bad: "export const r = (q: { innerJoin(a: unknown, b: unknown): void }, company: unknown, on: unknown) => q.innerJoin(company, on);",
    ok: "export const r = (q: { innerJoin(a: unknown, b: unknown): void }, company: unknown, activeCompanyOfMembership: unknown) => q.innerJoin(company, activeCompanyOfMembership);",
  },
  "no-unordered-owner-lock": {
    in: ["db/repositories/membership.ts"],
    text: /(?<!ORDER BY id )FOR UPDATE/,
    message:
      "OWNER 行の lock は全て id 順に取る (ORDER BY id FOR UPDATE。順が違うと deadlock する)",
    bad: "export const q = sql`SELECT id FROM membership WHERE role = 'OWNER' FOR UPDATE`;",
  },
  "local-hostname-check-only-in-local-database": {
    in: PRODUCTION_ROOTS,
    by: ["db/testing/local-database.ts"],
    tests: true,
    calls: ["LOCAL_DATABASE_HOSTNAMES.has"],
    check: (report, context) => ({
      NewExpression: (node) => {
        if (
          node.callee?.name === "URL" &&
          pathsOf(context, withoutAssertion(node.arguments?.[0])).includes(
            "process.env.DATABASE_URL",
          )
        ) {
          report(node);
        }
      },
    }),
    message: "DATABASE_URL の向き先が local かを判定するのは db/testing/local-database.ts だけ",
    at: ["src/probe.ts", "db/probe.ts"],
    bad: [
      "export const local = (host: string) => LOCAL_DATABASE_HOSTNAMES.has(host);",
      "export const host = () => new URL(process.env.DATABASE_URL!).hostname;",
    ],
  },
} satisfies Rules;
