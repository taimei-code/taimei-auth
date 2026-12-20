import { describe, expect, test } from "bun:test";
import { Effect, Fiber, Layer } from "effect";
import { TestClock } from "effect/testing";

import { spaEndpointTable } from "@core/spa-contract-table";

import { CreateCompany, LoadMemberships } from "../../../company/pages/foldkit/SignUpCompany";
import {
  LoadChallengeState,
  Message as MfaChallengeMessage,
  VerifyCode,
} from "../../../mfa/pages/foldkit/MfaChallenge";
import { signInWithPasskey } from "../../../passkey/foldkit/passkey-sign-in";
import { replyingSpaHttpClient } from "../../../shared/__tests__/replying-spa-http-client";
import { SPA_RESPONSE_LIMIT, SpaHttpClient } from "../../../shared/spa-http-client";

const wire = replyingSpaHttpClient();
const { answerWith, failToConnect } = wire;

const DECLARED_FAILURE_STATUSES = new Map(
  spaEndpointTable().flatMap((endpoint) => [...endpoint.failures]),
);

const declaredFailureStatusOf = (tag: string) => {
  const status = DECLARED_FAILURE_STATUSES.get(tag);
  if (status === undefined) {
    throw new Error(`契約が宣言していない失敗: ${tag}`);
  }
  return status;
};

const VISIT = 1;

type RunnableCommand = { readonly effect: Effect.Effect<unknown, never, SpaHttpClient> };

const createCompany = () =>
  CreateCompany({ visit: VISIT, name: "テスト株式会社", orgCode: "CORPORATE" });
const loadMemberships = () => LoadMemberships({ visit: VISIT });
const loadChallengeState = () => LoadChallengeState({ visit: VISIT });

const MAPPINGS_OF_OTHER_COMMANDS: ReadonlyArray<
  readonly [string, () => RunnableCommand, Readonly<Record<string, string>>]
> = [
  [
    "最初の事業所の作成",
    createCompany,
    { AlreadyExists: "AlreadyExists", Unauthorized: "Unauthorized" },
  ],
  ["所属の一覧の取得", loadMemberships, { Unauthorized: "Unauthorized" }],
];

const runWith = <A>(command: { readonly effect: Effect.Effect<A, never, SpaHttpClient> }) => ({
  declaredFailure: (tag: string) => {
    answerWith(declaredFailureStatusOf(tag), { _tag: tag });
    return Effect.runPromise(command.effect.pipe(Effect.provide(wire.layer)));
  },
  overTheWire: () => Effect.runPromise(command.effect.pipe(Effect.provide(wire.layer))),
});

describe("画面を持つ Command は、契約が宣言した失敗を、画面が見分ける失敗か想定外の失敗に写す", () => {
  test("MFA の状態の取得は、回数の上限の失敗を受けても、失敗を区別せず 1 つの失敗になる", async () => {
    expect(await runWith(loadChallengeState()).declaredFailure("RateLimited")).toEqual(
      MfaChallengeMessage.FailedLoadChallengeState({ visit: VISIT, failure: "Unexpected" }),
    );
  });
});

describe("画面を持つ Command は、通信の失敗と応答の形の違反を、想定外の失敗に写す", () => {
  test("MFA の状態の取得で通信が失敗すると、失敗を区別せず 1 つの失敗になる", async () => {
    failToConnect();
    expect(await runWith(loadChallengeState()).overTheWire()).toEqual(
      MfaChallengeMessage.FailedLoadChallengeState({ visit: VISIT, failure: "Unexpected" }),
    );
  });

  test("MFA の状態の取得の応答が契約の形でないと、失敗を区別せず 1 つの失敗になる", async () => {
    answerWith(200, { unexpected: true });
    expect(await runWith(loadChallengeState()).overTheWire()).toEqual(
      MfaChallengeMessage.FailedLoadChallengeState({ visit: VISIT, failure: "Unexpected" }),
    );
  });
});

describe("ほかの Command も、契約が宣言した失敗を、変える前と同じ失敗に写す", () => {
  for (const [label, command, outcomes] of MAPPINGS_OF_OTHER_COMMANDS) {
    for (const [declared, expected] of Object.entries(outcomes)) {
      test(`${label}が ${declared} の失敗を受けると、${expected} の失敗になる`, async () => {
        expect(await runWith(command()).declaredFailure(declared)).toMatchObject({
          failure: expected,
        });
      });
    }
  }
});

const TIMING_OUT_COMMANDS: ReadonlyArray<readonly [string, () => RunnableCommand]> = [
  ["最初の事業所の作成", createCompany],
  ["所属の一覧の取得", loadMemberships],
  ["MFA チャレンジの状態の取得", loadChallengeState],
  [
    "MFA チャレンジのコードの確認",
    () => VerifyCode({ visit: VISIT, code: "123456", kind: "totp" }),
  ],
  [
    "パスキーでのログイン",
    () => ({
      effect: Effect.gen(function* () {
        const client = yield* SpaHttpClient;
        return yield* signInWithPasskey(client, "https://app.example.com/");
      }),
    }),
  ],
];

const afterTheLimit = (command: RunnableCommand) =>
  Effect.runPromise(
    Effect.forkChild(command.effect).pipe(
      Effect.tap(() => TestClock.adjust(SPA_RESPONSE_LIMIT)),
      Effect.flatMap(Fiber.join),
      Effect.provide(Layer.merge(wire.layer, TestClock.layer())),
    ),
  );

describe("画面を持つ Command は、応答が上限の時間までに返らないと、時間切れの失敗に写す", () => {
  for (const [label, command] of TIMING_OUT_COMMANDS) {
    test(`${label}の要求に応答が返らないと、時間切れの失敗になる`, async () => {
      wire.neverAnswer();
      expect(await afterTheLimit(command())).toMatchObject({ failure: "TimedOut" });
    });
  }
});
