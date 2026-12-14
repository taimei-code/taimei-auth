import { CONSUMER_API_PATH } from "@taimei-code/auth-client/consumer-api";
import { Schema } from "effect";
import { CLIENT_IP_HEADER } from "../../src/client-ip";
import {
  ASSETS_SAW_CLIENT_IP_HEADER,
  CONSUMER_ENTRYPOINT_NAME,
  EDGE_CONNECTING_IP,
  FORGED_CLIENT_IP,
  STATIC_SERVING_MARKER,
  type SeenContract,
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

const env: ProbedEnv = {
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

const CONTRACT_ORIGIN = "http://auth.probe.test";

const UNKNOWN_COMPANY_ID = `cmp_${"x".repeat(24)}`;

const contractRequests = {
  session: () => new Request(`${CONTRACT_ORIGIN}${CONSUMER_API_PATH}/session`),
  checkMemberships: () =>
    new Request(`${CONTRACT_ORIGIN}${CONSUMER_API_PATH}/check-memberships`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ companyId: UNKNOWN_COMPANY_ID, userIds: [] }),
    }),
};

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
  const seen = async (request: Request) => {
    const response = await send(request);
    return { status: response.status, body: await response.text() };
  };
  return {
    session: await seen(contractRequests.session()),
    checkMemberships: await seen(contractRequests.checkMemberships()),
  };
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
};
await Promise.allSettled(pendingBackgroundWork);

await Bun.write(reportPath, Schema.encodeSync(WorkerEntryReportJson)(report));
process.exit(0);
