import { SERVED_BY_HEADER, SIGNED_IN_COOKIE } from "../src/fixtures";

export const publicProbesOf = (
  authPublic: string,
): ReadonlyArray<{ readonly label: string; readonly request: Request }> => [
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

export const probeNames = [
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

export const probePublicEntrance = async (authPublic: string): Promise<ReadonlyArray<string>> => {
  const failures: Array<string> = [];
  let reachedDefaultExport = 0;
  for (const { label, request } of publicProbesOf(authPublic)) {
    const response = await fetch(request);
    const servedBy = response.headers.get(SERVED_BY_HEADER);
    console.log(JSON.stringify({ label, status: response.status, servedBy }));
    if (servedBy === "named-entrypoint") failures.push(`${authPublic}: ${label} → ${servedBy}`);
    if (servedBy === "default-export") reachedDefaultExport += 1;
  }
  if (reachedDefaultExport === 0) failures.push(`${authPublic}: default export に 1 度も届かない`);
  return failures;
};

export const probeThroughConsumer = async (consumer: string): Promise<ReadonlyArray<string>> => {
  const failures: Array<string> = [];
  console.log("## 対照 (binding 経由)");
  for (const [label, query, expected] of [
    ["entrypoint を指す binding", "", "named-entrypoint"],
    ["entrypoint を指さない binding", "?binding=default", "default-export"],
  ] as const) {
    const raw = await fetch(`${consumer}/raw${query}`).then((response) => response.json());
    console.log(JSON.stringify({ label, ...(raw as object) }));
    if ((raw as { servedBy: string }).servedBy !== expected) failures.push(`対照: ${label}`);
  }
  console.log("## consumer の Worker から binding の fetch で");
  for (const name of probeNames) {
    const outcome = await fetch(`${consumer}/probe/${name}`).then((response) => response.json());
    console.log(JSON.stringify({ probe: name, ...(outcome as object) }));
  }
  console.log("## 補足");
  for (const [label, path] of [
    ["redirect を follow にした時", "/probe/fault-redirect?redirect=follow"],
    ["baseUrl を渡さない時", "/probe/signed-in?origin=none"],
    ["entrypoint を指さない binding で契約を呼ぶ", "/probe/signed-in?binding=default"],
  ] as const) {
    const outcome = await fetch(`${consumer}${path}`).then((response) => response.json());
    console.log(JSON.stringify({ label, ...(outcome as object) }));
  }
  return failures;
};
