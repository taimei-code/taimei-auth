import { afterEach, beforeEach, expect, type Mock, spyOn } from "bun:test";
import { Effect, Layer, Schema } from "effect";
import { Hono, type MiddlewareHandler } from "hono";
import { mountSpaApi } from "../spa-http-api";
import { auth } from "../../auth";
import { withWaitUntil } from "../../background";
import { drained, fetchStub, partial } from "../../__tests__/live-runner";
import { decodeResendDelivery, type ResendDelivery } from "../../email/__tests__/resend-delivery";
import { AuthApi } from "../../auth-service";
import { requestHeaders } from "../../__tests__/session-helpers";
import { authApiWith } from "../../__tests__/test-layers";
import { testKvStore } from "../../__tests__/test-ttl-store";
import { sessionOf, signedIn } from "../../membership/__tests__/test-layers";
import {
  savePasskey,
  signedAuthentication,
  signedRegistration,
  type Signer,
} from "../../passkey/__tests__/helpers";
import { CLIENT_IP_HEADER } from "../../client-ip";
import { EmailSender } from "../../email/ports";
import { sessionCookieOf } from "../../session-cookie";
import type { AppServices } from "../../runtime";
import { spaEndpointTable } from "../../spa-contract-table";
import { JSON_HEADERS } from "../client-facing-error";
import { runtimeServices } from "../request-http-api";

export const TEST_PREFIX = "mig-test-";

export type StubActor = { id: string; email: string } | null;

export const SESSION_COOKIE_HEADER = { cookie: "__Secure-better-auth.session_token=stub-session" };

export const stubAuthApi = (
  actor: StubActor,
  overrides: Partial<AuthApi["Service"]> = {},
): Layer.Layer<AuthApi> =>
  authApiWith(() => ({
    getSession: (headers) =>
      Effect.succeed(
        actor &&
          sessionOf(actor.id, {
            id: `stub-${actor.id}-${sessionCookieOf(headers)}`,
            email: actor.email,
          }),
      ),
    ...overrides,
  }));

export const provideAuthApi =
  (layer: Layer.Layer<AuthApi>): MiddlewareHandler =>
  (c, next) => {
    c.set("authApiLayer", layer);
    return next();
  };

export const defectDuringPasskeyMail: Layer.Layer<EmailSender> = Layer.succeed(
  EmailSender,
  partial<EmailSender["Service"]>({
    sendPasskeyChanged: () => Effect.die(new Error("通知メールの組み立てで例外")),
  }),
);

export const freshSessionCookie = () => ({
  cookie: `__Secure-better-auth.session_token=${crypto.randomUUID()}`,
});

export function buildAppWith<A extends AppServices>(overrides: Layer.Layer<A>): Hono {
  const app = new Hono();
  mountSpaApi(app, Layer.merge(runtimeServices(), overrides));
  return app;
}

export const buildTestApp = (actor: StubActor, overrides?: Partial<AuthApi["Service"]>): Hono =>
  buildAppWith(stubAuthApi(actor, overrides));

export const requestApp = (app: Hono, url: string, init?: RequestInit) =>
  Effect.promise(() => Promise.resolve(app.request(url, init)));

export const TaggedBody = Schema.Struct({ _tag: Schema.String });

export const responseJson = <S extends Schema.ConstraintDecoder<unknown>>(
  res: Response,
  schema: S,
) => Effect.promise(() => res.json()).pipe(Effect.map(Schema.decodeUnknownSync(schema)));

export const bodyOf = <S extends Schema.ConstraintDecoder<unknown>>(
  { body }: { readonly body: unknown },
  schema: S,
): S["Type"] => Schema.decodeUnknownSync(schema)(body);

const NormalizedResponse = Schema.Struct({
  status: Schema.Int,
  contentType: Schema.NullOr(Schema.String),
  body: Schema.Unknown,
});
export type NormalizedResponse = typeof NormalizedResponse.Type;

export const decodeNormalizedResponse = Schema.decodeUnknownSync(NormalizedResponse, {
  onExcessProperty: "error",
});

export async function normalizeResponse(res: Response): Promise<NormalizedResponse> {
  const contentType = res.headers.get("content-type");
  let body: unknown;
  const text = await res.text();
  if (text.length === 0) {
    body = null;
  } else if (contentType?.includes("application/json")) {
    body = JSON.parse(text);
  } else {
    body = text;
  }
  return { status: res.status, contentType, body };
}

export const restoreKvStoreAfterEach = (): void => {
  let keysBefore = new Set<string>();
  beforeEach(() => {
    keysBefore = new Set(testKvStore.keys(""));
  });
  afterEach(() => {
    for (const key of testKvStore.keys("")) {
      if (!keysBefore.has(key)) testKvStore.delete(key as Parameters<typeof testKvStore.delete>[0]);
    }
  });
};

const resendAccepts = async () => Response.json({ id: "sent" });

const resendFails = async () =>
  Response.json(
    { name: "application_error", message: "resend down", statusCode: 500 },
    { status: 500 },
  );

export const SECURITY_PAGE_URL = `${process.env.AUTH_SERVICE_URL}/account/security`;

