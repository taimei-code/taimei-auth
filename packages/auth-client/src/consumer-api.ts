import { Schema } from "effect";
import { HttpApi, HttpApiEndpoint, HttpApiGroup } from "effect/http-api";
import { COMPANY_ID_PATTERN } from "./company-id";

export const CONSUMER_API_PATH = "/consumer-api";
export const MAX_CHECKED_USER_IDS = 1000;

export const Role = Schema.Literals(["OWNER", "ADMIN", "MEMBER"]);
export type Role = typeof Role.Type;

export const CompanyId = Schema.String.check(
  Schema.isPattern(COMPANY_ID_PATTERN, {
    toJsonSchema: () => ({ pattern: COMPANY_ID_PATTERN.source }),
  }),
).pipe(Schema.brand("CompanyId"));
export type CompanyId = typeof CompanyId.Type;

const USER_ID_MIN_LENGTH = 1;
const USER_ID_MAX_LENGTH = 64;

const UserId = Schema.String.check(
  Schema.isBetweenLength(USER_ID_MIN_LENGTH, USER_ID_MAX_LENGTH, {
    toJsonSchema: () => ({ minLength: USER_ID_MIN_LENGTH, maxLength: USER_ID_MAX_LENGTH }),
  }),
);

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

export const SessionAnswer = Schema.Struct({
  user: Schema.Struct({ id: Schema.String, name: Schema.String }),
  currentCompany: Schema.NullOr(Schema.Struct({ companyId: CompanyId, role: Role })),
  members: Schema.Array(Member),
  justSignedUp: Schema.Boolean,
});
export type SessionAnswer = typeof SessionAnswer.Type;

export const MembershipAnswer = Schema.Union([
  Schema.TaggedStruct("Active", { memberUserIds: Schema.Array(Schema.String) }),
  Schema.TaggedStruct("Deleted", {}),
  Schema.TaggedStruct("NotFound", {}),
]);
export type MembershipAnswer = typeof MembershipAnswer.Type;

export class ConsumerApi extends HttpApi.make("consumer-api").add(
  HttpApiGroup.make("consumer").add(
    HttpApiEndpoint.get("session", `${CONSUMER_API_PATH}/session`, {
      headers: { cookie: Schema.optional(Schema.String) },
      success: SessionAnswer,
      error: NotSignedIn,
    }),
    HttpApiEndpoint.post("checkMemberships", `${CONSUMER_API_PATH}/check-memberships`, {
      payload: Schema.Struct({
        companyId: CompanyId,
        userIds: Schema.Array(UserId).check(Schema.isMaxLength(MAX_CHECKED_USER_IDS)),
      }),
      success: MembershipAnswer,
    }),
  ),
) {}
