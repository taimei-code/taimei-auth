import { create } from "@bufbuild/protobuf";
import type { ConnectRouter } from "@connectrpc/connect";
import { Effect, Schema } from "effect";
import { membershipAnswerOf } from "../company/membership-answer";
import { CheckMembershipsResponseSchema, CompanyService } from "../gen/auth/v1/auth_pb";
import { InvalidArgument } from "../failures";
import { Id } from "../spa-contract-schemas";
import { toProtoMembershipAnswer } from "./mappers";
import { runRpc } from "./run-rpc";

const decodeCheckMembershipsRequest = Schema.decodeUnknownEffect(
  Schema.Struct({
    companyId: Id,
    userIds: Schema.Array(Id).check(Schema.isMaxLength(1000)),
  }),
);

export const checkMembershipsProgram = Effect.fnUntraced(function* (req: {
  companyId: string;
  userIds: readonly string[];
}) {
  const { companyId, userIds } = yield* decodeCheckMembershipsRequest(req).pipe(
    Effect.mapError(() => new InvalidArgument({})),
  );

  return create(
    CheckMembershipsResponseSchema,
    toProtoMembershipAnswer(yield* membershipAnswerOf(companyId, userIds)),
  );
});

export function registerCompanyService(router: ConnectRouter) {
  router.service(CompanyService, {
    checkMemberships: (req) => runRpc(checkMembershipsProgram(req)),
  });
}
