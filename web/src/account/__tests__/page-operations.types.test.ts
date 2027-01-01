import { expect, test } from "bun:test";
import { Option } from "effect";

import { isSubmitting, Submission } from "../../shared/submission";
import { notAnOperation, reportingOperations } from "../page-operations";

type ScreenModel = Readonly<{ draft: string; saving: Submission; resending: Submission }>;

const idle: ScreenModel = {
  draft: "",
  saving: Submission.Idle(),
  resending: Submission.Idle(),
};

test("Model の欄を 1 つでも挙げ忘れるか、Model に無い欄を挙げると型エラーになる (typecheck で検査する)", () => {
  const forgetting = () =>
    // @ts-expect-error resending を、送信中かどうかにも、操作でない欄にも分けていない
    reportingOperations<ScreenModel>({ draft: notAnOperation, saving: isSubmitting });
  const naming = () =>
    reportingOperations<ScreenModel>({
      draft: notAnOperation,
      saving: isSubmitting,
      resending: isSubmitting,
      // @ts-expect-error sending という欄は Model に無い
      sending: isSubmitting,
    });
  const mistaking = () =>
    reportingOperations<ScreenModel>({
      // @ts-expect-error draft は文字列で、送信中かどうかを答えられない
      draft: Option.isSome,
      saving: isSubmitting,
      resending: isSubmitting,
    });
  const unnamed = () =>
    // @ts-expect-error 型引数を省くと、渡した欄だけが Model だと推論されて挙げ忘れに気づけない
    reportingOperations({ saving: isSubmitting });
  expect([forgetting, naming, mistaking, unnamed]).toHaveLength(4);
});

test.each([
  ["どの欄も送信中でなければ、操作中でない", idle, false],
  ["送信中の欄が 1 つあれば、操作中である", { ...idle, resending: Submission.Submitting() }, true],
  ["操作でない欄の値は、操作中かどうかに関わらない", { ...idle, draft: "書きかけ" }, false],
])("%s", (_, model, expected) => {
  const { report } = reportingOperations<ScreenModel>({
    draft: notAnOperation,
    saving: isSubmitting,
    resending: isSubmitting,
  });
  expect(report(model)).toBe(expected);
});
