import { expect, test } from "bun:test";
import { Exit, Schema } from "effect";
import { OpenApi } from "effect/http-api";
import { SpaApi } from "../spa-contract";
import { IsoDateTime, WireStruct } from "../spa-contract-schemas";

const decodes = (value: string) => Exit.isSuccess(Schema.decodeExit(IsoDateTime)(value));

test("SPA の契約の日時は ISO 8601 の日時だけを受け、Date が日付として読める数字や日付だけの値を拒む", () => {
  expect(
    ["2026-03-04T20:00:00.000Z", "2026-03-04T20:00:00Z", "2026-03-05T05:00:00+09:00"].map(decodes),
  ).toEqual([true, true, true]);
  expect(["1", "2026", "2026-03-04", "not a date", ""].map(decodes)).toEqual([
    false,
    false,
    false,
    false,
    false,
  ]);
});

test("SPA の契約の日時は、Date#toISOString と同じ文字列に encode する", () => {
  const instant = "2026-11-02T03:04:05.678Z";

  expect(Schema.encodeSync(IsoDateTime)(Schema.decodeSync(IsoDateTime)(instant))).toBe(instant);
});

test("SPA の契約の struct は wire の欄を snake_case で書き、encode は宣言に無い欄を落とす (handler は行をそのまま返し、招待の token のような欄はここで落ちる)", () => {
  const Row = WireStruct({ companyId: Schema.String, joinedAt: IsoDateTime });
  const row = { companyId: "co", joinedAt: new Date("2026-11-02T03:04:05.678Z"), token: "secret" };

  const wire = Schema.encodeUnknownSync(Schema.toCodecJson(Row))(row);

  expect(wire).toEqual({ company_id: "co", joined_at: "2026-11-02T03:04:05.678Z" });
  expect(Schema.decodeSync(Schema.toCodecJson(Row))(wire)).toEqual({
    companyId: "co",
    joinedAt: row.joinedAt,
  });
});

const NAMED_BY_WEBAUTHN = [
  "attestationObject",
  "authenticatorAttachment",
  "authenticatorData",
  "authenticatorSelection",
  "clientDataJSON",
  "clientExtensionResults",
  "credProps",
  "displayName",
  "excludeCredentials",
  "pubKeyCredParams",
  "rawId",
  "requireResidentKey",
  "residentKey",
  "rpId",
  "userHandle",
  "userVerification",
];
const NAMED_BY_VERCEL_BLOB = ["clientPayload", "clientToken"];

const propertyNamesIn = (schema: unknown): string[] => {
  if (typeof schema !== "object" || schema === null) return [];
  const entries: [string, unknown][] = Object.entries(schema);
  return entries.flatMap(([key, value]) => [
    ...(key === "properties" && typeof value === "object" ? Object.keys(value ?? {}) : []),
    ...propertyNamesIn(value),
  ]);
};

test("SPA の JSON の欄は、外の仕様が名前を決める物のほかは snake_case である (契約で WireStruct を使い忘れると、camelCase のまま出る)", () => {
  const camelCase = propertyNamesIn(OpenApi.fromApi(SpaApi)).filter((name) => /[A-Z]/.test(name));
  expect(new Set(camelCase)).toEqual(new Set([...NAMED_BY_WEBAUTHN, ...NAMED_BY_VERCEL_BLOB]));
});
