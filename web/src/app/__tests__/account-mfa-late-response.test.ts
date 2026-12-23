import { describe, expect, test } from "bun:test";
import { Effect } from "effect";
import { HtmlLocator } from "effect/ui/html/testing";
import { Locator } from "effect/ui/testing";

import { SIGNED_IN, whileBetterAuthAnswers } from "../../account/__tests__/better-auth-answers";
import {
  DISABLE_MFA,
  disableMfa,
  ENROLL,
  openScanStep,
  securityApi,
} from "../../account/__tests__/security-play";
import { refused } from "../../shared/__tests__/routed-spa-http-client";
import {
  ENROLLMENT_ANSWER,
  INVALID_CODE_TEXT,
  QR_STEP_TEXT,
  type OperatedPlay,
} from "../../shared/__tests__/mfa-screen";
import { arrived } from "../../shared/__tests__/held-spa-http-client";
import { ACCOUNT_PAGES } from "../account/pages";
import { runAccountAppAt } from "./account-app-play";

const SECURITY = "/account/security";
const PROFILE = "/account";

const headingOf = (name: string) => HtmlLocator.role("heading", { name });

type Operation = Readonly<{
  request: string;
  operate: (play: OperatedPlay) => Effect.Effect<void, unknown>;
  answer: () => Response;
  mfa: number | "disabled";
  label: string;
}>;

const REQUESTED_BY = { previousPage: 0, currentPage: 1 };

const answeringRebuiltPage = (
  requestedBy: keyof typeof REQUESTED_BY,
  { request, operate, answer, mfa, label }: Operation,
) => {
  const api = securityApi({ mfa });
  const held = api.hold(request);
  return whileBetterAuthAnswers(SIGNED_IN, () =>
    runAccountAppAt(
      SECURITY,
      ({ play, router }) =>
        Effect.gen(function* () {
          yield* Effect.addFinalizer(() => api.answerWaiting);
          yield* arrived;
          yield* operate(play);
          yield* router.navigate(PROFILE);
          yield* play.expect(headingOf("セキュリティ")).toBeAbsent();
          yield* router.navigate(SECURITY);
          yield* arrived;
          yield* operate(play);
          expect(held).toHaveLength(2);
          held[REQUESTED_BY[requestedBy]]?.(answer());
          yield* arrived;
          yield* play.expect(HtmlLocator.role("dialog")).toExist();
          const answered = play.expect(Locator.text(label));
          yield* requestedBy === "currentPage" ? answered.toExist() : answered.toBeAbsent();
        }),
      { pages: ACCOUNT_PAGES, spaHttpClient: api.layer },
    ),
  );
};

const ENROLLING = {
  request: ENROLL,
  operate: openScanStep,
  answer: () => Response.json(ENROLLMENT_ANSWER),
  mfa: "disabled",
  label: QR_STEP_TEXT,
} as const;

const DISABLING = {
  request: DISABLE_MFA,
  operate: disableMfa,
  answer: () => refused(400, "InvalidCode"),
  mfa: 8,
  label: INVALID_CODE_TEXT,
} as const;

describe("MFA の dialog が、作り直す前の page の応答を受けない", () => {
  test("有効化の要求の後に「戻る」「進む」でセキュリティを作り直し、新しい page で有効化を要求した後に前の page の応答が届いても、新しい dialog は QR コードの段に進まない", async () => {
    await answeringRebuiltPage("previousPage", ENROLLING);
  });

  test("同じ page で要求した有効化の応答が届くと、dialog は QR コードの段に進む", async () => {
    await answeringRebuiltPage("currentPage", ENROLLING);
  });

  test("無効化を送った後に「戻る」「進む」でセキュリティを作り直し、新しい page で無効化を送った後に前の page の失敗の応答が届いても、新しい dialog に誤りの文言は出ない", async () => {
    await answeringRebuiltPage("previousPage", DISABLING);
  });

  test("同じ page で送った無効化の失敗の応答が届くと、dialog に誤りの文言が出る", async () => {
    await answeringRebuiltPage("currentPage", DISABLING);
  });
});
