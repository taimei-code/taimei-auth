import { describe, expect, test } from "bun:test";
import { SECRET_BINDING_NAMES } from "../secret-bindings";
import {
  DURABLE_OBJECT_BINDINGS,
  expectedBindings,
  parseAccountId,
  parseDeployMode,
  parseStage,
  STAGES,
  STATE_STORE_WORKER_NAME,
  WORKER_RUNTIME,
} from "../../infra/stages";
import { ALLOWED_REDIRECT_HOST_PATTERNS } from "../../testing/redirect-hosts";
import { decodeJsonc, UnknownRecord } from "./config-invariant-helpers";
import { readRepoFile } from "./source-scan";

const production = decodeJsonc(UnknownRecord, readRepoFile("wrangler.jsonc"));

const bindingsOfType = (type: string) =>
  expectedBindings("production").filter((binding) => binding.type === type);

describe("IaC の stage の表は、本番の wrangler.jsonc とずれない", () => {
  test("stage は staging と production で、production は今の本番の Worker と Hyperdrive を名前で指し (作り直さずに取り込む)、custom domain で配る。staging は workers.dev を Access の後ろで配る", () => {
    expect(Object.keys(STAGES)).toEqual(["staging", "production"]);
    expect(STAGES.production).toMatchObject({
      workerName: "taimei-auth",
      hyperdriveName: "taimei-auth-prod",
      servedAt: { kind: "customDomain", domain: "auth.taimei-code.com" },
    });
    expect(STAGES.staging.servedAt).toEqual({ kind: "workersDevBehindAccess" });
    expect<unknown>(STAGES.staging.workerName).not.toBe(production.name);
  });

  test("production の vars は wrangler.jsonc の vars と key も値も同じ (local の開発と本番の定義がずれない)", () => {
    expect(production.vars).toEqual({ ...STAGES.production.vars });
  });

  test("production は Worker が解く secret をすべて持ち、どれも Secrets Store の binding で期待する", () => {
    expect([...STAGES.production.secrets]).toEqual([...SECRET_BINDING_NAMES]);
    expect(bindingsOfType("secrets_store_secret").map(({ name }) => name)).toEqual([
      ...SECRET_BINDING_NAMES,
    ]);
  });

  test("Durable Object の binding は wrangler.jsonc と同じ (alchemy は binding を外すとデータごと namespace を消し、plan には update としか出さない)", () => {
    expect(production.durable_objects).toEqual({
      bindings: Object.entries(DURABLE_OBJECT_BINDINGS).map(([name, className]) => ({
        name,
        class_name: className,
      })),
    });
  });

  test("Flagship の binding は IaC の表と同じ名前だけを持ち、app_id を持たない (app は alchemy が作り、wrangler の設定は app を指さない)", () => {
    expect(production.flagship).toEqual(
      bindingsOfType("flagship").map(({ name }) => ({ binding: name })),
    );
  });

  test("互換の日付と flag、assets の配り方は wrangler.jsonc と同じ (本番の日付を上げた時に staging だけ古いまま動かない)", () => {
    expect(production).toMatchObject({
      compatibility_date: WORKER_RUNTIME.compatibility.date,
      compatibility_flags: [...WORKER_RUNTIME.compatibility.flags],
      assets: {
        run_worker_first: WORKER_RUNTIME.assets.runWorkerFirst,
        not_found_handling: WORKER_RUNTIME.assets.notFoundHandling,
      },
    });
  });

  test("staging の auth と app の host は、本番以外の redirect 先に許される", () => {
    const { AUTH_SERVICE_URL, AUTH_TRUSTED_ORIGINS } = STAGES.staging.vars;
    const hosts = [AUTH_SERVICE_URL, ...AUTH_TRUSTED_ORIGINS.split(",")].map(
      (url) => new URL(url).host,
    );
    const refused = hosts.filter(
      (host) =>
        !Object.values(ALLOWED_REDIRECT_HOST_PATTERNS).some((pattern) => pattern.test(host)),
    );

    expect(refused).toEqual([]);
  });
});

describe("IaC の CLI の入力は、表に無い値で何も作らずに止まる", () => {
  test.each([
    [
      "stage",
      (value: string | undefined) => parseStage(value ?? ""),
      ["Production", "", "Staging"],
    ],
    ["deploy の方式", parseDeployMode, [undefined, "", "canary", "FULL", "adopt"]],
    [
      "アカウントの ID (Access の開発者の policy をどのアカウントのメンバーにも絞れない)",
      parseAccountId,
      [undefined, ""],
    ],
  ])("%s は、表に無い値や空の値で失敗する", (_, parse, values) => {
    for (const value of values) expect(() => parse(value)).toThrow();
  });

  test.each([
    [parseStage, "staging"],
    [parseStage, "production"],
    [parseDeployMode, "gate"],
    [parseDeployMode, "full"],
    [parseAccountId, "0123456789abcdef0123456789abcdef"],
  ])("%p は %s を渡した値のまま通す", (parse, value) => {
    expect<string>(parse(value)).toBe(value);
  });
});

test("state の置き場の Worker 名は、alchemy beta.84 が name の taimei-auth から作った名前のままにする (変えると既存の state を見失い、全資源を作り直そうとする)", () => {
  expect(STATE_STORE_WORKER_NAME).toBe("alchemy-state-store-taimei-auth");
});
