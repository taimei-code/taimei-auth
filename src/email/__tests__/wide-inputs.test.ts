import { describe } from "bun:test";
import { joined, property } from "../../__tests__/wide-inputs";
import { toDisplayText } from "../sanitize";

describe("メールに出す文字", () => {
  const PIECES = [
    "😀",
    "\u{e0061}",
    "\udb40",
    "\udc01",
    "\0",
    "\r\n",
    "\u009f",
    "\u00ad",
    "\u061c",
    "\u200b",
    "\u200e",
    "\u2028",
    "\u2029",
    "\u202e",
    "\u2060",
    "\u2069",
    "\u034f",
    "\u115f",
    "\u2800",
    "\u3164",
    "\uffa0",
    "\ufe0f",
    "\u{e0100}",
    "\ufeff",
    ...Array.from("a名 "),
  ] as const;

  property(
    "メールに出す名前に、制御文字、書式の文字、行と段落の区切り、surrogate の片割れ、見えない文字、文字に付かない異体字セレクタは残らず、もう一度通しても変わらない",
    joined([...PIECES], 8),
    (raw) => {
      const shown = toDisplayText(raw);
      return (
        !/[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}\u034f\u115f\u2800\u3164\uffa0]|(^|[\s\ufe0f\u{e0100}])[\ufe0f\u{e0100}]/u.test(
          shown,
        ) && toDisplayText(shown) === shown
      );
    },
  );
});
