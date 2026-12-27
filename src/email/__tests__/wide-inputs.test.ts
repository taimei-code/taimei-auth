import { describe } from "bun:test";
import { joined, property } from "../../__tests__/wide-inputs";
import { toDisplayText } from "../sanitize";

describe("メールに出す文字", () => {
  const PIECES = [
    "😀",
    "\ud83d",
    "\0",
    "\r\n",
    "\u001f",
    "\u007f",
    "\u009f",
    "\u200b",
    "\u200d",
    "\ufeff",
    "\u202a",
    "\u202e",
    "\u2066",
    "\u2069",
    ...Array.from("a名 "),
  ] as const;

  property(
    "メールに出す名前に、改行などの制御文字、幅の無い文字、bidi の上書きと分離の文字は残らず、もう一度通しても変わらない",
    joined([...PIECES], 8),
    (raw) => {
      const shown = toDisplayText(raw);
      return (
        !/[\p{Cc}\u200b-\u200d\u202a-\u202e\u2066-\u2069\ufeff]/u.test(shown) &&
        toDisplayText(shown) === shown
      );
    },
  );
});
