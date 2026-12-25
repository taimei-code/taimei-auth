import { Schema } from "effect";

const ResendDelivery = Schema.Struct({
  from: Schema.String,
  to: Schema.Union([Schema.String, Schema.mutable(Schema.Array(Schema.String))]),
  subject: Schema.String,
  html: Schema.String,
  text: Schema.String,
});
export type ResendDelivery = typeof ResendDelivery.Type;

export const decodeResendDelivery = Schema.decodeUnknownSync(Schema.fromJsonString(ResendDelivery));
