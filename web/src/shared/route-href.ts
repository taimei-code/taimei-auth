import { Schema } from "effect";

export const RouteHref = Schema.String.pipe(Schema.brand("RouteHref"));
export type RouteHref = typeof RouteHref.Type;
