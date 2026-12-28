declare const displayTextBrand: unique symbol;
export type DisplayText = string & { readonly [displayTextBrand]: true };

const CONTROL_FORMAT_OR_INVISIBLE_EXCEPT_GLYPH_SELECTOR =
  /[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}\u2800]|(?!\p{Variation_Selector})\p{Default_Ignorable_Code_Point}/gu;
const GLYPH_SELECTOR_WITHOUT_GLYPH = /(?<![^\s\p{Variation_Selector}])\p{Variation_Selector}/gu;

export const toDisplayText = (s: string): DisplayText =>
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- DisplayText の印は見えない文字を除く toDisplayText だけが付ける
  s
    .replace(CONTROL_FORMAT_OR_INVISIBLE_EXCEPT_GLYPH_SELECTOR, "")
    .replace(GLYPH_SELECTOR_WITHOUT_GLYPH, "")
    .trim() as DisplayText;
