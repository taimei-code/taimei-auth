import { describe, expect, test } from "bun:test";
import { toDisplayText } from "../sanitize";

const clean: (s: string) => string = toDisplayText;

describe("toDisplayText", () => {
  test.each([
    ["日本語と空白は残る", "山田 太郎", "山田 太郎"],
    ["ASCII は残る", "John Smith Jr.", "John Smith Jr."],
    ["絵文字は残る", "開発チーム🚀", "開発チーム🚀"],
    ["異体字セレクタの付いた漢字は、字形ごと残る", "葛\u{E0100}城", "葛\u{E0100}城"],
    ["絵文字の見た目を選ぶ U+FE0F は残る", "❤\uFE0F", "❤\uFE0F"],
    ["外字 (私用領域) は残る", "\uE000田", "\uE000田"],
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
    ["左から右の印 U+200E は除く", "a\u200Eb", "ab"],
    ["アラビア文字の向きの印 U+061C は除く", "a\u061Cb", "ab"],
    ["行の区切り U+2028 は除く", "a\u2028b", "ab"],
    ["段落の区切り U+2029 は除く", "a\u2029b", "ab"],
    ["soft hyphen U+00AD は除く", "a\u00ADb", "ab"],
    ["word joiner U+2060 は除く", "a\u2060b", "ab"],
    ["モンゴル文字の母音の区切り U+180E は除く", "a\u180Eb", "ab"],
    ["空白に見えるハングルの埋め草 U+3164 は除く", "a\u3164b", "ab"],
    ["空白に見える点字 U+2800 は除く", "a\u2800b", "ab"],
    ["異体字セレクタだけの名前は空になる", "\uFE0F \u{E0100}\u200B\uFE0F", ""],
    [
      "1 つの文字に続く 2 つ目からの異体字セレクタは除く",
      "葛\u{E0100}\u{E0101}\u{E0102}",
      "葛\u{E0100}",
    ],
    ["tag の文字で作る旗は、黒い旗になる", "🏴\u{E0067}\u{E0062}\u{E007F}", "🏴"],
    ["書式の文字に入る、アラビア文字の番号の記号 U+0600 は除く", "\u0600\u0661", "\u0661"],
    ["tag の文字 U+E0061 は除く", "a\u{E0061}b", "ab"],
    [
      "surrogate の片割れは除き、間の文字が消えても見えない文字に合わさらない",
      "a\uDB40\u200B\uDC01b",
      "ab",
    ],
    ["前後の空白は落とす", "  山田 太郎  ", "山田 太郎"],
    ["見えない文字だけなら空になる", "\r\n\u202E\u200B", ""],
  ])("%s", (_, input, expected) => {
    expect(clean(input)).toBe(expected);
  });
});
