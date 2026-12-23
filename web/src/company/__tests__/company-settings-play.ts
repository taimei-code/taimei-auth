import { HtmlLocator } from "effect/ui/html/testing";
import { Locator } from "effect/ui/testing";

const button = (name: string) => HtmlLocator.role("button", { name });

const DELETION_DIALOG = HtmlLocator.role("dialog", { name: "事業所削除の確認" });
export const CONFIRM_DELETION = Locator.inside(DELETION_DIALOG, button("削除する"));
export const CANCEL_DELETION = button("キャンセル");
export const OPEN_DELETION = button("削除する");
