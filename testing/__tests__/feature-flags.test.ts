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

describe.each(
  REGISTERED_FLAGS,
)("Flagship の偽物は、一覧のフラグ %s を、本番の評価を通して Flagship のルールの順で評価する (actor なし、リストの事業所、ほかの事業所)", (flag) => {
  test("off にすると、事業所のリストがあっても全員 off", async () => {
    const flags = fakeFlagship();
    await flags.onlyFor(flag, ["listed"]);
    await flags.off(flag);
    expect(await evaluations(flags, flag)).toEqual([false, false, false]);
  });

  test("onlyFor にすると、リストの事業所だけが on で、actor なしは off", async () => {
    const flags = fakeFlagship();
    await flags.onlyFor(flag, ["listed"]);
    expect(await evaluations(flags, flag)).toEqual([false, true, false]);
  });

  test("on にすると、actor の有無に関係なく on", async () => {
    const flags = fakeFlagship();
    await flags.off(flag);
    await flags.on(flag);
    expect(await evaluations(flags, flag)).toEqual([true, true, true]);
  });

  test("切り替えていない flag は、全体 on として評価する", async () => {
    expect(await evaluations(fakeFlagship(), flag)).toEqual([true, true, true]);
  });

  test("remove した flag と、binding が失敗する時は、全員 off", async () => {
    const removed = fakeFlagship();
    removed.remove(flag);
    const broken = fakeFlagship();
    broken.breakBinding();
    expect([await evaluations(removed, flag), await evaluations(broken, flag)]).toEqual([
      [false, false, false],
      [false, false, false],
    ]);
  });

  test("前の偽物で全体 off にした後に作り直した偽物は、全員 on と評価する", async () => {
    await fakeFlagship().off(flag);

    expect(await evaluations(fakeFlagship(), flag)).toEqual([true, true, true]);
  });

  test("既定に戻すと、全体 off と事業所だけ on の切り替えと flag を無くしたことが消え、全員 on と評価する", async () => {
    const flags = fakeFlagship();
    await flags.onlyFor(flag, ["listed"]);
    flags.remove(flag);
    await flags.off(flag);

    flags.reset();

    expect(await evaluations(flags, flag)).toEqual([true, true, true]);
  });

  test("待たずに続けて全体 off と事業所だけ on を送ると、後に送った事業所だけ on で評価する", async () => {
    const flags = fakeFlagship();

    await Promise.all([flags.off(flag), flags.onlyFor(flag, ["listed"])]);

    expect(await evaluations(flags, flag)).toEqual([false, true, false]);
  });
});

describe("Flagship の偽物の切り替えは、一覧に登録した名前だけを受ける", () => {
  test("登録していない名前は、全体 on、全体 off、事業所だけ on、flag を無くす関数に渡せない (typecheck が固定する)", () => {
    const flags = fakeFlagship();
    const switchUnregisteredFlag = () => [
      // @ts-expect-error
      flags.on(UNREGISTERED_FLAG),
      // @ts-expect-error
      flags.off(UNREGISTERED_FLAG),
      // @ts-expect-error
      flags.onlyFor(UNREGISTERED_FLAG, ["listed"]),
      // @ts-expect-error
      flags.remove(UNREGISTERED_FLAG),
    ];
    expect(switchUnregisteredFlag).toBeFunction();
  });
});

