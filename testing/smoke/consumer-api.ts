import {
  buildSessionCookieHeader,
  extractSessionTokenFromCookieHeader,
} from "@taimei-code/auth-client/cookie";
import { CompanyId, ConsumerApi } from "@taimei-code/auth-client/consumer-api";
import { createTestingClient, DEV_HOME_PATH } from "@taimei-code/auth-client-non-production";
import { Effect, Schema } from "effect";
import { FetchHttpClient } from "effect/http";
import { HttpApiClient } from "effect/http-api";

const { TAIMEI_AUTH_URL: authUrl } = Schema.decodeUnknownSync(
  Schema.Struct({ TAIMEI_AUTH_URL: Schema.String }),
)(process.env);

const user = await createTestingClient(authUrl).createSignedInUser({
  companies: [{ role: "OWNER" }],
  returnTo: `${authUrl}/account`,
});
const login = await fetch(user.loginUrl, { redirect: "manual" });
const token = extractSessionTokenFromCookieHeader(
  login.headers
    .getSetCookie()
    .map((setCookie) => setCookie.split(";")[0])
    .join("; "),
);
if (!token) throw new Error("loginUrl を開いても session cookie が付かない");
const session = Schema.decodeUnknownSync(
  Schema.NullOr(
    Schema.Struct({ user: Schema.optional(Schema.NullOr(Schema.Struct({ id: Schema.String }))) }),
  ),
)(
  await (
    await fetch(`${authUrl}/api/auth/get-session`, {
      headers: { cookie: buildSessionCookieHeader(token) },
    })
  ).json(),
);
if (session?.user?.id !== user.userId)
  throw new Error(`試験の利用者でログインできない: ${JSON.stringify(session)}`);
console.log("ok: 試験の利用者の loginUrl でログインできる");
const consumer = await Effect.runPromise(
  Effect.gen(function* () {
    const { consumer } = yield* HttpApiClient.make(ConsumerApi, { baseUrl: authUrl });
    return {
      signedIn: yield* consumer.session({ headers: { cookie: buildSessionCookieHeader(token) } }),
      anonymous: yield* consumer
        .session({ headers: { cookie: undefined } })
        .pipe(Effect.match({ onFailure: (error) => error._tag, onSuccess: () => "成功" })),
      membership: yield* consumer.checkMemberships({
        payload: {
          companyId: yield* Schema.decodeEffect(CompanyId)(user.companyIds[0]),
          userIds: [user.userId],
        },
      }),
    };
  }).pipe(
    Effect.provide(FetchHttpClient.layer),
    Effect.provideService(FetchHttpClient.RequestInit, { redirect: "manual" }),
  ),
);
if (consumer.signedIn.user.id !== user.userId)
  throw new Error(
    `consumer の API の session が試験の利用者を返さない: ${JSON.stringify(consumer.signedIn)}`,
  );
if (consumer.anonymous !== "NotSignedIn")
  throw new Error(`cookie の無い session が NotSignedIn でなく ${consumer.anonymous} になる`);
if (
  consumer.membership._tag !== "Active" ||
  !consumer.membership.memberUserIds.includes(user.userId)
)
  throw new Error(
    `checkMemberships が試験の利用者を事業所のメンバーと答えない: ${JSON.stringify(consumer.membership)}`,
  );
console.log(
  "ok: consumer の API 契約は service key なしで応え、session はログインした利用者と NotSignedIn を、checkMemberships は事業所のメンバーを返す",
);
const devHome = await fetch(`${authUrl}${DEV_HOME_PATH}`);
if (devHome.status !== 200) throw new Error(`開発者ホームが ${devHome.status} を返す`);
console.log("ok: 開発者ホームは 200");
