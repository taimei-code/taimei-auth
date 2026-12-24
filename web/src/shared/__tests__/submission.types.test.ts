import { expect, test } from "bun:test";

import { Submission } from "../submission";

type Equals<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;

type ExpectedStates =
  | { readonly _tag: "Idle" }
  | { readonly _tag: "Submitting" }
  | { readonly _tag: "Rejected"; readonly message: string };

const hasExpectedStates: Equals<Submission, ExpectedStates> = true;

// @ts-expect-error 失敗は文言を持つ
const _rejectedWithoutMessage: Submission = { _tag: "Rejected" };

test("Submission は、送信前・送信中・失敗の 3 つの状態を持つ (typecheck で検査する)", () => {
  expect(hasExpectedStates).toBe(true);
  expect(Object.keys(Submission.cases)).toEqual(["Idle", "Submitting", "Rejected"]);
});