describe("試験 API でフィーチャーフラグを切り替えると、server の評価が変わる (actor なし、リストの事業所、ほかの事業所)", () => {
  const appSwitching = (flags: FakeFlagship) =>
    buildTestApp((honoApp) => honoApp.route("/", featureFlagRoutes(flags)));

  const statusOf = async (app: ReturnType<typeof buildApp>, body: unknown) =>
    (
      await app.request(`${TESTING_PATH}/feature-flags`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      })
    ).status;

  const statusesOf = (app: ReturnType<typeof buildApp>, bodies: readonly unknown[]) =>
    Promise.all(bodies.map((body) => statusOf(app, body)));

  const everyEvaluation = (flags: FakeFlagship, names: readonly string[]) =>
    Promise.all(names.map((name) => evaluations(flags, name)));

  test("一覧にあるどのフラグも、全体 off、事業所だけ on、全体 on の順に送ると、そのたびに 200 を返して評価が変わる", async () => {
    const results = [];
    for (const flag of REGISTERED_FLAGS) {
      const flags = fakeFlagship();
      const app = appSwitching(flags);
      for (const body of [
        { flag, state: "off" },
        { flag, state: "onlyFor", companyIds: ["listed"] },
        { flag, state: "on" },
      ]) {
        results.push([await statusOf(app, body), await evaluations(flags, flag)]);
      }
    }

    expect(results).toEqual(
      REGISTERED_FLAGS.flatMap(() => [
        [200, [false, false, false]],
        [200, [false, true, false]],
        [200, [true, true, true]],
      ]),
    );
  });

  test("登録していない名前は、全体 off、事業所だけ on、全体 on のどれで送っても 400 を返す", async () => {
    const app = appSwitching(fakeFlagship());

    const statuses = await statusesOf(app, [
      { flag: UNREGISTERED_FLAG, state: "off" },
      { flag: UNREGISTERED_FLAG, state: "onlyFor", companyIds: ["listed"] },
      { flag: UNREGISTERED_FLAG, state: "on" },
    ]);

    expect(statuses).toEqual([400, 400, 400]);
  });

  test("登録していない名前を送っても、その名前と一覧のフラグの評価は送る前と同じ", async () => {
    const flags = fakeFlagship();
    const app = appSwitching(flags);
    const names = [UNREGISTERED_FLAG, ...REGISTERED_FLAGS];
    const before = await everyEvaluation(flags, names);

    await statusesOf(app, [
      { flag: UNREGISTERED_FLAG, state: "off" },
      { flag: UNREGISTERED_FLAG, state: "onlyFor", companyIds: ["listed"] },
    ]);

    expect(await everyEvaluation(flags, names)).toEqual(before);
  });

  test("Object の prototype にある名前を送っても 400 を返す", async () => {
    const app = appSwitching(fakeFlagship());

    const statuses = await statusesOf(
      app,
      ["__proto__", "constructor", "toString"].map((flag) => ({ flag, state: "off" })),
    );

    expect(statuses).toEqual([400, 400, 400]);
  });

  test("名前が空か無い、state が未知、事業所だけ on に事業所の一覧が無い body は、400 を返して一覧のフラグの評価を変えない", async () => {
    const flags = fakeFlagship();
    const app = appSwitching(flags);
    const before = await everyEvaluation(flags, REGISTERED_FLAGS);
    const malformed = [
      { flag: "", state: "off" },
      { state: "off" },
      ...REGISTERED_FLAGS.flatMap((flag) => [
        { flag, state: "disable" },
        { flag, state: "onlyFor" },
      ]),
    ];

    const statuses = await statusesOf(app, malformed);

    expect([statuses, await everyEvaluation(flags, REGISTERED_FLAGS)]).toEqual([
      malformed.map(() => 400),
      before,
    ]);
  });
});

describe("試験 API で flag を既定に戻すと、切り替えが消える", () => {
  test("一覧のどのフラグも全体 off にした後に既定に戻す要求を送ると、200 を返して全員 on と評価する", async () => {
    const flags = fakeFlagship();
    const app = buildTestApp((honoApp) => honoApp.route("/", featureFlagRoutes(flags)));
    for (const flag of REGISTERED_FLAGS) await flags.off(flag);

    const res = await app.request(`${TESTING_PATH}/feature-flags/reset`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{}",
    });

    expect([
      res.status,
      await Promise.all(REGISTERED_FLAGS.map((flag) => evaluations(flags, flag))),
    ]).toEqual([200, REGISTERED_FLAGS.map(() => [true, true, true])]);
  });
});
