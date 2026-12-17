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

type EntryRow = {
  readonly name: string;
  readonly entry: string;
  readonly appEnv: "test" | "production";
  readonly redirectHostsPlugin: boolean;
  readonly consumerEntrypoint: PerContractEndpoint<string>;
  readonly publicRoutes: PerContractEndpoint<string>;
  readonly assetsSawClientIp: typeof EDGE_CONNECTING_IP | null;
};

const ROWS: EntryRow[] = [
  {
    name: "本番の入口 src/worker.ts",
    entry: "src/worker.ts",
    appEnv: "test",
    redirectHostsPlugin: false,
    consumerEntrypoint: CONTRACT,
    publicRoutes: STATIC,
    assetsSawClientIp: EDGE_CONNECTING_IP,
  },
  {
    name: "staging の入口 testing/staging-worker.ts",
    entry: "testing/staging-worker.ts",
    appEnv: "test",
    redirectHostsPlugin: true,
    consumerEntrypoint: CONTRACT,
    publicRoutes: STATIC,
    assetsSawClientIp: EDGE_CONNECTING_IP,
  },
  {
    name: "taimei-auth 自身の e2e の入口 testing/worker.ts",
    entry: "testing/worker.ts",
    appEnv: "test",
    redirectHostsPlugin: true,
    consumerEntrypoint: CONTRACT,
    publicRoutes: STATIC,
    assetsSawClientIp: EDGE_CONNECTING_IP,
  },
  {
    name: "開発環境の入口 testing/dev-worker.ts",
    entry: "testing/dev-worker.ts",
    appEnv: "test",
    redirectHostsPlugin: true,
    consumerEntrypoint: CONTRACT,
    publicRoutes: CONTRACT,
    assetsSawClientIp: EDGE_CONNECTING_IP,
  },
  ...["testing/staging-worker.ts", "testing/worker.ts", "testing/dev-worker.ts"].map(
    (entry): EntryRow => ({
      name: `本番の値 (APP_ENV=production) で動いた本番以外の入口 ${entry}`,
      entry,
      appEnv: "production",
      redirectHostsPlugin: true,
      consumerEntrypoint: OUTSIDE_PRODUCTION_ONLY,
      publicRoutes: OUTSIDE_PRODUCTION_ONLY,
      assetsSawClientIp: null,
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

const probesByRow = new Map<EntryRow, ReturnType<typeof probeEntry>>();

const probeEntryOnce = (row: EntryRow) => {
  const probing = probesByRow.get(row) ?? probeEntry(row);
  probesByRow.set(row, probing);
  return probing;
};

beforeAll(markNonProductionDatabase);
afterAll(unmarkNonProductionDatabase);

describe("consumer の API 契約は、4 つの入口の名前付き entrypoint だけが受ける", () => {
  test.each(ROWS)(
    "$name: 名前付き entrypoint を先に、公開の default export を後に、契約のすべての endpoint の要求を送ると、それぞれ決まった答えを返す",
    async (row) => {
      const report = await probeEntryOnce(row);

      expect({
        consumerEntrypoint: answersOf(report.consumerEntrypoint),
        publicRoutes: answersOf(report.publicRoutes),
      }).toEqual({ consumerEntrypoint: row.consumerEntrypoint, publicRoutes: row.publicRoutes });
    },
    PROBE_TIMEOUT_MS + 5_000,
  );
});

describe("本番の値で動いた本番以外の入口は、boot も secret の解決も DB の pool も始めずに断る", () => {
  test.each(ROWS.filter((row) => row.appEnv === "production"))(
    "$name: 名前付き entrypoint と公開の default export が env から読むのは APP_ENV だけである",
    async (row) => {
      const report = await probeEntryOnce(row);

      expect(report.envKeysRead).toEqual(["APP_ENV"]);
    },
    PROBE_TIMEOUT_MS + 5_000,
  );
});

describe("公開の default export は、client が書いた IP の header を捨て、cf-connecting-ip を app と静的 file の配信に渡す", () => {
  test.each(ROWS)(
    "$name: 偽の x-taimei-client-ip と cf-connecting-ip を付けた契約外の path の要求で、assets の binding が受けた IP は決まった値になる",
    async (row) => {
      const report = await probeEntryOnce(row);

      expect(report.assetsSawClientIp).toBe(row.assetsSawClientIp);
    },
    PROBE_TIMEOUT_MS + 5_000,
  );
});
