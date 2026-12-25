import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Option, Record, Schema } from "effect";
import {
  markNonProductionDatabase,
  unmarkNonProductionDatabase,
} from "../../db/testing/non-production-database-mark";
import { REPO_ROOT } from "../../src/__tests__/config-invariant-helpers";
import {
  type ContractEndpointId,
  declaredResponsesOf,
  type PerContractEndpoint,
} from "../../src/__tests__/consumer-contract-samples";
import { OUTSIDE_PRODUCTION_ONLY_MESSAGE } from "../serve-only-outside-production";
import {
  EDGE_CONNECTING_IP,
  STATIC_SERVING_MARKER,
  type SeenContract,
  type SeenResponse,
  WorkerEntryReportJson,
} from "./worker-entry-report";

const PROBE = join(import.meta.dir, "worker-entry-probe.ts");
const CLOUDFLARE_WORKERS_STUB = join(import.meta.dir, "cloudflare-workers-stub.ts");
const REDIRECT_HOSTS_PLUGIN = join(import.meta.dir, "../redirect-hosts-plugin.ts");

const declaredByContract = (id: ContractEndpointId, { status, body }: SeenResponse): boolean =>
  declaredResponsesOf(id, status).some((schema) =>
    Option.isSome(Schema.decodeOption(Schema.fromJsonString(Schema.toEncoded(schema)))(body)),
  );

const answerOf = (seen: SeenResponse, id: ContractEndpointId): string => {
  if (seen.body === STATIC_SERVING_MARKER) return "static";
  if (seen.status === 500 && seen.body === OUTSIDE_PRODUCTION_ONLY_MESSAGE) {
    return "outside-production-only";
  }
  const answer = `${seen.status} ${seen.body}`;
  return declaredByContract(id, seen) ? `contract:${answer}` : `other:${answer}`;
};

const answersOf = (seen: SeenContract): PerContractEndpoint<string> => Record.map(seen, answerOf);

const CONTRACT: PerContractEndpoint<string> = {
  session: 'contract:401 {"_tag":"NotSignedIn"}',
  checkMemberships: 'contract:200 {"_tag":"NotFound"}',
};
const STATIC = Record.map(CONTRACT, () => "static");
const OUTSIDE_PRODUCTION_ONLY = Record.map(CONTRACT, () => "outside-production-only");

const ENTRIES = [
  ["本番の入口", "src/worker.ts", CONTRACT, STATIC],
  ["staging の入口", "testing/staging-worker.ts", CONTRACT, STATIC],
  ["taimei-auth 自身の e2e の入口", "testing/worker.ts", CONTRACT, STATIC],
  ["開発環境の入口", "testing/dev-worker.ts", CONTRACT, CONTRACT],
] as const;

const NON_PRODUCTION_ENTRIES = [
  "testing/staging-worker.ts",
  "testing/worker.ts",
  "testing/dev-worker.ts",
];

const PROBE_TIMEOUT_MS = 20_000;

const probeEntry = async (entry: string, appEnv: "test" | "production") => {
  const reportDir = mkdtempSync(join(tmpdir(), "worker-entry-report-"));
  const reportPath = join(reportDir, "report.json");
  try {
    const child = Bun.spawn(
      [
        process.execPath,
        `--preload=${CLOUDFLARE_WORKERS_STUB}`,
        ...(entry.startsWith("testing/") ? [`--preload=${REDIRECT_HOSTS_PLUGIN}`] : []),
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

describe("入口は、consumer の API 契約を名前付き entrypoint だけで受け、client が書いた IP の header を捨てて cf-connecting-ip を渡す", () => {
  test.each(ENTRIES)(
    "%s %s: 名前付き entrypoint と公開の default export は、契約の要求と偽の x-taimei-client-ip を付けた要求に、決まった答えを返す",
    async (_, entry, consumerEntrypoint, publicRoutes) => {
      const report = await probeEntry(entry, "test");

      expect({
        consumerEntrypoint: answersOf(report.consumerEntrypoint),
        publicRoutes: answersOf(report.publicRoutes),
        assetsSawClientIp: report.assetsSawClientIp,
      }).toEqual({ consumerEntrypoint, publicRoutes, assetsSawClientIp: EDGE_CONNECTING_IP });
    },
    PROBE_TIMEOUT_MS + 5_000,
  );

  test.each(NON_PRODUCTION_ENTRIES)(
    "本番の値 (APP_ENV=production) で動いた %s は、boot も secret の解決も DB の pool も始めずに断り、env から読むのは APP_ENV だけである",
    async (entry) => {
      const report = await probeEntry(entry, "production");

      expect({
        consumerEntrypoint: answersOf(report.consumerEntrypoint),
        publicRoutes: answersOf(report.publicRoutes),
        assetsSawClientIp: report.assetsSawClientIp,
        envKeysRead: report.envKeysRead,
      }).toEqual({
        consumerEntrypoint: OUTSIDE_PRODUCTION_ONLY,
        publicRoutes: OUTSIDE_PRODUCTION_ONLY,
        assetsSawClientIp: null,
        envKeysRead: ["APP_ENV"],
      });
    },
    PROBE_TIMEOUT_MS + 5_000,
  );
});
