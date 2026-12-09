import { Effect } from "effect";
import { consumerClientAt, overTransport, type Transport } from "./client";
import { CompanyId } from "./contract";
import {
  ACTIVE_COMPANY,
  DELETED_COMPANY,
  faultCookie,
  SIGNED_IN_COOKIE,
  UNKNOWN_COMPANY,
} from "./fixtures";

type Client = Effect.Success<ReturnType<typeof consumerClientAt>>;

const session = (cookie: string | undefined) => (client: Client) =>
  client.consumer.session({ headers: { cookie } });

const memberships = (companyId: string) => (client: Client) =>
  client.consumer.checkMemberships({
    payload: { companyId: CompanyId.make(companyId), userIds: ["user-1", "user-9"] },
  });

const CALLS = {
  "signed-in": session(SIGNED_IN_COOKIE),
  "no-cookie": session(undefined),
  "other-cookie": session("other=1"),
  "cookie-one-byte-off": session(SIGNED_IN_COOKIE.replace("%2B", "%2b")),
  "membership-active": memberships(ACTIVE_COMPANY),
  "membership-deleted": memberships(DELETED_COMPANY),
  "membership-not-found": memberships(UNKNOWN_COMPANY),
  "fault-defect": session(faultCookie("defect")),
  "fault-slow": session(faultCookie("slow")),
  "fault-bad-body": session(faultCookie("bad-body")),
  "fault-missing-route": session(faultCookie("missing-route")),
  "fault-redirect": session(faultCookie("redirect")),
} as const;

export type ProbeName = keyof typeof CALLS;

export const PROBE_NAMES = Object.keys(CALLS) as ReadonlyArray<ProbeName>;

export const isProbeName = (name: string): name is ProbeName => name in CALLS;

export type Outcome =
  | { readonly outcome: "success"; readonly value: unknown }
  | { readonly outcome: "declared"; readonly tag: string }
  | {
      readonly outcome: "undeclared";
      readonly tag: string;
      readonly reason: string | undefined;
      readonly status: number | undefined;
    };

export const runProbe = (name: ProbeName, transport: Transport): Promise<Outcome> =>
  Effect.gen(function* () {
    const client = yield* consumerClientAt(transport.baseUrl);
    return yield* CALLS[name](client);
  }).pipe(
    Effect.map((value): Outcome => ({ outcome: "success", value })),
    Effect.catchTag("NotSignedIn", (error) =>
      Effect.succeed<Outcome>({ outcome: "declared", tag: error._tag }),
    ),
    Effect.catchTag("HttpClientError", (error) =>
      Effect.succeed<Outcome>({
        outcome: "undeclared",
        tag: error._tag,
        reason: error.reason._tag,
        status: error.response?.status,
      }),
    ),
    Effect.catch((error) =>
      Effect.succeed<Outcome>({
        outcome: "undeclared",
        tag: error._tag,
        reason: undefined,
        status: undefined,
      }),
    ),
    overTransport(transport),
    Effect.runPromise,
  );
