import { describe, expect, test } from "bun:test";
import { TESTING_PATH } from "@taimei-code/auth-client-non-production";
import { buildTestApp } from "../../src/__tests__/test-app";
import { Effect, Record } from "effect";
import { FeatureFlags, type FlagContext } from "../../src/feature-flags";
import { buildApp } from "../../src/app";
import {
  TEST_FLAG_REGISTRY,
  UNREGISTERED_FLAG,
} from "../../src/__tests__/test-feature-flag-registry";
import { type FakeFlagship as FakeFlagshipOf, fakeFlagshipWith } from "../feature-flags";
import { featureFlagRoutes } from "../routes";
import { jsonPost } from "../../src/__tests__/scenario";

const CONTEXTS: readonly FlagContext[] = [{}, { companyId: "listed" }, { companyId: "other" }];

type FakeFlagship = FakeFlagshipOf<typeof TEST_FLAG_REGISTRY>;

const fakeFlagship = (): FakeFlagship => fakeFlagshipWith(TEST_FLAG_REGISTRY);

const REGISTERED_FLAGS = Record.keys(TEST_FLAG_REGISTRY);

const evaluations = (flags: FakeFlagship, flag: string) =>
  Effect.runPromise(
    Effect.forEach(CONTEXTS, (context) =>
      FeatureFlags.use((each) => each.isOn(flag, context)),
    ).pipe(Effect.provide(flags.layer)),
  );

type Arrange = (flags: FakeFlagship, flag: (typeof REGISTERED_FLAGS)[number]) => unknown;

const ALL_ON = [true, true, true];
const ALL_OFF = [false, false, false];
const LISTED_ONLY = [false, true, false];

const SWITCHES: ReadonlyArray<readonly [string, Arrange, boolean[]]> = [
  ["切り替えない", () => {}, ALL_ON],
  [
    "事業所のリストを置いた後に off にする",
    async (flags, flag) => {
      await flags.onlyFor(flag, ["listed"]);
      await flags.off(flag);
    },
    ALL_OFF,
  ],
  ["onlyFor にする", (flags, flag) => flags.onlyFor(flag, ["listed"]), LISTED_ONLY],
  [
    "off の後に on にする",
    async (flags, flag) => {
      await flags.off(flag);
      await flags.on(flag);
    },
    ALL_ON,
  ],
  ["remove する", (flags, flag) => flags.remove(flag), ALL_OFF],
  ["binding を壊す", (flags) => flags.breakBinding(), ALL_OFF],
  ["別の偽物だけを off にする", (_, flag) => fakeFlagship().off(flag), ALL_ON],
  [
    "onlyFor、remove、off の後に既定に戻す",
    async (flags, flag) => {
      await flags.onlyFor(flag, ["listed"]);
      flags.remove(flag);
      await flags.off(flag);
      flags.reset();
    },
    ALL_ON,
  ],
  [
    "待たずに続けて off と onlyFor を送る",
    (flags, flag) => Promise.all([flags.off(flag), flags.onlyFor(flag, ["listed"])]),
    LISTED_ONLY,
  ],
];

describe("Flagship の偽物は、一覧のフラグを、本番の評価を通して Flagship のルールの順で評価する (actor なし、リストの事業所、ほかの事業所)", () => {
  test.each(SWITCHES)("%s と、評価は決まった値になる", async (_, arrange, expected) => {
    for (const flag of REGISTERED_FLAGS) {
      const flags = fakeFlagship();
      await arrange(flags, flag);
      expect([flag, await evaluations(flags, flag)]).toEqual([flag, expected]);
    }
  });
});

const appSwitching = (flags: FakeFlagship) =>
  buildTestApp((honoApp) => honoApp.route("/", featureFlagRoutes(flags)));

const statusOf = async (app: ReturnType<typeof buildApp>, body: unknown, path = "") =>
  (await app.request(`${TESTING_PATH}/feature-flags${path}`, jsonPost(body))).status;

const everyEvaluation = (flags: FakeFlagship, names: readonly string[] = REGISTERED_FLAGS) =>
  Promise.all(names.map((name) => evaluations(flags, name)));

describe("試験 API でフィーチャーフラグを切り替えると、server の評価が変わる (actor なし、リストの事業所、ほかの事業所)", () => {
  test("一覧にあるどのフラグも、全体 off、事業所だけ on、全体 on の順に送ると、そのたびに 200 を返して評価が変わる", async () => {
    for (const flag of REGISTERED_FLAGS) {
      const flags = fakeFlagship();
      const app = appSwitching(flags);
      for (const [body, expected] of [
        [{ flag, state: "off" }, ALL_OFF],
        [{ flag, state: "onlyFor", companyIds: ["listed"] }, LISTED_ONLY],
        [{ flag, state: "on" }, ALL_ON],
      ] as const) {
        expect([await statusOf(app, body), await evaluations(flags, flag)]).toEqual([
          200,
          expected,
        ]);
      }
    }
  });

  test("登録していない名前、Object の prototype にある名前、形の誤った body は、400 を返して、どの評価も変えない", async () => {
    const flags = fakeFlagship();
    const app = appSwitching(flags);
    const names = [UNREGISTERED_FLAG, ...REGISTERED_FLAGS];
    const before = await everyEvaluation(flags, names);
    const rejected = [
      { flag: UNREGISTERED_FLAG, state: "off" },
      { flag: UNREGISTERED_FLAG, state: "onlyFor", companyIds: ["listed"] },
      { flag: UNREGISTERED_FLAG, state: "on" },
      ...["__proto__", "constructor", "toString"].map((flag) => ({ flag, state: "off" })),
      { flag: "", state: "off" },
      { state: "off" },
      ...REGISTERED_FLAGS.flatMap((flag) => [
        { flag, state: "disable" },
        { flag, state: "onlyFor" },
      ]),
    ];

    const statuses = await Promise.all(rejected.map((body) => statusOf(app, body)));

    expect(statuses).toEqual(rejected.map(() => 400));
    expect(await everyEvaluation(flags, names)).toEqual(before);
  });

  test("一覧のどのフラグも全体 off にした後に既定に戻す要求を送ると、200 を返して全員 on と評価する", async () => {
    const flags = fakeFlagship();
    for (const flag of REGISTERED_FLAGS) await flags.off(flag);

    const status = await statusOf(appSwitching(flags), {}, "/reset");

    expect([status, await everyEvaluation(flags)]).toEqual([
      200,
      REGISTERED_FLAGS.map(() => ALL_ON),
    ]);
  });
});
