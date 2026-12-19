import { expect, test } from "bun:test";

import { Submission } from "../submission";

type Equals<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;

type FoldkitSubmissionStates =
  | { readonly _tag: "Idle" }
  | { readonly _tag: "Submitting" }
  | { readonly _tag: "Rejected"; readonly message: string };

const sameStatesAsFoldkit: Equals<Submission, FoldkitSubmissionStates> = true;

// @ts-expect-error 失敗は文言を持つ
const _rejectedWithoutMessage: Submission = { _tag: "Rejected" };

test("Submission は旧い形と同じ、送信前・送信中・失敗の 3 つの状態を持つ (typecheck で検査する)", () => {
  expect(sameStatesAsFoldkit).toBe(true);
  expect(Object.keys(Submission.cases)).toEqual(["Idle", "Submitting", "Rejected"]);
});
