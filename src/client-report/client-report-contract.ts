import { Schema } from "effect";
import { HttpApiEndpoint, HttpApiGroup, HttpApiMiddleware } from "effect/http-api";
import { NotFound, RateLimited } from "../failures";
import { Ok } from "../spa-contract-schemas";

export const REPORTED_POSITIONS_MAX = 10;
export const REPORTED_TEXT_MAX_LENGTH = 200;
export const WHOLE_BODY = "(body)";

const FieldPosition = Schema.String.check(
  Schema.isMaxLength(REPORTED_TEXT_MAX_LENGTH),
  Schema.isPattern(/^(\(body\)|[\w.[\]-]+)$/),
);

export class ClientReportBudget extends HttpApiMiddleware.Service<ClientReportBudget>()(
  "taimei/ClientReportBudget",
  { error: RateLimited },
) {}

export class ClientReportGroup extends HttpApiGroup.make("clientReport")
  .add(
    HttpApiEndpoint.post("unreadableResponse", "/api/unreadable-responses", {
      payload: Schema.Struct({
        method: Schema.Literals(["GET", "POST"]),
        path: Schema.String.check(Schema.isMaxLength(REPORTED_TEXT_MAX_LENGTH)),
        positions: Schema.Array(FieldPosition).check(Schema.isMaxLength(REPORTED_POSITIONS_MAX)),
      }),
      success: Ok,
      error: [NotFound],
    }),
  )
  .middleware(ClientReportBudget) {}
