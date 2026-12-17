import { describe, expect, test } from "bun:test";
import { Schema } from "effect";
import { CompanyId } from "../consumer-api";

const isCompanyId = Schema.is(CompanyId);
const BODY = "A".repeat(23);

describe("契約の CompanyId は cmp_ と、英数字・_・- の 24 文字だけを受け付ける", () => {
  test.each([
    `cmp_${BODY}a`,
    `cmp_${BODY}_`,
    `cmp_${BODY}-`,
    `cmp_${BODY}9`,
  ])("%s を受け付ける", (value) => {
    expect(isCompanyId(value)).toBe(true);
  });

  test.each([
    [`cmp_${BODY}`, "23 文字"],
    [`cmp_${BODY}aa`, "25 文字"],
    [`mbr_${BODY}a`, "接頭辞が違う"],
    [`cmp_${BODY}.`, "許さない文字"],
    [`cmp_${BODY}あ`, "ASCII の外の文字"],
    [` cmp_${BODY}a`, "前に空白"],
    ["", "空"],
  ])("%s (%s) を拒む", (value) => {
    expect(isCompanyId(value)).toBe(false);
  });
});