export const resendOutbox = () => {
  const sentBodies: string[] = [];
  let reply = resendAccepts;
  let resendApi: Mock<typeof fetch> | undefined;
  const keyBefore = process.env.AUTH_RESEND_KEY;
  beforeEach(() => {
    process.env.AUTH_RESEND_KEY = "re_test";
    sentBodies.length = 0;
    reply = resendAccepts;
    const passThrough = globalThis.fetch;
    const fakeFetch = fetchStub(async (input, init) => {
      const url = input instanceof Request ? input.url : input.toString();
      const body = init?.body;
      if (!url.endsWith("/emails") || typeof body !== "string") return passThrough(input, init);
      const response = await reply();
      if (response.ok) sentBodies.push(body);
      return response;
    });
    resendApi = spyOn(globalThis, "fetch").mockImplementation(fakeFetch);
  });
  afterEach(() => {
    resendApi?.mockRestore();
    if (keyBefore === undefined) delete process.env.AUTH_RESEND_KEY;
    else process.env.AUTH_RESEND_KEY = keyBefore;
  });
  return {
    get delivered(): ResendDelivery[] {
      return sentBodies.map((body) => decodeResendDelivery(body));
    },
    recipients: () => sentBodies.map((body) => decodeResendDelivery(body).to),
    failing: () => {
      reply = resendFails;
    },
    held: () => {
      const gate = Promise.withResolvers<void>();
      reply = async () => {
        await gate.promise;
        return resendAccepts();
      };
      return gate.resolve;
    },
  };
};

export const inBackgroundScope = async <T>(request: () => Promise<T>) => {
  const pending: Promise<unknown>[] = [];
  const result = await withWaitUntil((promise) => void pending.push(promise), request);
  return { result, settled: () => Promise.allSettled(pending) };
};

export const awaitingBackground = <T>(request: () => Promise<T>): Promise<T> =>
  Effect.runPromise(drained(Effect.promise(request)));

export type Outcome = {
  readonly status: number;
  readonly body: unknown;
  readonly setCookies: string[];
};

export const outcomeOf = async (response: Response): Promise<Outcome> => ({
  status: response.status,
  body: await response.json().catch(() => null),
  setCookies: response.headers.getSetCookie(),
});

export const statusAndBody = ({ status, body }: Outcome) => ({ status, body });

export const expectReauthenticationRequired = (
  endpointName: string,
  { status, body }: Pick<Outcome, "status" | "body">,
) => {
  expect(body).toEqual({ _tag: "ReauthenticationRequired" });
  expect(
    spaEndpointTable()
      .find((endpoint) => endpoint.name === endpointName)
      ?.failures.get("ReauthenticationRequired"),
  ).toBe(status);
};

export const sameOriginHeaders = (cookie: string) => ({
  ...JSON_HEADERS,
  cookie,
  "sec-fetch-site": "same-origin",
});

export const CLIENT_IP = "203.0.113.7";
export const CLIENT_USER_AGENT = "handler-test-client/1.0";
export const clientHeaders = { "user-agent": CLIENT_USER_AGENT, [CLIENT_IP_HEADER]: CLIENT_IP };

export const postJson = (app: Hono, path: string, headers: Record<string, string>, body: string) =>
  app.request(path, { method: "POST", headers, body });

export type SignedInUser = { readonly id: string; readonly email: string };

export type SignedInSession = {
  readonly user: SignedInUser;
  readonly app: Hono;
  readonly cookie: string;
};

export const signedInSession = (
  user: SignedInUser,
  { layer = Layer.empty, cookie = freshSessionCookie().cookie } = {},
): SignedInSession => ({
  user,
  app: buildAppWith(Layer.merge(signedIn(user.id, user.email), layer)),
  cookie,
});

export const PasskeyListBody = Schema.Struct({
  passkeys: Schema.Array(
    Schema.Struct({
      id: Schema.String,
      created_at: Schema.String,
      last_used_at: Schema.NullOr(Schema.String),
    }),
  ),
});

export const listPasskeys = async (
  session: SignedInSession,
): Promise<{ readonly status: number; readonly ids: string[] | null }> => {
  const response = await session.app.request("/api/account/passkeys", {
    headers: { ...JSON_HEADERS, cookie: session.cookie },
  });
  if (response.status !== 200) return { status: response.status, ids: null };
  const body = Schema.decodeUnknownSync(PasskeyListBody)(await response.json());
  return { status: response.status, ids: body.passkeys.map(({ id }) => id) };
};

export const listedPasskeyIds = async (session: SignedInSession): Promise<string[]> => {
  const { status, ids } = await listPasskeys(session);
  if (ids === null) throw new Error(`パスキーの一覧を読めなかった: ${status}`);
  return ids;
};

export const passkeyDeletionPath = (passkeyId: string) =>
  `/api/account/passkeys/${encodeURIComponent(passkeyId)}/delete`;

export const postPasskeyDeletion = (
  session: SignedInSession,
  passkeyId: string,
  headers: Record<string, string> = {},
) =>
  postJson(
    session.app,
    passkeyDeletionPath(passkeyId),
    { ...sameOriginHeaders(session.cookie), ...headers },
    "{}",
  );

