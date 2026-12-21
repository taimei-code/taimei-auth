import { expect, test } from "bun:test";
import type { Html } from "effect/ui/html";

import type { alertTextView, maybeAlertTextView } from "../ui/alert-text-view";
import type { buttonLinkView, buttonView } from "../ui/button-view";
import type { ConfirmationDialog } from "../ui/confirmation-dialog";
import type { dialogFooterView, dialogView } from "../ui/dialog-view";
import type { fileInputView } from "../ui/file-input-view";
import type { formView } from "../ui/form-view";
import type {
  dialogLoadingStatusView,
  fullScreenStatusView,
  iconView,
  listLoadingStatusView,
  loadingStatusView,
  spinnerView,
} from "../ui/icon-view";
import type { hiddenInputView, inputView, searchInputView } from "../ui/input-view";
import type { radioFieldsetView } from "../ui/radio-fieldset-view";
import type { compactSelectView, fieldSelectView } from "../ui/select-view";
import type { settingRowView } from "../ui/setting-row-view";
import type { noticeToastView } from "../ui/toast-view";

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
  formView: false satisfies TakesClass<ReturnType<typeof formView<string>>>,
  radioFieldsetView: false satisfies TakesClass<
    ReturnType<typeof radioFieldsetView<"a" | "b", string>>
  >,
  hiddenInputView: false satisfies TakesClass<ReturnType<typeof hiddenInputView<string>>>,
  maybeAlertTextView: false satisfies TakesClass<ReturnType<typeof maybeAlertTextView<string>>>,
  loadingStatusView: false satisfies TakesClass<ReturnType<typeof loadingStatusView<string>>>,
  fullScreenStatusView: false satisfies TakesClass<ReturnType<typeof fullScreenStatusView<string>>>,
  listLoadingStatusView: false satisfies TakesClass<
    ReturnType<typeof listLoadingStatusView<string>>
  >,
  dialogLoadingStatusView: false satisfies TakesClass<
    ReturnType<typeof dialogLoadingStatusView<string>>
  >,
  dialogView: false satisfies TakesClass<ReturnType<typeof dialogView<string>>>,
  dialogFooterView: false satisfies TakesClass<ReturnType<typeof dialogFooterView<string>>>,
  confirmationDialogView: false satisfies TakesClass<
    ReturnType<typeof ConfirmationDialog.view<string, string, string, string>>
  >,
  fileInputView: false satisfies TakesClass<ReturnType<typeof fileInputView<string>>>,
  compactSelectView: false satisfies TakesClass<ReturnType<typeof compactSelectView<string>>>,
  fieldSelectView: false satisfies TakesClass<ReturnType<typeof fieldSelectView<string>>>,
  settingRowView: false satisfies TakesClass<ReturnType<typeof settingRowView<string>>>,
  noticeToastView: false satisfies TakesClass<ReturnType<typeof noticeToastView<string, never>>>,
};

test("共有の部品は完成した node を返し、呼び手は class を足せない (typecheck で検査する)", () => {
  expect(builderTakesClass).toBe(true);
  expect(Object.values(partsTakeClass)).not.toContain(true);
});
