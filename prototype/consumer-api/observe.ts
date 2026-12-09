import { ConsumerApi } from "@taimei-code/auth-client/consumer-api";
import { createTestingClient, DEV_HOME_PATH } from "@taimei-code/auth-client-non-production";
import { Effect } from "effect";
import { FetchHttpClient } from "effect/http";
import { HttpApiClient } from "effect/http-api";

const repo = new URL("../..", import.meta.url).pathname;
const here = new URL(".", import.meta.url).pathname;
const AUTH = "http://localhost:3110";
const PROBE = "http://127.0.0.1:8793";

const auth = Bun.spawn(["bash", "e2e/start-server.sh"], {
  cwd: repo,
  stdout: Bun.file(`${here}out/auth.log`),
  stderr: Bun.file(`${here}out/auth.err.log`),
});
const probe = Bun.spawn(
  [
    `${repo}node_modules/.bin/wrangler`,
    "dev",
    "-c",
    "wrangler.probe.jsonc",
    "--port",
    "8793",
    "--ip",
    "127.0.0.1",
    "--inspector-port",
    "9333",
    "--persist-to",
    `${here}out/probe-state`,
  ],
  {
    cwd: here,
    stdout: Bun.file(`${here}out/probe.log`),
    stderr: Bun.file(`${here}out/probe.err.log`),
    env: { ...process.env, CI: "1" },
  },
);

const until = async (label: string, ready: () => Promise<boolean>) => {
  for (let attempt = 0; attempt < 360; attempt++) {
    if (await ready().catch(() => false)) return;
    await Bun.sleep(500);
  }
  throw new Error(`待ち切れ: ${label}`);
};

const viaBinding = async (path: string, cookie?: string) =>
  fetch(`${PROBE}${path}`, { headers: cookie ? { "x-probe-cookie": cookie } : {} }).then(
    (response) => response.json() as Promise<Record<string, unknown>>,
  );

const sessionCookieOf = async (loginUrl: string) => {
  const response = await fetch(loginUrl, { redirect: "manual" });
  const cookie = response.headers
    .getSetCookie()
    .map((line) => line.split(";")[0] ?? "")
    .find((pair) => pair.includes("session_token="));
  if (!cookie) throw new Error(`session の cookie が無い (status ${response.status})`);
  return cookie;
};

const overHttp = <A, E extends { readonly _tag: string }>(
  ask: (client: HttpApiClient.ForApi<typeof ConsumerApi>) => Effect.Effect<A, E>,
) =>
  HttpApiClient.make(ConsumerApi, { baseUrl: AUTH }).pipe(
    Effect.flatMap(ask),
    Effect.map((value) => ({ outcome: "success", value })),
    Effect.catch((error) => Effect.succeed({ outcome: "failure", tag: error._tag })),
    Effect.provide(FetchHttpClient.layer),
    Effect.runPromise,
  );

const show = (label: string, value: unknown) => console.log(JSON.stringify({ label, value }));

try {
  await until("auth の起動", () => fetch(`${AUTH}/health`).then((response) => response.ok));
  await until("probe の起動", () => fetch(`${PROBE}/none`).then(() => true));
  await until("binding の接続", async () => {
    const seen = await viaBinding("/session");
    return seen.tag === "NotSignedIn";
  });

  const user = await createTestingClient(AUTH).createSignedInUser({
    companies: [{ role: "OWNER" }],
    returnTo: `${AUTH}${DEV_HOME_PATH}`,
  });
  const cookie = await sessionCookieOf(user.loginUrl);
  const [companyId = ""] = user.companyIds;

  console.log("## 名前付き entrypoint (binding 経由、本物の better-auth と DB)");
  show("本物の session の cookie", await viaBinding("/session", cookie));
  show("Cookie なし", await viaBinding("/session"));
  show("署名を 1 文字変えた cookie", await viaBinding("/session", `${cookie.slice(0, -1)}x`));
  show(
    "checkMemberships: 作った事業所と、所属する人・しない人",
    await viaBinding(`/memberships?companyId=${companyId}&userId=${user.userId}&userId=nobody`),
  );
  show(
    "checkMemberships: 記録の無い事業所",
    await viaBinding(`/memberships?companyId=cmp_${"x".repeat(24)}`),
  );

  console.log("## 本番以外の入口の HTTP (同じ契約、URL への fetch)");
  show(
    "本物の session の cookie",
    await overHttp((client) => client.consumer.session({ headers: { cookie } })),
  );
  show("Cookie なし", await overHttp((client) => client.consumer.session({ headers: {} })));

  console.log("## 対照: 作った利用者");
  show("testing API", { userId: user.userId, email: user.email, companyIds: user.companyIds });
} finally {
  probe.kill();
  auth.kill();
  Bun.spawnSync(["pkill", "-f", "testing/wrangler.jsonc"]);
}
