import { describe, expect, test } from "bun:test";
import { Option } from "effect";

import {
  isSubmitting,
  maybeRejectedMessage,
  Submission,
  submissionOf,
  submissionWhile,
  withoutRejection,
} from "../submission";

const MESSAGE = "送れませんでした";
const REJECTED = Submission.Rejected({ message: MESSAGE });

describe("Submission", () => {
  test.each([
    [Submission.Idle(), false, Submission.Idle(), Option.none()],
    [Submission.Submitting(), true, Submission.Submitting(), Option.none()],
    [REJECTED, false, Submission.Idle(), Option.some(MESSAGE)],
  ])(
    "%o の、送信中か・失敗を消した状態・失敗の文言",
    (submission, submitting, cleared, message) => {
      expect(isSubmitting(submission)).toBe(submitting);
      expect(withoutRejection(submission)).toEqual(cleared);
      expect(maybeRejectedMessage(submission)).toEqual(message);
    },
  );

  test("送信中かと失敗の文言から状態を作り、送信中は失敗より先に立つ", () => {
    expect([submissionWhile(true), submissionWhile(false)]).toEqual([
      Submission.Submitting(),
      Submission.Idle(),
    ]);
    expect([
      submissionOf(true, Option.some(MESSAGE)),
      submissionOf(false, Option.some(MESSAGE)),
      submissionOf(false, Option.none()),
    ]).toEqual([Submission.Submitting(), REJECTED, Submission.Idle()]);
  });
});
