import { describe, expect, test } from "bun:test";
import { databaseTarget, requireLocalDatabase } from "../testing/local-database";
import { prepareNonProductionTables } from "../testing/non-production-tables";
import { postgresTtlStore } from "../testing/ttl-store";

const local = (hostname: string) => ({ _tag: "Local", hostname }) as const;
const remote = (hostname: string | null) => ({ _tag: "Remote", hostname }) as const;
const at = (host: string, query = "") => `postgres://u:p@${host}:5432/auth${query}`;

test.each([
  ["未設定", undefined, { _tag: "Unset" }],
  ["空文字", "", { _tag: "Unset" }],
  ["localhost", at("localhost"), local("localhost")],
  ["127.0.0.1", at("127.0.0.1"), local("127.0.0.1")],
  ["[::1]", at("[::1]"), local("[::1]")],
  ["compose の service の名前", at("auth-postgres"), local("auth-postgres")],
  ["compose の container の名前", at("taimei-auth-postgres"), local("taimei-auth-postgres")],
  ["大文字の host", at("LOCALHOST"), local("localhost")],
  ["local でない host", at("db.example.com"), remote("db.example.com")],
  [
    "query の host が local でない (pg は query の host を優先する)",
    at("localhost", "?host=db.example.com"),
    remote("db.example.com"),
  ],
  ["query の host が local", at("db.example.com", "?host=localhost"), local("localhost")],
  ["query の host が空", at("db.example.com", "?host="), remote("db.example.com")],
  ["URL として読めない値", "not a url", remote(null)],
])("DATABASE_URL の向き先の判定: %s", (_, url, target) => {
  expect<unknown>(databaseTarget(url)).toEqual(target);
});

describe("本番以外の DB への書き込みは、local と確かめた値を受け取ってからにする", () => {
  test.each([
    "localhost",
    "auth-postgres",
    "taimei-auth-postgres",
  ])("host が %s の URL は受ける", (hostname) => {
    expect(requireLocalDatabase(at(hostname))).toEqual(local(hostname));
  });

  test("local でない host は host を message に含めて、未設定はそのまま throw する", () => {
    expect(() => requireLocalDatabase(at("db.example.com"))).toThrow("db.example.com");
    expect(() => requireLocalDatabase(undefined)).toThrow();
  });

  test("確かめた値なしでは、本番以外の表の準備と TTL store を呼べない (typecheck が固定する)", () => {
    const callWithoutCheck = () => [
      // @ts-expect-error
      prepareNonProductionTables(),
      // @ts-expect-error
      postgresTtlStore(),
    ];
    expect(callWithoutCheck).toBeFunction();
  });
});
