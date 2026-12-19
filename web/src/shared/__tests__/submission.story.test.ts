import { describe, expect, test } from "bun:test";
import { Effect, Schema } from "effect";
import { UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { Story } from "effect/ui/testing";

import { Submission } from "../submission";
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
