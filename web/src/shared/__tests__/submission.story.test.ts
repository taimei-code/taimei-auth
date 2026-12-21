import { describe, expect, test } from "bun:test";
import { Effect, Option, Schema } from "effect";
import { UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { Story } from "effect/ui/testing";

import * as FoldkitSubmission from "../foldkit/submission";
import {
  countSubmitting,
  isSubmitting,
  maybeRejectedMessage,
  Submission,
  submissionOf,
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

describe("countSubmitting", () => {
  test.each([
    [[]],
    [[true]],
    [[false]],
    [[true, false, true]],
    [[false, false]],
    [[true, true, true]],
  ])("%p を旧い形と同じ件数で数える", (flags) => {
    expect(countSubmitting(flags)).toBe(FoldkitSubmission.countSubmitting(flags));
  });

  test("true の件数だけを返す", () => {
    expect(countSubmitting([true, false, true, false, false])).toBe(2);
  });
});

describe("submissionOf", () => {
  test.each([
    [true, Option.none<string>()],
    [true, Option.some("送れませんでした")],
    [false, Option.none<string>()],
    [false, Option.some("送れませんでした")],
  ])("送信中 %p・失敗 %o は旧い形と同じ状態になる", (submitting, maybeRejection) => {
    const next = submissionOf(submitting, maybeRejection);
    const old = FoldkitSubmission.submissionOf(submitting, maybeRejection);
    expect({ tag: next._tag, message: maybeRejectedMessage(next) }).toEqual({
      tag: old._tag,
      message: FoldkitSubmission.maybeRejectedMessage(old),
    });
  });

  test("送信中は失敗が在っても Submitting を返す", () => {
    expect(submissionOf(true, Option.some("送れませんでした"))).toEqual(Submission.Submitting());
  });

  test("送信中でなく失敗が在れば、その文言の Rejected を返し、無ければ Idle を返す", () => {
    expect(submissionOf(false, Option.some("送れませんでした"))).toEqual(
      Submission.Rejected({ message: "送れませんでした" }),
    );
    expect(submissionOf(false, Option.none())).toEqual(Submission.Idle());
  });
});
