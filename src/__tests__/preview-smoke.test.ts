import { describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { join } from "node:path";
import {
  CompanyId,
  ConsumerApi,
  MAX_CHECKED_USER_IDS,
} from "@taimei-code/auth-client/consumer-api";
import { Option, Schema } from "effect";
import { REPO_ROOT } from "./config-invariant-helpers";

const SMOKE_SCRIPT = join(REPO_ROOT, "scripts/preview-smoke.sh");
const WORKER = "taimei-auth";
const VERSION = "00000000-0000-4000-8000-000000000000";

const CONTRACT_ENDPOINTS = ConsumerApi.groups.consumer.endpoints;
type ContractEndpoint = (typeof CONTRACT_ENDPOINTS)[keyof typeof CONTRACT_ENDPOINTS];

const CheckMembershipsPayload = Schema.fromJsonString(
  Schema.Struct({
    companyId: CompanyId,
    userIds: Schema.Array(Schema.String).check(Schema.isMaxLength(MAX_CHECKED_USER_IDS)),
  }),
);

const CONTRACT_FAKES: {
  readonly [Id in ContractEndpoint["identifier"]]: {
    readonly accepts: (request: Request) => Promise<boolean>;
    readonly answer: () => Response;
  };
} = {
  session: {
    accepts: async () => true,
    answer: () => Response.json({ _tag: "NotSignedIn" }, { status: 401 }),
  },
  checkMemberships: {
    accepts: async (request) =>
      request.headers.get("content-type") === "application/json" &&
      Option.isSome(Schema.decodeOption(CheckMembershipsPayload)(await request.text())),
    answer: () => Response.json({ _tag: "NotFound" }),
  },
};

type PublicHost =
  | { readonly kind: "defaultExport" }
  | { readonly kind: "behindAccess" }
  | { readonly kind: "contractReached"; readonly endpoint: ContractEndpoint }
  | { readonly kind: "accessBlocked" };

const ACCESS_CLIENT_ID = "smoke-client-id";

const accessLogin = () =>
  new Response(null, {
    status: 302,
    headers: { location: "https://example.cloudflareaccess.com/cdn-cgi/access/login" },
  });

const spaIndex = () =>
  new Response("<!doctype html><html></html>", { headers: { "content-type": "text/html" } });

const defaultExportAnswer = (host: PublicHost, request: Request): Response => {
  const { pathname } = new URL(request.url);
  if (
    host.kind === "behindAccess" &&
    request.headers.get("cf-access-client-id") !== ACCESS_CLIENT_ID
  ) {
    return accessLogin();
  }
  if (pathname === "/health") return Response.json({ status: "ok", version: VERSION });
  if (pathname === "/api/account/memberships") {
    return Response.json({ _tag: "Unauthorized" }, { status: 401 });
  }
  if (pathname === "/auth/") return spaIndex();
  if (host.kind === "accessBlocked") {
    return accessLogin();
  }
  return request.method === "GET" ? spaIndex() : new Response(null, { status: 405 });
};

const runSmokeAgainst = async (host: PublicHost, mode: "public" | "access" = "public") => {
  const contractRequests: string[] = [];
  const server = Bun.serve({
    port: 0,
    fetch: async (request) => {
      const { pathname } = new URL(request.url);
      if (
        host.kind !== "contractReached" ||
        request.method !== host.endpoint.method ||
        pathname !== host.endpoint.path
      ) {
        return defaultExportAnswer(host, request);
      }
      const fake = CONTRACT_FAKES[host.endpoint.identifier];
      const accepted = await fake.accepts(request);
      contractRequests.push(`${host.endpoint.identifier} ${accepted ? "accepted" : "rejected"}`);
      return accepted
        ? fake.answer()
        : Response.json({ _tag: "HttpApiSchemaError" }, { status: 400 });
    },
  });
  try {
    const child = Bun.spawn(["bash", SMOKE_SCRIPT, server.url.origin, WORKER, VERSION, mode], {
      cwd: REPO_ROOT,
      env: {
        ...process.env,
        PREVIEW_SMOKE_HEALTH_ROUNDS: "1",
        PREVIEW_SMOKE_OVERRIDE_WAIT: "0",
        ACCESS_CLIENT_ID,
        ACCESS_CLIENT_SECRET: "smoke-client-secret",
      },
      stdout: "ignore",
      stderr: "pipe",
    });
    const [stderr, exitCode] = await Promise.all([new Response(child.stderr).text(), child.exited]);
    return { exitCode, stderr, contractRequests };
  } finally {
    await server.stop(true);
  }
};

describe("deploy の後の smoke は、公開の host の契約の path が default export の応答を返すことを確かめる", () => {
  test("契約の path に default export の応答 (SPA の html と 405) が返ると、smoke は通る", async () => {
    const smoke = await runSmokeAgainst({ kind: "defaultExport" });

    expect(smoke).toEqual({ exitCode: 0, stderr: "", contractRequests: [] });
  });

  test("access の mode では、契約の path への probe も Access の service token を付けて送り、Access を通ったうえで通る", async () => {
    const smoke = await runSmokeAgainst({ kind: "behindAccess" }, "access");

    expect(smoke).toEqual({ exitCode: 0, stderr: "", contractRequests: [] });
  });

  test.each(
    Object.values(CONTRACT_ENDPOINTS),
  )("$method $path に契約が応えると、smoke は契約が受け付ける request を送り、契約に届いたと出して落ちる", async (endpoint) => {
    const smoke = await runSmokeAgainst({ kind: "contractReached", endpoint });

    expect(smoke.exitCode).toBe(1);
    expect(smoke.contractRequests).toEqual([`${endpoint.identifier} accepted`]);
    const failures = smoke.stderr
      .split("\n")
      .filter((line) => line.startsWith(`FAIL: ${endpoint.method} ${endpoint.path} -> `));
    expect(failures).toHaveLength(1);
    expect(failures.join("\n")).toContain("the consumer API contract answered on the public host");
  });

  test("Access が契約の path を 302 で止めると、smoke は default export の応答でないと出して落ちる", async () => {
    const smoke = await runSmokeAgainst({ kind: "accessBlocked" });

    expect(smoke.exitCode).toBe(1);
    expect(smoke.stderr.match(/not the default export's answer/g)).toHaveLength(2);
    expect(smoke.stderr).not.toContain("the consumer API contract answered");
  });

  test("落ちた行が示す手順の file は、repo にある", async () => {
    const smoke = await runSmokeAgainst({ kind: "accessBlocked" });
    const runbooks = [...new Set(smoke.stderr.match(/(?<=\(see )[^)]+(?=\))/g))];

    expect(runbooks.map((path) => [path, existsSync(join(REPO_ROOT, path))])).toEqual([
      ["docs/runbook/consumer-api-probe.md", true],
    ]);
  });
});
