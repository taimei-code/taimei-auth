import { afterEach, beforeEach, expect, type Mock, spyOn } from "bun:test";
import { Effect, Layer, Schema } from "effect";
import { Hono } from "hono";
import { mountSpaApi } from "../spa-http-api";
import { auth } from "../../auth";
import { withWaitUntil } from "../../background";
import { envForEachTest, fetchStub, partial } from "../../__tests__/live-runner";
import { decodeResendDelivery, type ResendDelivery } from "../../email/__tests__/resend-delivery";
import { AuthApi } from "../../auth-service";
import { authApiWith } from "../../__tests__/test-layers";
import { testKvStore } from "../../__tests__/test-ttl-store";
import { sessionOf } from "../../membership/__tests__/test-layers";
import { EmailSender } from "../../email/sender";
import { sessionCookieOf } from "../../session-cookie";
import type { AppServices } from "../../runtime";
import { spaEndpointTable } from "../../spa-contract-table";
import { JSON_HEADERS } from "../client-facing-error";
import { runtimeServices } from "../request-http-api";

export const TEST_PREFIX = "mig-test-";

export type StubActor = { id: string; email: string } | null;

export const SESSION_COOKIE_HEADER = { cookie: "__Secure-better-auth.session_token=stub-session" };

const stubAuthApi = (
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

export const defectDuringPasskeyMail: Layer.Layer<EmailSender> = Layer.succeed(
  EmailSender,
  partial<EmailSender["Service"]>({
    sendSecurityNotice: () => Effect.die(new Error("通知メールの組み立てで例外")),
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

export const buildAppAs = (actor: StubActor, overrides?: Partial<AuthApi["Service"]>): Hono =>
  buildAppWith(stubAuthApi(actor, overrides));

export const requestApp = (app: Hono, url: string, init?: RequestInit) =>
  Effect.promise(() => Promise.resolve(app.request(url, init)));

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
type NormalizedResponse = typeof NormalizedResponse.Type;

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
  envForEachTest({ AUTH_RESEND_KEY: "re_test" });
  beforeEach(() => {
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

type Outcome = {
  readonly status: number;
  readonly body: unknown;
  readonly setCookies: string[];
};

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

export const SAMPLE_PAYLOADS: Record<string, unknown> = {
  "POST /api/account/companies/:companyId/members/:targetUserId/role": { role: "ADMIN" },
  "POST /api/account/companies/:companyId/transfer-ownership": { to_user_id: "u_other" },
  "POST /api/account/companies/:companyId": { name: "Acme", org_code: "CORPORATE" },
  "POST /api/account/companies/:companyId/invitations": {
    email: "invitee@example.com",
    role: "MEMBER",
  },
};

export const sameOriginHeaders = (cookie: string) => ({
  ...JSON_HEADERS,
  cookie,
  "sec-fetch-site": "same-origin",
});

export const liveApp = (): Hono => {
  const app = new Hono();
  mountSpaApi(app);
  return app;
};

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
