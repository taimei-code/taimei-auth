import { describe, expect, test } from "bun:test";
import { Option, Schema } from "effect";
import { RedirectTarget, SignInParams } from "../sign-in-params";

const accepts = (schema: typeof SignInParams | typeof RedirectTarget, input: unknown) =>
  Option.isSome(Schema.decodeUnknownOption(schema)(input));

const APP = "https://app.taimei-code.com/";
const ofLength = (length: number) => APP + "a".repeat(length - APP.length);
const app = { service_name: "taimei", redirect_url: `${APP}dashboard` } as const;

describe("sign-in の query の検査", () => {
  test.each([
    ["service_name と redirect_url の組", app],
    ["sign_up_url も持つ組", { ...app, sign_up_url: `${APP}signup` }],
    [
      "accounts の auth の host",
      { service_name: "accounts", redirect_url: "https://auth.taimei-code.com/account" },
    ],
    ["2048 文字の redirect_url", { ...app, redirect_url: ofLength(2048) }],
  ])("%s は受ける", (_, input) => {
    expect(accepts(SignInParams, input)).toBe(true);
  });

  test.each([
    ["未知の service_name", { ...app, service_name: "unknown" }],
    ["大文字を含む service_name", { ...app, service_name: "Taimei" }],
    ["allowlist の外の redirect_url", { ...app, redirect_url: "https://evil.com/" }],
    [
      "他の service の host の redirect_url",
      { ...app, redirect_url: "https://auth.taimei-code.com/" },
    ],
    ["allowlist の外の sign_up_url", { ...app, sign_up_url: "https://evil.com/signup" }],
    ["空の redirect_url", { ...app, redirect_url: "" }],
    ["2049 文字の redirect_url", { ...app, redirect_url: ofLength(2049) }],
  ])("%s は拒む", (_, input) => {
    expect(accepts(SignInParams, input)).toBe(false);
  });
});

describe("戻り先の組の検査", () => {
  test("allowlist の中の組は同じ 2 項目で返る", () => {
    expect(Schema.decodeSync(RedirectTarget)(app)).toEqual(app);
  });

  test("2048 文字の redirect_url は受ける", () => {
    expect(accepts(RedirectTarget, { ...app, redirect_url: ofLength(2048) })).toBe(true);
  });

  test.each([
    ["allowlist の外の redirect_url", { ...app, redirect_url: "https://evil.example.com/" }],
    ["service_name だけ", { service_name: "taimei" }],
    ["redirect_url だけ", { redirect_url: app.redirect_url }],
    ["2049 文字の redirect_url", { ...app, redirect_url: ofLength(2049) }],
  ])("%s は拒む", (_, input) => {
    expect(accepts(RedirectTarget, input)).toBe(false);
  });
});
