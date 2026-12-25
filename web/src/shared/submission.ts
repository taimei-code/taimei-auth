import { Option, Schema } from "effect";
import { UiSchema } from "effect/ui";

const SubmissionUnion = UiSchema.TaggedEnum({
  Idle: {},
  Submitting: {},
  Rejected: { message: Schema.String },
});
export type Submission = typeof SubmissionUnion.Type;

export const Submission: Schema.Codec<Submission> &
  Pick<typeof SubmissionUnion, "Idle" | "Submitting" | "Rejected"> = SubmissionUnion;

export const isSubmitting = SubmissionUnion.is("Submitting");

const isRejected = SubmissionUnion.is("Rejected");

export const submissionWhile = (submitting: boolean): Submission =>
  submitting ? Submission.Submitting() : Submission.Idle();

export const withoutRejection = (submission: Submission): Submission =>
  isRejected(submission) ? Submission.Idle() : submission;

export const maybeRejectedMessage = (submission: Submission): Option.Option<string> =>
  isRejected(submission) ? Option.some(submission.message) : Option.none();

export const submissionOf = (
  submitting: boolean,
  maybeRejection: Option.Option<string>,
): Submission =>
  submitting
    ? Submission.Submitting()
    : Option.match(maybeRejection, {
        onNone: () => Submission.Idle(),
        onSome: (message) => Submission.Rejected({ message }),
      });
