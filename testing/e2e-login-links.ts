import { TESTING_PATH } from "@taimei-code/auth-client-non-production";
import { Effect } from "effect";
import { Hono } from "hono";
import { runRoute } from "../src/handlers/run-route";
import { requireAuthHostOrigin } from "./auth-host-origin";
import { decodeJsonBody, jsonRoute } from "./decode-body";
import { magicLinkUrlFor, takeLatestSentLink } from "./sent-links";
import { backdateSignedInSession } from "./session-age";
import { LoginLinkRequest, SentLinkRequest, SessionAgeRequest } from "./testing-contract";

export const E2E_LOGIN_LINKS_DEFINE = "TAIMEI_AUTH_E2E_LOGIN_LINKS";

declare const TAIMEI_AUTH_E2E_LOGIN_LINKS: boolean | undefined;

export const e2eLoginLinksEnabled = (): boolean =>
  typeof TAIMEI_AUTH_E2E_LOGIN_LINKS !== "undefined" && TAIMEI_AUTH_E2E_LOGIN_LINKS === true;

export const e2eLoginLinkRoutes = () =>
  new Hono()
    .post(
      `${TESTING_PATH}/login-links`,
      jsonRoute(LoginLinkRequest, ({ email, returnTo }) =>
        Effect.map(magicLinkUrlFor(email, returnTo), (loginUrl) => ({ loginUrl })),
      ),
    )
    .post(
      `${TESTING_PATH}/sent-links`,
      requireAuthHostOrigin,
      jsonRoute(SentLinkRequest, ({ email }) =>
        Effect.map(takeLatestSentLink(email), (url) => ({ url: url ?? null })),
      ),
    )
    .post(`${TESTING_PATH}/session-age`, requireAuthHostOrigin, (c) =>
      runRoute(
        c,
        Effect.gen(function* () {
          const { issuedSecondsAgo } = yield* decodeJsonBody(c, SessionAgeRequest);
          yield* backdateSignedInSession(c.req.raw.headers, issuedSecondsAgo);
          return c.body(null, 204);
        }),
      ),
    );
