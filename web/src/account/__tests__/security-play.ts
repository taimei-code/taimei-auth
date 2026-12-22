import { Effect, Layer } from "effect";
import { HtmlLocator } from "effect/ui/html/testing";
import { Locator } from "effect/ui/testing";

import {
  CODE_INPUT,
  DISABLE,
  ENABLE,
  ENROLLMENT_ANSWER,
  SUBMIT_DISABLE,
  submitCode,
  type OperatedPlay,
} from "../../shared/__tests__/mfa-screen";
import { REGISTRATION_OPTIONS } from "../../shared/__tests__/passkey-browser";
import { runOnTestHost } from "../../shared/__tests__/effect-ui-runners";
import { arrived } from "../../shared/__tests__/held-spa-http-client";
import { fetchStub, spaHttpClientOver } from "../../shared/__tests__/replying-spa-http-client";
import { SecurityPage } from "../page-contracts";
import { Security } from "../pages/Security";
import { openPage } from "./open-page";

export const PASSKEY_ANSWER = {
  id: "passkey-1",
  created_at: "2026-03-04T12:00:00.000Z",
  last_used_at: null,
  provider_name: null,
};

export const STATUS = "GET /api/account/mfa";
export const LIST = "GET /api/account/passkeys";
export const ENROLL = "POST /api/account/mfa/enroll";
export const ACTIVATE = "POST /api/account/mfa/activate";
export const DISABLE_MFA = "POST /api/account/mfa/disable";
export const REGISTER = "POST /api/account/passkeys";
export const REGISTRATION_OPTIONS_PATH = "POST /api/account/passkeys/registration-options";
export const DELETE = `POST /api/account/passkeys/${PASSKEY_ANSWER.id}/delete`;

export const refused = (status: number, tag: string) => Response.json({ _tag: tag }, { status });

export const statusAnswer = (remaining: number | "disabled") =>
  Response.json(
    remaining === "disabled"
      ? { enabled: false, recovery_codes_remaining: 0 }
      : { enabled: true, recovery_codes_remaining: remaining },
  );

type Initial = Readonly<{
  mfa?: number | "disabled";
  passkeys?: ReadonlyArray<typeof PASSKEY_ANSWER>;
}>;

export const securityApi = ({ mfa = "disabled", passkeys = [] }: Initial = {}) => {
  const sent: Array<Readonly<{ request: string; body: string }>> = [];
  const waiting: Array<(response: Response) => void> = [];
  const answers = new Map<string, () => Response | Promise<Response>>([
    [STATUS, () => statusAnswer(mfa)],
    [LIST, () => Response.json({ passkeys })],
    [ENROLL, () => Response.json(ENROLLMENT_ANSWER)],
    [ACTIVATE, () => Response.json({ ok: true })],
    [DISABLE_MFA, () => Response.json({ ok: true })],
    [REGISTRATION_OPTIONS_PATH, () => Response.json(REGISTRATION_OPTIONS)],
    [REGISTER, () => Response.json({ ok: true })],
    [DELETE, () => Response.json({ ok: true })],
  ]);
  const layer = spaHttpClientOver(
    fetchStub(async (input, init) => {
      const { pathname } = new URL(input instanceof Request ? input.url : input);
      const request = `${init?.method ?? "GET"} ${pathname}`;
      sent.push({ request, body: await new Response(init?.body).text() });
      return answers.get(request)?.() ?? new Response(null, { status: 404 });
    }),
  );
  return {
    layer,
    countOf: (request: string) => sent.filter((each) => each.request === request).length,
    bodyOf: (request: string): unknown =>
      JSON.parse(sent.find((each) => each.request === request)?.body ?? "null"),
    answerWith: (request: string, answer: () => Response) => {
      answers.set(request, answer);
    },
    hold: (request: string) => {
      const held: Array<(response: Response) => void> = [];
      answers.set(
        request,
        () =>
          new Promise<Response>((resolve) => {
            held.push(resolve);
            waiting.push(resolve);
          }),
      );
      return held;
    },
    answerWaiting: Effect.sync(() => {
      for (const answer of waiting) {
        answer(new Response(null, { status: 500 }));
      }
    }),
  };
};

export type SecurityApi = ReturnType<typeof securityApi>;

const openSecurity = (api: SecurityApi) =>
  Effect.gen(function* () {
    const opened = yield* openPage(
      SecurityPage,
      {},
      SecurityPage.toLayer(Security).pipe(Layer.provide(api.layer)),
    );
    yield* Effect.addFinalizer(() => api.answerWaiting);
    yield* arrived;
    return opened;
  });

export const onSecurityPage = <A, E>(
  api: SecurityApi,
  body: (opened: Effect.Success<ReturnType<typeof openSecurity>>) => Effect.Effect<A, E>,
) => runOnTestHost(Effect.flatMap(openSecurity(api), body));

export type SecurityPlay = Effect.Success<ReturnType<typeof openSecurity>>["play"];

export const openScanStep = (play: OperatedPlay) =>
  Effect.gen(function* () {
    yield* play.click(ENABLE);
    yield* arrived;
  });

export const activate = (play: OperatedPlay) =>
  Effect.gen(function* () {
    yield* submitCode(play, "123456");
    yield* arrived;
  });

export const typeDisablingCode = (play: OperatedPlay) =>
  Effect.gen(function* () {
    yield* play.click(DISABLE);
    yield* play.type(CODE_INPUT, "654321");
  });

export const disableMfa = (play: OperatedPlay) =>
  Effect.gen(function* () {
    yield* typeDisablingCode(play);
    yield* play.click(SUBMIT_DISABLE);
    yield* arrived;
  });

export const REGISTER_PASSKEY = HtmlLocator.role("button", { name: "登録する" });
export const DELETE_PASSKEY = HtmlLocator.role("button", { name: /のパスキーを削除$/ });

export const deletePasskey = (play: OperatedPlay) =>
  Effect.gen(function* () {
    yield* play.click(DELETE_PASSKEY);
    yield* play.click(HtmlLocator.role("button", { name: "削除する" }));
    yield* arrived;
  });

export const remainingText = (count: number) => Locator.text(`リカバリーコードの残り: ${count} 個`);
