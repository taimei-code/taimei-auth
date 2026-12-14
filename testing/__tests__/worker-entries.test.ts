import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MembershipAnswer, NotSignedIn } from "@taimei-code/auth-client/consumer-api";
import { Schema } from "effect";
import {
  markNonProductionDatabase,
  unmarkNonProductionDatabase,
} from "../../db/testing/non-production-database-mark";
import { REPO_ROOT } from "../../src/__tests__/config-invariant-helpers";
import { OUTSIDE_PRODUCTION_ONLY_MESSAGE } from "../serve-only-outside-production";
import {
  STATIC_SERVING_MARKER,
  type SeenContract,
  type SeenResponse,
  WorkerEntryReportJson,
} from "./worker-entry-report";

const PROBE = join(import.meta.dir, "worker-entry-probe.ts");
const CLOUDFLARE_WORKERS_STUB = join(import.meta.dir, "cloudflare-workers-stub.ts");
const REDIRECT_HOSTS_PLUGIN = join(import.meta.dir, "../redirect-hosts-plugin.ts");

const decodedTag = <A extends { readonly _tag: string }>(
  schema: Schema.Codec<A, unknown>,
  { status, body }: SeenResponse,
  expectedStatus: number,
): string | null => {
  const answer = Schema.decodeOption(Schema.fromJsonString(schema))(body);
  return answer._tag === "Some" && status === expectedStatus
    ? `contract:${answer.value._tag}`
    : null;
};

const answerOf = (seen: SeenResponse, contract: string | null): string => {
  if (seen.body === STATIC_SERVING_MARKER) return "static";
  if (seen.status === 500 && seen.body === OUTSIDE_PRODUCTION_ONLY_MESSAGE) {
    return "outside-production-only";
  }
  return contract ?? `other:${seen.status} ${seen.body}`;
};

const answersOf = ({ session, checkMemberships }: SeenContract) => ({
  session: answerOf(session, decodedTag(NotSignedIn, session, 401)),
  checkMemberships: answerOf(checkMemberships, decodedTag(MembershipAnswer, checkMemberships, 200)),
});

const CONTRACT = { session: "contract:NotSignedIn", checkMemberships: "contract:NotFound" };
const STATIC = { session: "static", checkMemberships: "static" };
const OUTSIDE_PRODUCTION_ONLY = {
  session: "outside-production-only",
  checkMemberships: "outside-production-only",
};

type EntryRow = {
  readonly name: string;
  readonly entry: string;
  readonly appEnv: "test" | "production";
  readonly redirectHostsPlugin: boolean;
  readonly consumerEntrypoint: typeof CONTRACT | typeof OUTSIDE_PRODUCTION_ONLY;
  readonly publicRoutes: typeof CONTRACT | typeof STATIC | typeof OUTSIDE_PRODUCTION_ONLY;
};

const ROWS: EntryRow[] = [
  {
    name: "本番の入口 src/worker.ts",
    entry: "src/worker.ts",
    appEnv: "test",
    redirectHostsPlugin: false,
    consumerEntrypoint: CONTRACT,
    publicRoutes: STATIC,
  },
  {
    name: "staging の入口 testing/staging-worker.ts",
    entry: "testing/staging-worker.ts",
    appEnv: "test",
    redirectHostsPlugin: true,
    consumerEntrypoint: CONTRACT,
    publicRoutes: STATIC,
  },
  {
    name: "taimei-auth 自身の e2e の入口 testing/worker.ts",
    entry: "testing/worker.ts",
    appEnv: "test",
    redirectHostsPlugin: true,
    consumerEntrypoint: CONTRACT,
    publicRoutes: STATIC,
  },
  {
    name: "開発環境の入口 testing/dev-worker.ts",
    entry: "testing/dev-worker.ts",
    appEnv: "test",
    redirectHostsPlugin: true,
    consumerEntrypoint: CONTRACT,
    publicRoutes: CONTRACT,
  },
  ...["testing/staging-worker.ts", "testing/worker.ts", "testing/dev-worker.ts"].map(
    (entry): EntryRow => ({
      name: `本番の値 (APP_ENV=production) で動いた本番以外の入口 ${entry}`,
      entry,
      appEnv: "production",
      redirectHostsPlugin: true,
      consumerEntrypoint: OUTSIDE_PRODUCTION_ONLY,
      publicRoutes: OUTSIDE_PRODUCTION_ONLY,
    }),
  ),
];

const PROBE_TIMEOUT_MS = 20_000;

const probeEntry = async ({ entry, appEnv, redirectHostsPlugin }: EntryRow) => {
  const reportDir = mkdtempSync(join(tmpdir(), "worker-entry-report-"));
  const reportPath = join(reportDir, "report.json");
  try {
    const child = Bun.spawn(
      [
        process.execPath,
        `--preload=${CLOUDFLARE_WORKERS_STUB}`,
        ...(redirectHostsPlugin ? [`--preload=${REDIRECT_HOSTS_PLUGIN}`] : []),
        PROBE,
        join(REPO_ROOT, entry),
        reportPath,
      ],
      {
        cwd: tmpdir(),
        env: {
          ...process.env,
          APP_ENV: appEnv,
          NON_PRODUCTION_DATABASE_URL: process.env.DATABASE_URL,
        },
        stdout: "ignore",
        stderr: "pipe",
        timeout: PROBE_TIMEOUT_MS,
        killSignal: "SIGKILL",
      },
    );
    const [stderr, exitCode] = await Promise.all([new Response(child.stderr).text(), child.exited]);
    if (exitCode !== 0) throw new Error(`probe of ${entry} exited ${exitCode}: ${stderr}`);
    return Schema.decodeSync(WorkerEntryReportJson)(readFileSync(reportPath, "utf8"));
  } finally {
    rmSync(reportDir, { recursive: true, force: true });
  }
};

beforeAll(markNonProductionDatabase);
afterAll(unmarkNonProductionDatabase);

describe("consumer の API 契約は、4 つの入口の名前付き entrypoint だけが受ける", () => {
  test.each(ROWS)(
    "$name: 名前付き entrypoint を先に、公開の default export を後に、契約の 2 つの path を送ると、それぞれ決まった答えを返す",
    async (row) => {
      const report = await probeEntry(row);

      expect({
        consumerEntrypoint: answersOf(report.consumerEntrypoint),
        publicRoutes: answersOf(report.publicRoutes),
      }).toEqual({ consumerEntrypoint: row.consumerEntrypoint, publicRoutes: row.publicRoutes });
    },
    PROBE_TIMEOUT_MS + 5_000,
  );
});
