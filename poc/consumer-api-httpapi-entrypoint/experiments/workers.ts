import { SERVED_BY_HEADER, SIGNED_IN_COOKIE } from "../src/fixtures";

const root = new URL("..", import.meta.url).pathname;
const wrangler = new URL("../../../node_modules/.bin/wrangler", import.meta.url).pathname;

const AUTH_PORT = 8791;
const CONSUMER_PORT = 8792;
const authPublic = `http://127.0.0.1:${AUTH_PORT}`;
const consumer = `http://127.0.0.1:${CONSUMER_PORT}`;

const dev = (config: string, port: number, inspectorPort: number) =>
  Bun.spawn(
    [
      wrangler,
      "dev",
      "-c",
      config,
      "--port",
      String(port),
      "--ip",
      "127.0.0.1",
      "--inspector-port",
      String(inspectorPort),
      "--persist-to",
      `${root}out/state-${port}`,
    ],
    {
      cwd: root,
      stdout: Bun.file(`${root}out/${config}.log`),
      stderr: Bun.file(`${root}out/${config}.err.log`),
      env: { ...process.env, CI: "1" },
    },
  );

const untilUp = async (url: string) => {
  for (let attempt = 0; attempt < 120; attempt++) {
    const up = await fetch(url).then(
      () => true,
      () => false,
    );
    if (up) return;
    await Bun.sleep(500);
  }
  throw new Error(`起動しない: ${url}`);
};

const untilBound = async () => {
  for (let attempt = 0; attempt < 60; attempt++) {
    const raw = await fetch(`${consumer}/raw`).then(
      (response) => response.json() as Promise<{ servedBy: string | null }>,
      () => ({ servedBy: null }),
    );
    if (raw.servedBy !== null) return;
    await Bun.sleep(500);
  }
  throw new Error("binding がつながらない");
};

const publicProbes: ReadonlyArray<{ readonly label: string; readonly request: Request }> = [
  {
    label: "GET 契約の path (signed-in の cookie)",
    request: new Request(`${authPublic}/consumer-api/session`, {
      headers: { cookie: SIGNED_IN_COOKIE },
    }),
  },
  {
    label: "POST 契約の path",
    request: new Request(`${authPublic}/consumer-api/check-memberships`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ companyId: `cmp_${"a".repeat(24)}`, userIds: ["user-1"] }),
    }),
  },
  {
    label: "path の先頭に entrypoint の名前",
    request: new Request(`${authPublic}/ConsumerEntrypoint/consumer-api/session`),
  },
  {
    label: "query に entrypoint の名前",
    request: new Request(`${authPublic}/consumer-api/session?entrypoint=ConsumerEntrypoint`),
  },
  ...["cf-worker-entrypoint", "x-entrypoint", "cf-entrypoint", "mf-entrypoint"].map((header) => ({
    label: `header ${header} に entrypoint の名前`,
    request: new Request(`${authPublic}/consumer-api/session`, {
      headers: { [header]: "ConsumerEntrypoint", cookie: SIGNED_IN_COOKIE },
    }),
  })),
  {
    label: "Host を binding の origin に偽る",
    request: new Request(`${authPublic}/consumer-api/session`, {
      headers: { host: "taimei-auth", cookie: SIGNED_IN_COOKIE },
    }),
  },
];

const probeNames = [
  "signed-in",
  "no-cookie",
  "other-cookie",
  "cookie-one-byte-off",
  "membership-active",
  "membership-deleted",
  "membership-not-found",
  "fault-defect",
  "fault-slow",
  "fault-bad-body",
  "fault-missing-route",
  "fault-redirect",
];

const auth = dev("wrangler.auth.jsonc", AUTH_PORT, 9331);
const app = dev("wrangler.consumer.jsonc", CONSUMER_PORT, 9332);
const failures: Array<string> = [];

try {
  await untilUp(authPublic);
  await untilUp(`${consumer}/raw`);
  await untilBound();

  console.log("## M1a 公開の port への probe");
  for (const { label, request } of publicProbes) {
    const response = await fetch(request);
    const servedBy = response.headers.get(SERVED_BY_HEADER);
    console.log(JSON.stringify({ label, status: response.status, servedBy }));
    if (servedBy !== "default-export") failures.push(`公開の port: ${label} → ${servedBy}`);
  }

  console.log("## M1a 対照 (binding 経由)");
  for (const [label, query, expected] of [
    ["entrypoint を指す binding", "", "named-entrypoint"],
    ["entrypoint を指さない binding", "?binding=default", "default-export"],
  ] as const) {
    const raw = await fetch(`${consumer}/raw${query}`).then((response) => response.json());
    console.log(JSON.stringify({ label, ...(raw as object) }));
    if ((raw as { servedBy: string }).servedBy !== expected) failures.push(`対照: ${label}`);
  }

  console.log("## M2・M3 consumer の Worker から binding の fetch で");
  for (const name of probeNames) {
    const outcome = await fetch(`${consumer}/probe/${name}`).then((response) => response.json());
    console.log(JSON.stringify({ probe: name, ...(outcome as object) }));
  }

  console.log("## M3 補足");
  for (const [label, path] of [
    ["redirect を follow にした時", "/probe/fault-redirect?redirect=follow"],
    ["baseUrl を渡さない時", "/probe/signed-in?origin=none"],
    ["entrypoint を指さない binding で契約を呼ぶ", "/probe/signed-in?binding=default"],
  ] as const) {
    const outcome = await fetch(`${consumer}${path}`).then((response) => response.json());
    console.log(JSON.stringify({ label, ...(outcome as object) }));
  }
} finally {
  auth.kill();
  app.kill();
}

if (failures.length > 0) {
  console.error(failures.join("\n"));
  process.exit(1);
}
