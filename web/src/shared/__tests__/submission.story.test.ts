import { describe, expect, test } from "bun:test";
import { Effect, Schema } from "effect";
import { UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { Story } from "effect/ui/testing";

import * as FoldkitSubmission from "../foldkit/submission";
import {
  isSubmitting,
  maybeRejectedMessage,
  Submission,
  submissionWhile,
  withoutRejection,
} from "../submission";
import { runScoped } from "./effect-ui-runners";

const FormMessage = UiSchema.TaggedEnum({
  SubmittedForm: {},
  FailedSubmit: { message: Schema.String },
  ClearedRejection: {},
});

const Form = Html.component({
  name: "SubmissionForm",
  model: Schema.Struct({ submission: Submission }),
  message: FormMessage,
}).make({
  init: () => ({ submission: Submission.Idle() }),
  update: {
    SubmittedForm: ($) => $.evolve({ submission: Submission.Submitting() }),
    FailedSubmit: ($, { message }) => $.evolve({ submission: Submission.Rejected({ message }) }),
    ClearedRejection: ($) => $.evolve({ submission: Submission.Idle() }),
  },
  view: (h) => h.div,
});

describe("Submission", () => {
  test("component の Model に置け、送信前・送信中・失敗の 3 つの状態を行き来する", async () => {
    const seen = await runScoped(
      Effect.gen(function* () {
        const s = yield* Story.make(Form, {});
        const tags = [s.model.submission._tag];
        s.send(FormMessage.SubmittedForm());
        tags.push(s.model.submission._tag);
        s.send(FormMessage.FailedSubmit({ message: "送れませんでした" }));
        const rejected = s.model.submission;
        s.send(FormMessage.ClearedRejection());
        return { tags: [...tags, rejected._tag, s.model.submission._tag], rejected };
      }),
    );
    expect(seen.tags).toEqual(["Idle", "Submitting", "Rejected", "Idle"]);
    expect(seen.rejected).toEqual(Submission.Rejected({ message: "送れませんでした" }));
  });
});

const STATES = [
  [Submission.Idle(), FoldkitSubmission.Submission.Idle()],
  [Submission.Submitting(), FoldkitSubmission.Submission.Submitting()],
  [
    Submission.Rejected({ message: "送れませんでした" }),
    FoldkitSubmission.Submission.Rejected({ message: "送れませんでした" }),
  ],
] as const;

describe("Submission の helper", () => {
  test.each(STATES)("旧い形と同じ結果を返す: %o", (submission, foldkitSubmission) => {
    expect({
      isSubmitting: isSubmitting(submission),
      withoutRejection: withoutRejection(submission)._tag,
      maybeRejectedMessage: maybeRejectedMessage(submission),
    }).toEqual({
      isSubmitting: FoldkitSubmission.Submission.guards.Submitting(foldkitSubmission),
      withoutRejection: FoldkitSubmission.withoutRejection(foldkitSubmission)._tag,
      maybeRejectedMessage: FoldkitSubmission.maybeRejectedMessage(foldkitSubmission),
    });
  });

  test.each([true, false])("submissionWhile(%p) は旧い形と同じ状態を返す", (submitting) => {
    expect(submissionWhile(submitting)._tag).toBe(
      FoldkitSubmission.submissionWhile(submitting)._tag,
    );
  });
});