export const deleteMissingPasskeys = async (session: SignedInSession, n: number) => {
  const statuses: number[] = [];
  for (let i = 0; i < n; i++)
    statuses.push((await postPasskeyDeletion(session, crypto.randomUUID())).status);
  return statuses;
};

const ChallengeBody = Schema.Struct({ challenge: Schema.String });

export const challengeOf = (outcome: Outcome): string => {
  if (outcome.status !== 200) throw new Error(`options が返らなかった: ${outcome.status}`);
  return bodyOf(outcome, ChallengeBody).challenge;
};

export const requestRegistrationOptionsWith = async (
  session: SignedInSession,
  payload: unknown,
): Promise<Outcome> =>
  outcomeOf(
    await postJson(
      session.app,
      "/api/account/passkeys/registration-options",
      sameOriginHeaders(session.cookie),
      JSON.stringify(payload),
    ),
  );

export const requestRegistrationOptions = (session: SignedInSession): Promise<Outcome> =>
  requestRegistrationOptionsWith(session, {});

export const sendMfaDisable = async (session: SignedInSession, code: string): Promise<Outcome> =>
  outcomeOf(
    await postJson(
      session.app,
      "/api/account/mfa/disable",
      sameOriginHeaders(session.cookie),
      JSON.stringify({ code, kind: "totp" }),
    ),
  );

export const sendRegistration = async (
  session: SignedInSession,
  response: unknown,
  headers: Record<string, string> = {},
): Promise<Outcome> =>
  outcomeOf(
    await postJson(
      session.app,
      "/api/account/passkeys",
      { ...sameOriginHeaders(session.cookie), ...headers },
      JSON.stringify(response),
    ),
  );

export const signedRegistrationFor = (
  challenge: string,
  overrides: {
    readonly userVerified?: boolean;
    readonly origin?: string;
    readonly aaguid?: string;
  } = {},
) =>
  signedRegistration({
    algorithm: "ES256",
    challenge,
    userVerified: overrides.userVerified ?? true,
    ...(overrides.origin === undefined ? {} : { origin: overrides.origin }),
    ...(overrides.aaguid === undefined ? {} : { aaguid: overrides.aaguid }),
  });

export type Credential = { readonly credentialId: string; readonly signer: Signer };

export const assertionBy = (
  credential: Credential,
  challenge: string,
  overrides: {
    readonly counter?: number;
    readonly userVerified?: boolean;
    readonly signer?: Signer;
  } = {},
) =>
  signedAuthentication({
    credentialId: credential.credentialId,
    signer: overrides.signer ?? credential.signer,
    challenge,
    userVerified: overrides.userVerified ?? true,
    counter: overrides.counter ?? 1,
  });

export const savedCredentialFor = (userId: string, counter = 0) => {
  const { made, signer } = signedRegistrationFor("Y2hhbGxlbmdlLWZyb20tdGhlLXNpZ24taW4tc2V0dXA");
  return savePasskey(userId, {
    credentialId: made.id,
    publicKey: made.publicKey,
    counter,
    aaguid: made.aaguid,
    transports: [],
  }).pipe(
    Effect.flatMap((saved) =>
      saved
        ? Effect.succeed({ credentialId: made.id, signer } satisfies Credential)
        : Effect.die(new Error("パスキーを保存できなかった")),
    ),
  );
};

export const unsavedCredential = (): Credential => {
  const { made, signer } = signedRegistrationFor("c2lnbi1pbi1jaGFsbGVuZ2U");
  return { credentialId: made.id, signer };
};

export const liveApp = (): Hono => {
  const app = new Hono();
  mountSpaApi(app);
  return app;
};

const anonymousHeaders = {
  ...Object.fromEntries(requestHeaders()),
  ...JSON_HEADERS,
  "sec-fetch-site": "same-origin",
};

const postAnonymously = async (app: Hono, path: string, body: unknown) =>
  outcomeOf(
    await app.request(path, {
      method: "POST",
      headers: anonymousHeaders,
      body: JSON.stringify(body),
    }),
  );

export const requestSignInOptions = (app: Hono, redirectUrl?: string): Promise<Outcome> =>
  postAnonymously(
    app,
    "/api/passkey/sign-in/options",
    redirectUrl === undefined ? {} : { redirect_url: redirectUrl },
  );

export const sendSignIn = (app: Hono, response: unknown): Promise<Outcome> =>
  postAnonymously(app, "/api/passkey/sign-in/verify", response);

export const sessionCookiesOf = ({ setCookies }: Pick<Outcome, "setCookies">) =>
  setCookies.filter((cookie) => cookie.startsWith("__Secure-better-auth.session_token="));

export const sessionUserOf = async (outcome: Outcome): Promise<string | null> => {
  const [setCookie] = sessionCookiesOf(outcome);
  if (setCookie === undefined) return null;
  const session = await auth.api.getSession({
    headers: new Headers({ cookie: setCookie.split(";", 1)[0] ?? "" }),
  });
  return session?.user.id ?? null;
};
