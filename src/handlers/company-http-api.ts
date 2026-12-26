import { Effect } from "effect";
import { HttpApiBuilder } from "effect/http-api";
import { CurrentActor } from "../account/actor-contract";
import { addCompany, createSignupCompany } from "../company/create";
import { deleteCompany } from "../company/delete";
import { updateCompanyInfo } from "../company/update";
import { requireMembershipOf } from "../membership/guard";
import { SpaApi } from "../spa-contract";
import { dieOnBoundary } from "./request-http-api";

export const CompanyHandlers = HttpApiBuilder.group(SpaApi, "company", (handlers) =>
  handlers.handleAll({
    create: Effect.fnUntraced(function* ({ payload }) {
      const actor = yield* CurrentActor;
      return yield* createSignupCompany(actor.id, payload);
    }, dieOnBoundary),
    add: Effect.fnUntraced(function* ({ payload }) {
      const actor = yield* CurrentActor;
      return yield* addCompany(actor.id, payload);
    }, dieOnBoundary),
    update: Effect.fnUntraced(function* ({ params, payload }) {
      const member = yield* requireMembershipOf(yield* CurrentActor, params.companyId, "OWNER");
      return yield* updateCompanyInfo(member, payload);
    }, dieOnBoundary),
    delete: Effect.fnUntraced(function* ({ params }) {
      const member = yield* requireMembershipOf(yield* CurrentActor, params.companyId, "OWNER");
      const result = yield* deleteCompany(member);
      return { ok: true as const, accountDeleted: result.actorDeleted };
    }, dieOnBoundary),
  }),
);
