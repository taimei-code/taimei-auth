import { describe, expect, test } from "bun:test";
import { Effect, Option, Schema } from "effect";
import { UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { Story } from "effect/ui/testing";

import {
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

const MESSAGE = "送れませんでした";

describe("Submission の helper", () => {
  test.each([
    [Submission.Idle(), false, Submission.Idle(), Option.none()],
    [Submission.Submitting(), true, Submission.Submitting(), Option.none()],
    [Submission.Rejected({ message: MESSAGE }), false, Submission.Idle(), Option.some(MESSAGE)],
  ])("%o の、送信中か・失敗を消した状態・失敗の文言", (submission, submitting, cleared, maybeMessage) => {
    expect(isSubmitting(submission)).toBe(submitting);
    expect(withoutRejection(submission)).toEqual(cleared);
    expect(maybeRejectedMessage(submission)).toEqual(maybeMessage);
  });

  test("submissionWhile は、送信中なら Submitting、違えば Idle を返す", () => {
    expect(submissionWhile(true)).toEqual(Submission.Submitting());
    expect(submissionWhile(false)).toEqual(Submission.Idle());
  });
});

describe("submissionOf", () => {
  test("送信中は、失敗が在っても無くても Submitting を返す", () => {
    expect(submissionOf(true, Option.some(MESSAGE))).toEqual(Submission.Submitting());
    expect(submissionOf(true, Option.none())).toEqual(Submission.Submitting());
  });

  test("送信中でなく失敗が在れば、その文言の Rejected を返し、無ければ Idle を返す", () => {
    expect(submissionOf(false, Option.some(MESSAGE))).toEqual(
      Submission.Rejected({ message: MESSAGE }),
    );
    expect(submissionOf(false, Option.none())).toEqual(Submission.Idle());
  });
});
