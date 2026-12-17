import { Schema } from "effect";
import {
  CONTRACT_ENDPOINT_IDS,
  sampleRequestOf,
} from "../../src/__tests__/consumer-contract-samples";
import { CLIENT_IP_HEADER } from "../../src/client-ip";
import {
  ASSETS_SAW_CLIENT_IP_HEADER,
  CONSUMER_ENTRYPOINT_NAME,
  EDGE_CONNECTING_IP,
  FORGED_CLIENT_IP,
  STATIC_SERVING_MARKER,
  SeenContract,
  type SeenResponse,
  WorkerEntryReport,
  WorkerEntryReportJson,
} from "./worker-entry-report";

type ProbedEnv = Record<string, unknown>;

type ProbedContext = Pick<ExecutionContext, "waitUntil" | "passThroughOnException">;

type ProbedHandler = {
  fetch: (req: Request, env: ProbedEnv, ctx: ProbedContext) => Promise<Response>;
};

type ProbedEntrypointClass = new (
  ctx: ProbedContext,
  env: ProbedEnv,
) => { fetch: (req: Request) => Promise<Response> };

const isProbedHandler = (value: unknown): value is ProbedHandler =>
  typeof value === "object" &&
  value !== null &&
  "fetch" in value &&
  typeof value.fetch === "function";

const isProbedEntrypointClass = (value: unknown): value is ProbedEntrypointClass =>
  typeof value === "function";

const ModuleExports = Schema.Struct({
  default: Schema.declare(isProbedHandler),
  [CONSUMER_ENTRYPOINT_NAME]: Schema.declare(isProbedEntrypointClass),
});

const pendingBackgroundWork: Promise<unknown>[] = [];

const executionContext: ProbedContext = {
  waitUntil: (promise) => {
    pendingBackgroundWork.push(promise);
  },
  passThroughOnException: () => {},
};

const unusedBinding = (name: string) =>
  new Proxy(
    {},
    {
      get: () => () => {
        throw new Error(`${name} binding is not available in the worker entry probe`);
      },
    },
  );

const envKeysRead = new Set<string>();

const ALL_ENV_KEYS_LISTED = "(every key listed)";

const bindings: ProbedEnv = {
  ...process.env,
  HYPERDRIVE: { connectionString: process.env.DATABASE_URL },
  KV_STORE: unusedBinding("KV_STORE"),
  FLAGS: unusedBinding("FLAGS"),
  CF_VERSION_METADATA: { id: "worker-entry-probe" },
  ASSETS: {
    fetch: async (request: Request) =>
      new Response(STATIC_SERVING_MARKER, {
        headers: { [ASSETS_SAW_CLIENT_IP_HEADER]: request.headers.get(CLIENT_IP_HEADER) ?? "" },
      }),
  },
};

const env: ProbedEnv = new Proxy(bindings, {
  get: (target, key, receiver) => {
    if (typeof key === "string") envKeysRead.add(key);
    const value: unknown = Reflect.get(target, key, receiver);
    return value;
  },
  has: (target, key) => {
    if (typeof key === "string") envKeysRead.add(key);
    return Reflect.has(target, key);
  },
  ownKeys: (target) => {
    envKeysRead.add(ALL_ENV_KEYS_LISTED);
    return Reflect.ownKeys(target);
  },
});

const CONTRACT_ORIGIN = "http://auth.probe.test";

const NON_CONTRACT_PATH = "/probe-non-contract-path";

const clientIpSeenByAssets = async (
  send: (request: Request) => Promise<Response>,
): Promise<string | null> => {
  const response = await send(
    new Request(`${CONTRACT_ORIGIN}${NON_CONTRACT_PATH}`, {
      headers: { [CLIENT_IP_HEADER]: FORGED_CLIENT_IP, "cf-connecting-ip": EDGE_CONNECTING_IP },
    }),
  );
  return response.headers.get(ASSETS_SAW_CLIENT_IP_HEADER) || null;
};

const seenContract = async (
  send: (request: Request) => Promise<Response>,
): Promise<SeenContract> => {
  const seen: Array<readonly [string, SeenResponse]> = [];
  for (const id of CONTRACT_ENDPOINT_IDS) {
    const response = await send(sampleRequestOf(id, CONTRACT_ORIGIN));
    seen.push([id, { status: response.status, body: await response.text() }]);
  }
  return Schema.decodeUnknownSync(SeenContract)(Object.fromEntries(seen));
};

const [entryPath = "", reportPath = ""] = process.argv.slice(2);
const entryModule: unknown = await import(entryPath);
const { default: publicRoutes, [CONSUMER_ENTRYPOINT_NAME]: ConsumerEntrypoint } =
  Schema.decodeUnknownSync(ModuleExports)(entryModule);

const consumerEntrypoint = new ConsumerEntrypoint(executionContext, env);
const report: typeof WorkerEntryReport.Type = {
  consumerEntrypoint: await seenContract((request) => consumerEntrypoint.fetch(request)),
  publicRoutes: await seenContract((request) => publicRoutes.fetch(request, env, executionContext)),
  assetsSawClientIp: await clientIpSeenByAssets((request) =>
    publicRoutes.fetch(request, env, executionContext),
  ),
  envKeysRead: [...envKeysRead].toSorted(),
};
await Promise.allSettled(pendingBackgroundWork);

await Bun.write(reportPath, Schema.encodeSync(WorkerEntryReportJson)(report));
process.exit(0);
