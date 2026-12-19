import { Schema } from "effect";
import { UiSchema } from "effect/ui";

export const Submission = UiSchema.TaggedEnum({
  Idle: {},
  Submitting: {},
  Rejected: { message: Schema.String },
});
export type Submission = typeof Submission.Type;
