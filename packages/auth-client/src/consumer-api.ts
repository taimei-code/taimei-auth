import { Schema } from "effect";
import { HttpApi, HttpApiEndpoint, HttpApiGroup } from "effect/http-api";
import { COMPANY_ID_PATTERN } from "./auth-host";

export const CONSUMER_API_PATH = "/consumer-api";

export const Role = Schema.Literals(["OWNER", "ADMIN", "MEMBER"]);
export type Role = typeof Role.Type;

export const CompanyId = Schema.String.check(Schema.isPattern(COMPANY_ID_PATTERN)).pipe(
  Schema.brand("CompanyId"),
);
export type CompanyId = typeof CompanyId.Type;

const UserId = Schema.String.check(Schema.isBetweenLength(1, 64));

export class NotSignedIn extends Schema.TaggedError<NotSignedIn>()(
  "NotSignedIn",
  {},
  { httpApiStatus: 401 },
) {}

export const Member = Schema.Struct({
  userId: Schema.String,
  name: Schema.String,
  email: Schema.String,
  role: Role,
});
export type Member = typeof Member.Type;

export const Session = Schema.Struct({
  user: Schema.Struct({
    id: Schema.String,
    name: Schema.String,
    email: Schema.String,
    emailVerified: Schema.Boolean,
    image: Schema.NullOr(Schema.String),
    createdAt: Schema.String,
    updatedAt: Schema.String,
  }),
  session: Schema.Struct({ id: Schema.String, expiresAt: Schema.String }),
  currentCompany: Schema.NullOr(Schema.Struct({ companyId: CompanyId, role: Role })),
  members: Schema.Array(Member),
  justSignedUp: Schema.Boolean,
});
export type Session = typeof Session.Type;

export const MembershipAnswer = Schema.Union([
  Schema.TaggedStruct("Active", { memberUserIds: Schema.Array(Schema.String) }),
  Schema.TaggedStruct("Deleted", {}),
  Schema.TaggedStruct("NotFound", {}),
]);
export type MembershipAnswer = typeof MembershipAnswer.Type;

export const MAX_CHECKED_USER_IDS = 1000;

export class ConsumerGroup extends HttpApiGroup.make("consumer").add(
  HttpApiEndpoint.get("session", `${CONSUMER_API_PATH}/session`, {
    headers: { cookie: Schema.optional(Schema.String) },
    success: Session,
    error: NotSignedIn,
  }),
  HttpApiEndpoint.post("checkMemberships", `${CONSUMER_API_PATH}/check-memberships`, {
    payload: Schema.Struct({
      companyId: CompanyId,
      userIds: Schema.Array(UserId).check(Schema.isMaxLength(MAX_CHECKED_USER_IDS)),
    }),
    success: MembershipAnswer,
  }),
) {}

export class ConsumerApi extends HttpApi.make("consumer-api").add(ConsumerGroup) {}
