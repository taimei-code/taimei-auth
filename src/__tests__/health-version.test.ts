import { expect, test } from "bun:test";
import { setEnv } from "./live-runner";
import { buildTestApp } from "./test-app";

test.each([
  ["CF_VERSION_ID 未設定 (Bun) は null", undefined, null],
  [
    "CF_VERSION_ID があればその値",
    "11111111-2222-3333-4444-555555555555",
    "11111111-2222-3333-4444-555555555555",
  ],
])(
  "/health の version (deploy の smoke が version override の反映をこの値で照合する) は、%s",
  async (_, env, version) => {
    using _env = setEnv({ CF_VERSION_ID: env });

    const res = await buildTestApp().request("http://localhost/health");

    expect((await res.json<{ version: unknown }>()).version).toBe(version);
  },
);
