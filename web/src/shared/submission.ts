import { Array, Option, Schema } from "effect";
import { UiSchema } from "effect/ui";

export const Submission = UiSchema.TaggedEnum({
  Idle: {},
  Submitting: {},
  Rejected: { message: Schema.String },
});
export type Submission = typeof Submission.Type;

export const isSubmitting = Submission.is("Submitting");

const isRejected = Submission.is("Rejected");

export const submissionWhile = (submitting: boolean): Submission =>
  submitting ? Submission.Submitting() : Submission.Idle();

export const withoutRejection = (submission: Submission): Submission =>
  isRejected(submission) ? Submission.Idle() : submission;

export const maybeRejectedMessage = (submission: Submission): Option.Option<string> =>
  isRejected(submission) ? Option.some(submission.message) : Option.none();

export const countSubmitting = (flags: ReadonlyArray<boolean>): number =>
  Array.filter(flags, Boolean).length;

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
