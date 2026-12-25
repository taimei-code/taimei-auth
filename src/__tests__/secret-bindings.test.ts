import { afterEach, describe, expect, test } from "bun:test";
import {
  resolveSecretBindings,
  resolvingSecretsOnce,
  SECRET_BINDING_NAMES,
} from "../secret-bindings";

const secretStoreBinding = (value: string) => ({ get: async () => value });

const savedEnv = { ...process.env };

const envValue = (name: string) => process.env[name];

afterEach(() => {
  for (const name of Object.keys(process.env)) {
    if (!(name in savedEnv)) delete process.env[name];
  }
  Object.assign(process.env, savedEnv);
});

describe("Secrets Store の binding は、最初の request の前に process.env の値になる", () => {
  test("binding にする secret は、本番の Worker が持つ 7 つ", () => {
    expect([...SECRET_BINDING_NAMES]).toEqual([
      "AUTH_SECRET",
      "AUTH_RESEND_KEY",
      "MFA_TOTP_ENCRYPTION_KEYS",
      "AUTH_GITHUB_ID",
      "AUTH_GITHUB_SECRET",
      "BLOB_READ_WRITE_TOKEN",
      "SENTRY_DSN",
    ]);
  });

  test.each([
    [
      "get を持つ binding は、get の値",
      "AUTH_SECRET",
      secretStoreBinding("from-secrets-store"),
      "from-secrets-store",
    ],
    [
      "文字列の binding (Sentry が読む前に写る)",
      "SENTRY_DSN",
      "https://a@b.example/1",
      "https://a@b.example/1",
    ],
  ])("一覧にある名前の%sが process.env に入る", async (_, name, binding, value) => {
    delete process.env[name];

    await resolveSecretBindings({ [name]: binding });

    expect(envValue(name)).toBe(value);
  });

  test("文字列の binding (wrangler secret put の secret) が process.env に既にある時も、値は変えない", async () => {
    process.env.AUTH_SECRET = "plain-secret";

    await resolveSecretBindings({ AUTH_SECRET: "plain-secret" });

    expect(envValue("AUTH_SECRET")).toBe("plain-secret");
  });

  test("一覧に無い名前の get を持つ値 (Durable Object の namespace など) は呼ばない", async () => {
    let calls = 0;
    const namespace = {
      get: async () => {
        calls += 1;
        return "stub";
      },
    };

    await resolveSecretBindings({ KV_STORE: namespace });

    expect(calls).toBe(0);
    expect(envValue("KV_STORE")).toBeUndefined();
  });
});

describe("secret を解いてから中の handler を呼ぶ (Sentry の options は中の handler が呼ばれる時に DSN を読む)", () => {
  const request = new Request("https://auth.example.com/health");
  const answering = (name: string) => ({ fetch: async () => new Response(envValue(name)) });

  test("中の handler が呼ばれる時には、一覧の secret が process.env にある", async () => {
    delete process.env.SENTRY_DSN;
    const handler = resolvingSecretsOnce()(answering("SENTRY_DSN"));

    const response = await handler.fetch(
      request,
      { SENTRY_DSN: secretStoreBinding("https://public@example.com/3") },
      {},
    );

    expect(await response.text()).toBe("https://public@example.com/3");
  });

  test("解決に失敗した request の次の request で、解決をやり直してから中の handler を呼ぶ", async () => {
    delete process.env.AUTH_SECRET;
    let attempts = 0;
    const flaky = {
      get: async () => {
        attempts += 1;
        if (attempts === 1) throw new Error("secrets store unavailable");
        return "resolved-on-retry";
      },
    };
    const handler = resolvingSecretsOnce()(answering("AUTH_SECRET"));

    await expect(handler.fetch(request, { AUTH_SECRET: flaky }, {})).rejects.toThrow();
    const response = await handler.fetch(request, { AUTH_SECRET: flaky }, {});

    expect(await response.text()).toBe("resolved-on-retry");
  });

  test("同じ resolvingSecretsOnce で包んだ 2 つの handler は、secret を isolate で 1 回だけ解く (片方の初回で解き直すと、boot の時に読んだ secret と食い違う)", async () => {
    let reads = 0;
    const counted = {
      get: async () => {
        reads += 1;
        return `read-${reads}`;
      },
    };
    const resolving = resolvingSecretsOnce();
    const publicRoutes = resolving(answering("AUTH_SECRET"));
    const consumerApi = resolving(answering("AUTH_SECRET"));

    const first = await publicRoutes.fetch(request, { AUTH_SECRET: counted }, {});
    const second = await consumerApi.fetch(request, { AUTH_SECRET: counted }, {});

    expect([await first.text(), await second.text(), reads]).toEqual(["read-1", "read-1", 1]);
  });
});
