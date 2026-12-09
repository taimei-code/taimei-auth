import { Schema } from "effect";
import { HttpApi, HttpApiEndpoint, HttpApiGroup } from "effect/http-api";
export declare const CONSUMER_API_PATH = "/consumer-api";
export declare const Role: Schema.Literals<readonly ["OWNER", "ADMIN", "MEMBER"]>;
export type Role = typeof Role.Type;
export declare const CompanyId: Schema.brand<Schema.String, "CompanyId">;
export type CompanyId = typeof CompanyId.Type;
declare const NotSignedIn_base: Schema.Class<NotSignedIn, Schema.TaggedStruct<"NotSignedIn", {}>, import("effect/Cause").YieldableError>;
export declare class NotSignedIn extends NotSignedIn_base {
}
export declare const Member: Schema.Struct<{
    readonly userId: Schema.String;
    readonly name: Schema.String;
    readonly email: Schema.String;
    readonly role: Schema.Literals<readonly ["OWNER", "ADMIN", "MEMBER"]>;
}>;
export type Member = typeof Member.Type;
export declare const Session: Schema.Struct<{
    readonly user: Schema.Struct<{
        readonly id: Schema.String;
        readonly name: Schema.String;
        readonly email: Schema.String;
        readonly emailVerified: Schema.Boolean;
        readonly image: Schema.NullOr<Schema.String>;
        readonly createdAt: Schema.String;
        readonly updatedAt: Schema.String;
    }>;
    readonly session: Schema.Struct<{
        readonly id: Schema.String;
        readonly expiresAt: Schema.String;
    }>;
    readonly currentCompany: Schema.NullOr<Schema.Struct<{
        readonly companyId: Schema.brand<Schema.String, "CompanyId">;
        readonly role: Schema.Literals<readonly ["OWNER", "ADMIN", "MEMBER"]>;
    }>>;
    readonly members: Schema.$Array<Schema.Struct<{
        readonly userId: Schema.String;
        readonly name: Schema.String;
        readonly email: Schema.String;
        readonly role: Schema.Literals<readonly ["OWNER", "ADMIN", "MEMBER"]>;
    }>>;
    readonly justSignedUp: Schema.Boolean;
}>;
export type Session = typeof Session.Type;
export declare const MembershipAnswer: Schema.Union<readonly [Schema.TaggedStruct<"Active", {
    readonly memberUserIds: Schema.$Array<Schema.String>;
}>, Schema.TaggedStruct<"Deleted", {}>, Schema.TaggedStruct<"NotFound", {}>]>;
export type MembershipAnswer = typeof MembershipAnswer.Type;
export declare const MAX_CHECKED_USER_IDS = 1000;
declare const ConsumerGroup_base: HttpApiGroup.HttpApiGroup<"consumer", HttpApiEndpoint.HttpApiEndpoint<"checkMemberships", "POST", "/consumer-api/check-memberships", never, never, Schema.toCodecJson<Schema.Struct<{
    readonly companyId: Schema.brand<Schema.String, "CompanyId">;
    readonly userIds: Schema.$Array<Schema.String>;
}>>, never, Schema.toCodecJson<Schema.Union<readonly [Schema.TaggedStruct<"Active", {
    readonly memberUserIds: Schema.$Array<Schema.String>;
}>, Schema.TaggedStruct<"Deleted", {}>, Schema.TaggedStruct<"NotFound", {}>]>>, never, never, never> | HttpApiEndpoint.HttpApiEndpoint<"session", "GET", "/consumer-api/session", never, never, never, Schema.toCodecStringTree<Schema.Struct<{
    cookie: Schema.optional<Schema.String>;
}>>, Schema.toCodecJson<Schema.Struct<{
    readonly user: Schema.Struct<{
        readonly id: Schema.String;
        readonly name: Schema.String;
        readonly email: Schema.String;
        readonly emailVerified: Schema.Boolean;
        readonly image: Schema.NullOr<Schema.String>;
        readonly createdAt: Schema.String;
        readonly updatedAt: Schema.String;
    }>;
    readonly session: Schema.Struct<{
        readonly id: Schema.String;
        readonly expiresAt: Schema.String;
    }>;
    readonly currentCompany: Schema.NullOr<Schema.Struct<{
        readonly companyId: Schema.brand<Schema.String, "CompanyId">;
        readonly role: Schema.Literals<readonly ["OWNER", "ADMIN", "MEMBER"]>;
    }>>;
    readonly members: Schema.$Array<Schema.Struct<{
        readonly userId: Schema.String;
        readonly name: Schema.String;
        readonly email: Schema.String;
        readonly role: Schema.Literals<readonly ["OWNER", "ADMIN", "MEMBER"]>;
    }>>;
    readonly justSignedUp: Schema.Boolean;
}>>, Schema.toCodecJson<typeof NotSignedIn>, never, never>, false>;
export declare class ConsumerGroup extends ConsumerGroup_base {
}
declare const ConsumerApi_base: HttpApi.HttpApi<"consumer-api", typeof ConsumerGroup>;
export declare class ConsumerApi extends ConsumerApi_base {
}
export {};
//# sourceMappingURL=consumer-api.d.ts.map