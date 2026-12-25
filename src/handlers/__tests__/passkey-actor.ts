import { Effect, Layer, Schema } from "effect";
import type { Hono } from "hono";
import { auditPayloadsOf } from "../../__tests__/live-runner";
import { type Answer, answerOf, failed, respond } from "../../__tests__/scenario";
import { ageStoredSession, createSessionFor } from "../../__tests__/session-helpers";
import { seedUser } from "../../__tests__/test-db";
import { signedIn } from "../../membership/__tests__/test-layers";
import {
  passkeysOf,
  passkeyToSave,
  type PasskeyToSave,
  signedAuthentication,
  signedRegistration,
  type Signer,
} from "../../passkey/__tests__/helpers";
import { PasskeyRepo } from "../../repositories";
import { buildAppWith, freshSessionCookie } from "./helpers";

export const PASSKEYS = "/api/account/passkeys";
export const REGISTRATION_OPTIONS = `${PASSKEYS}/registration-options`;
export const UNISSUED_CHALLENGE = "bm90LWlzc3VlZC1ieS10aGlzLXNlcnZlci0wMDAwMDAwMDA";
export const ATTEMPTS_PER_MINUTE = 10;
export const RATE_LIMITED = failed(429, "RateLimited");

type RegistrationOverrides = {
  readonly userVerified?: boolean;
  readonly origin?: string;
  readonly aaguid?: string;
};

export const signedRegistrationFor = (challenge: string, overrides: RegistrationOverrides = {}) =>
  signedRegistration({ algorithm: "ES256", challenge, userVerified: true, ...overrides });

export const newCredential = () => {
  const { made, signer } = signedRegistrationFor(UNISSUED_CHALLENGE);
  return { credentialId: made.id, publicKey: made.publicKey, signer };
};

export const assertionBy = (
  credential: { readonly credentialId: string; readonly signer: Signer },
  challenge: string,
  overrides: {
    readonly counter?: number;
    readonly userVerified?: boolean;
    readonly signer?: Signer;
  } = {},
) =>
  signedAuthentication({
    credentialId: credential.credentialId,
    signer: credential.signer,
    challenge,
    userVerified: true,
    counter: 1,
    ...overrides,
  });

const Issued = Schema.Struct({ challenge: Schema.String });
export const challengeIn = ({ body }: Answer) => Schema.decodeUnknownSync(Issued)(body).challenge;

const Listed = Schema.Struct({
  passkeys: Schema.Array(Schema.Struct({ id: Schema.String })),
});

type User = { readonly id: string; readonly email: string };

const actorOn = (user: User, app: Hono, cookie: string) => {
  const request = (
    method: "GET" | "POST",
    path: string,
    body?: unknown,
    headers: Readonly<Record<string, string>> = {},
  ) =>
    respond(app, {
      method,
      path,
      body,
      headers: { cookie, "sec-fetch-site": "same-origin", ...headers },
    });
  const post = (path: string, body: unknown = {}, headers?: Readonly<Record<string, string>>) =>
    Effect.flatMap(request("POST", path, body, headers), answerOf);
  const options = () => post(REGISTRATION_OPTIONS);
  const challenge = Effect.map(options(), challengeIn);
  const sign = (overrides?: RegistrationOverrides) =>
    Effect.map(challenge, (issued) => signedRegistrationFor(issued, overrides));
  const submit = (response: unknown, headers?: Readonly<Record<string, string>>) =>
    post(PASSKEYS, response, headers);
  const save = (overrides: Partial<PasskeyToSave> = {}) =>
    Effect.suspend(() => {
      const { signer, ...key } = newCredential();
      const passkey = { ...passkeyToSave(), ...key, counter: 0, ...overrides };
      return PasskeyRepo.use((repo) =>
        repo.insertPasskey({ id: crypto.randomUUID(), userId: user.id, ...passkey }),
      ).pipe(
        Effect.flatMap((row) =>
          typeof row === "string"
            ? Effect.die(new Error(`パスキーを保存できなかった: ${row}`))
            : Effect.succeed({ ...row, signer }),
        ),
      );
    });
  const remove = (passkeyId: string, headers?: Readonly<Record<string, string>>) =>
    post(`${PASSKEYS}/${encodeURIComponent(passkeyId)}/delete`, {}, headers);
  const saved = passkeysOf(user.id);
  const list = Effect.flatMap(request("GET", PASSKEYS), answerOf);
  return {
    user,
    app,
    cookie,
    request,
    post,
    options,
    challenge,
    sign,
    submit,
    register: Effect.fnUntraced(function* (
      overrides: RegistrationOverrides & { readonly headers?: Record<string, string> } = {},
    ) {
      const signed = yield* sign(overrides);
      return { signed, outcome: yield* submit(signed.response, overrides.headers) };
    }),
    save,
    saveMany: (count: number) => Effect.forEach(Array.from({ length: count }), () => save()),
    savedIds: Effect.map(saved, (rows) => rows.map(({ credentialId }) => credentialId)),
    list,
    listed: Effect.map(list, ({ body }) =>
      Schema.decodeUnknownSync(Listed)(body).passkeys.map(({ id }) => id),
    ),
    remove,
    removeMissing: (count: number) =>
      Effect.forEach(Array.from({ length: count }), () =>
        Effect.map(remove(crypto.randomUUID()), ({ status }) => status),
      ),
    audits: (
      event: "passkey_registered" | "passkey_deleted" | "reauthentication_rejected" | "sign_in",
    ) => auditPayloadsOf(user.id, event),
  };
};

export type PasskeyActor = ReturnType<typeof actorOn>;

export const signedInAs = (
  user: User,
  layer: Layer.Layer<never> = Layer.empty,
  cookie: string = freshSessionCookie().cookie,
) => actorOn(user, buildAppWith(Layer.merge(signedIn(user.id, user.email), layer)), cookie);

export const signedInActor = (name = "owner", layer?: Layer.Layer<never>) =>
  Effect.map(seedUser(name), (user) => signedInAs(user, layer));

export const issuedActor = Effect.fnUntraced(function* (user: User, sinceCreatedMs: number) {
  const issued = yield* createSessionFor(user.id);
  const ageBy = (ms: number) => ageStoredSession(issued.token, { sinceCreatedMs: ms });
  yield* ageBy(sinceCreatedMs);
  const cookie = issued.headers.get("cookie") ?? "";
  return { ...actorOn(user, buildAppWith(Layer.empty), cookie), ageBy };
});
