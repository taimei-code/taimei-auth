import { describe, expect, test } from "bun:test";
import { servingVersionIds, type WorkerSettings, workerMismatches } from "../../infra/check-worker";

const HYPERDRIVE = { name: "HYPERDRIVE", type: "hyperdrive" };
const AUTH_SECRET = { name: "AUTH_SECRET", type: "secrets_store_secret" };

const expected: WorkerSettings = {
  bindings: [HYPERDRIVE, AUTH_SECRET],
  workersDev: false,
  observability: false,
};

const withBinding = (name: string, type: string) => ({
  bindings: [...expected.bindings, { name, type }],
});

describe("取り込みの前と drift の検出で、Worker の今の設定を stage の表から作った期待と比べる", () => {
  test.each<[string, Partial<WorkerSettings>, string[]]>([
    ["期待どおりなら何も報告しない", {}, []],
    [
      "定義に書き忘れた binding は取り込みの deploy で黙って消えるので、今の設定にあって期待に無い binding を報告する",
      withBinding("EXTRA", "plain_text"),
      ["EXTRA (plain_text) is live but not declared"],
    ],
    [
      "期待にあって今の設定に無い binding を報告する",
      { bindings: [HYPERDRIVE] },
      ["AUTH_SECRET (secrets_store_secret) is declared but not live"],
    ],
    [
      "名前が同じで種類が違う binding を報告する",
      { bindings: [HYPERDRIVE, { name: "AUTH_SECRET", type: "secret_text" }] },
      [
        "AUTH_SECRET (secret_text) is live but not declared",
        "AUTH_SECRET (secrets_store_secret) is declared but not live",
      ],
    ],
    [
      "workers.dev と observability の有無の違いを報告する",
      { workersDev: true, observability: true },
      ["workers.dev is true but declared false", "observability is true but declared false"],
    ],
    [
      "alchemy が足す ALCHEMY_ で始まる binding は比べない",
      withBinding("ALCHEMY_STACK_NAME", "plain_text"),
      [],
    ],
  ])("%s", (_, live, mismatches) => {
    expect(workerMismatches({ ...expected, ...live }, expected)).toEqual(mismatches);
  });
});

describe("比べるのは、今 traffic を受けている deployment の version である", () => {
  test("script の settings は 0% で上げただけの最新の version を返すので、新しい順の先頭の deployment に入っている version をすべて比べる", () => {
    const deployments = [
      { versions: [{ version_id: "gate-at-0" }, { version_id: "current-at-100" }] },
      { versions: [{ version_id: "older" }] },
    ];
    expect(servingVersionIds(deployments)).toEqual(["gate-at-0", "current-at-100"]);
  });

  test("deployment が 1 つも無い Worker は、比べる version が無いので失敗する", () => {
    expect(() => servingVersionIds([])).toThrow();
  });
});
