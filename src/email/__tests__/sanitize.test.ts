import { describe, expect, test } from "bun:test";
import { toDisplayText } from "../sanitize";

const clean: (s: string) => string = toDisplayText;

describe("toDisplayText", () => {
  test.each([
    ["日本語と空白は残る", "山田 太郎", "山田 太郎"],
    ["ASCII は残る", "John Smith Jr.", "John Smith Jr."],
    ["絵文字は残る", "開発チーム🚀", "開発チーム🚀"],
    ["除く範囲の外の U+2070 は残る", "a\u2070b", "a\u2070b"],
    ["CR/LF (SMTP header の注入) は除く", "山田\r\nBcc: a@evil.com", "山田Bcc: a@evil.com"],
    ["C0 の上端 U+001F は除く", "a\u001Fb", "ab"],
    ["DEL U+007F は除く", "a\u007Fb", "ab"],
    ["C1 の上端 U+009F は除く", "a\u009Fb", "ab"],
    ["zero-width space U+200B は除く", "a\u200Bb", "ab"],
    ["zero-width joiner U+200D は除く", "a\u200Db", "ab"],
    ["BOM U+FEFF は除く", "a\uFEFFb", "ab"],
    ["LTR の埋め込み U+202A は除く", "a\u202Ab", "ab"],
    ["RTL override U+202E (表示名の偽装) は除く", "a\u202Eb", "ab"],
    ["isolate の端 U+2069 は除く", "a\u2069b", "ab"],
    ["前後の空白は落とす", "  山田 太郎  ", "山田 太郎"],
    ["見えない文字だけなら空になる", "\r\n\u202E\u200B", ""],
  ])("%s", (_, input, expected) => {
    expect(clean(input)).toBe(expected);
  });
});
