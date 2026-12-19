import { expect, test } from "bun:test";
import type { Html } from "effect/ui/html";

import type { alertTextView } from "../ui/alert-text-view";
import type { buttonLinkView, buttonView } from "../ui/button-view";
import type { iconView, spinnerView } from "../ui/icon-view";
import type { inputView, searchInputView } from "../ui/input-view";

type TakesClass<T> = 0 extends 1 & T ? true : T extends { readonly class: unknown } ? true : false;

const builderTakesClass: TakesClass<Html.H<string>["button"]> = true;

const partsTakeClass: Readonly<Record<string, false>> = {
  buttonView: false satisfies TakesClass<ReturnType<typeof buttonView<string>>>,
  buttonLinkView: false satisfies TakesClass<ReturnType<typeof buttonLinkView<string>>>,
  inputView: false satisfies TakesClass<ReturnType<typeof inputView<string>>>,
  searchInputView: false satisfies TakesClass<ReturnType<typeof searchInputView<string>>>,
  alertTextView: false satisfies TakesClass<ReturnType<typeof alertTextView<string>>>,
  iconView: false satisfies TakesClass<ReturnType<typeof iconView<string>>>,
  spinnerView: false satisfies TakesClass<ReturnType<typeof spinnerView<string>>>,
};

test("共有の部品は完成した node を返し、呼び手は class を足せない (typecheck で検査する)", () => {
  expect(builderTakesClass).toBe(true);
  expect(Object.values(partsTakeClass)).not.toContain(true);
});
