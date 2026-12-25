import { afterAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import {
  compareApiCopies,
  EXPORT_LIST,
  OPENAPI_COPY,
  openApiBreaks,
  REPO_ROOT,
  removedExports,
} from "../compare-api-copies";

const TEXT = { type: "string" };
const SHORT_TEXT = { type: "string", maxLength: 64 };

const struct = (
  properties: Readonly<Record<string, unknown>>,
  required: ReadonlyArray<string> = Object.keys(properties),
) => ({ type: "object", properties, required, additionalProperties: false });

const tagged = (tag: string) => struct({ _tag: { type: "string", enum: [tag] } });

const jsonBody = (schema: unknown) => ({ content: { "application/json": { schema } } });

const DENIED = { $ref: "#/components/schemas/Denied" };

type Parts = {
  readonly path: string;
  readonly operationId: string;
  readonly parameters: ReadonlyArray<unknown>;
  readonly request: unknown;
  readonly answer: unknown;
  readonly failures: Readonly<Record<string, unknown>>;
  readonly schemas: Readonly<Record<string, unknown>>;
  readonly otherOperations: Readonly<Record<string, unknown>>;
  readonly otherPaths: Readonly<Record<string, unknown>>;
  readonly version: string;
};

const BASE: Parts = {
  path: "/read",
  operationId: "g.read",
  parameters: [{ name: "cookie", in: "header", schema: TEXT, required: false }],
  request: struct({ id: SHORT_TEXT, memo: TEXT }, ["id"]),
  answer: struct({ name: TEXT, note: TEXT }, ["name"]),
  failures: { "401": jsonBody(DENIED) },
  schemas: { Denied: tagged("Denied") },
  otherOperations: {},
  otherPaths: {},
  version: "0.0.1",
};

const documentOf = (parts: Parts) =>
  JSON.stringify({
    openapi: "3.1.0",
    info: { title: "Api", version: parts.version },
    paths: {
      [parts.path]: {
        post: {
          operationId: parts.operationId,
          parameters: parts.parameters,
          requestBody: { ...jsonBody(parts.request), required: true },
          responses: { "200": jsonBody(parts.answer), ...parts.failures },
        },
        ...parts.otherOperations,
      },
      ...parts.otherPaths,
    },
    components: { schemas: parts.schemas, securitySchemes: {} },
    tags: [{ name: "g" }],
  });

type Row = {
  readonly name: string;
  readonly change: Partial<Parts>;
  readonly base?: Partial<Parts>;
};

const answerOf = (
  properties: Readonly<Record<string, unknown>>,
  required: ReadonlyArray<string> = ["name"],
) => ({ answer: struct(properties, required) });

const requestOf = (
  properties: Readonly<Record<string, unknown>>,
  required: ReadonlyArray<string> = ["id"],
) => ({ request: struct(properties, required) });

const variants = (...schemas: ReadonlyArray<unknown>) => ({ answer: { anyOf: schemas } });

const NODE = { $ref: "#/components/schemas/Node" };
const RECURSIVE: Partial<Parts> = {
  answer: NODE,
  schemas: { ...BASE.schemas, Node: struct({ next: NODE }, []) },
};

const HEADER = { name: "cookie", in: "header", schema: TEXT };
const RECORD = { type: "object", additionalProperties: TEXT };
const SHARED: Partial<Parts> = { request: DENIED, answer: DENIED };

const COMPATIBLE: Row[] = [
  { name: "同じ写し", change: {} },
  { name: "応答に任意の欄を足す", change: answerOf({ name: TEXT, note: TEXT, locale: TEXT }) },
  {
    name: "応答に必須の欄を足す",
    change: answerOf({ name: TEXT, note: TEXT, locale: TEXT }, ["name", "locale"]),
  },
  {
    name: "応答の配列の要素に欄を足す",
    change: { answer: { type: "array", items: struct({ id: TEXT, name: TEXT }) } },
    base: { answer: { type: "array", items: struct({ id: TEXT }) } },
  },
  {
    name: "応答の union の 1 つの形に欄を足す",
    change: variants(struct({ _tag: TEXT, at: TEXT }), tagged("B")),
    base: variants(struct({ _tag: TEXT }), tagged("B")),
  },
  {
    name: "失敗の schema に欄を足す",
    change: { schemas: { Denied: struct({ _tag: TEXT, hint: TEXT }) } },
    base: {
      schemas: { Denied: struct({ _tag: TEXT }) },
    },
  },
  { name: "要求に任意の欄を足す", change: requestOf({ id: SHORT_TEXT, memo: TEXT, locale: TEXT }) },
  {
    name: "任意の parameter を足す",
    change: { parameters: [...BASE.parameters, { ...HEADER, name: "trace", required: false }] },
  },
  {
    name: "path と、その path だけの schema を足す",
    change: {
      otherPaths: { "/ping": { get: { responses: { "200": jsonBody(DENIED) } } } },
      schemas: { ...BASE.schemas, Pong: tagged("Pong") },
    },
  },
  { name: "path に method を足す", change: { otherOperations: { get: { responses: {} } } } },
  { name: "自分を指す schema が変わらない", change: RECURSIVE, base: RECURSIVE },
];

const BREAKING: Row[] = [
  { name: "応答の欄を消す", change: answerOf({ name: TEXT }) },
  { name: "応答の欄の型を変える", change: answerOf({ name: { type: "boolean" }, note: TEXT }) },
  {
    name: "応答の任意の欄を必須にする",
    change: answerOf({ name: TEXT, note: TEXT }, ["name", "note"]),
  },
  { name: "応答の必須の欄を任意にする", change: answerOf({ name: TEXT, note: TEXT }, []) },
  {
    name: "応答の union に形を足す",
    change: variants(tagged("A"), tagged("B")),
    base: variants(tagged("A")),
  },
  {
    name: "応答の union から形を消す",
    change: variants(tagged("A")),
    base: variants(tagged("A"), tagged("B")),
  },
  {
    name: "record (欄を閉じていない object) に欄を足す",
    change: { answer: { ...RECORD, properties: { total: { type: "boolean" } } } },
    base: { answer: RECORD },
  },
  {
    name: "要求に必須の欄を足す",
    change: requestOf({ id: SHORT_TEXT, memo: TEXT, by: TEXT }, ["id", "by"]),
  },
  {
    name: "要求の任意の欄を必須にする",
    change: requestOf({ id: SHORT_TEXT, memo: TEXT }, ["id", "memo"]),
  },
  { name: "要求の欄を消す", change: requestOf({ id: SHORT_TEXT }) },
  { name: "要求の制約を強める", change: requestOf({ id: { ...TEXT, maxLength: 32 }, memo: TEXT }) },
  { name: "要求の制約をゆるめる", change: requestOf({ id: TEXT, memo: TEXT }) },
  {
    name: "要求と応答が共有する schema に必須の欄を足す",
    change: { ...SHARED, schemas: { Denied: struct({ _tag: TEXT, at: TEXT }) } },
    base: { ...SHARED, schemas: { Denied: struct({ _tag: TEXT }) } },
  },
  {
    name: "必須の parameter を足す",
    change: { parameters: [...BASE.parameters, { ...HEADER, name: "trace", required: true }] },
  },
  {
    name: "任意の parameter を必須にする",
    change: { parameters: [{ ...HEADER, required: true }] },
  },
  { name: "失敗の status を変える", change: { failures: { "403": jsonBody(DENIED) } } },
  {
    name: "失敗を足す",
    change: { failures: { ...BASE.failures, "423": jsonBody(tagged("Locked")) } },
  },
  { name: "失敗の tag を変える", change: { schemas: { Denied: tagged("Revoked") } } },
  { name: "path を変える", change: { path: "/reads" } },
  { name: "operationId を変える", change: { operationId: "g.fetch" } },
  { name: "paths と schemas の外 (info の version) を変える", change: { version: "0.0.2" } },
];

const breaksOf = ({ change, base }: Omit<Row, "name">) => {
  const before = { ...BASE, ...base };
  return openApiBreaks(documentOf(before), documentOf({ ...before, ...change }));
};

describe("OpenAPI の写しは、足してよい変更のほかの違いをすべて壊れとする", () => {
  test.each(COMPATIBLE)("壊れない: $name", (row) => {
    expect(breaksOf(row)).toEqual([]);
  });

  test.each(BREAKING)("壊れる: $name", (row) => {
    expect(breaksOf(row)).not.toEqual([]);
  });

  test("壊れは、どの operation のどこが変わったかを 1 件ずつ返す", () => {
    expect(breaksOf({ change: { path: "/reads" } })).toEqual(["POST /read: 無くなった"]);
    expect(breaksOf({ change: { failures: { "403": jsonBody(DENIED) } } })).toEqual([
      "POST /read: responses.401 が変わった",
      "POST /read: responses.403 が変わった",
    ]);
  });

  test("$ref の先が無い写しは、比べずに失敗する (中身の無い schema どうしを同じと読まない)", () => {
    expect(() => breaksOf({ change: { schemas: {} } })).toThrow("#/components/schemas/Denied");
  });
});

test("export の一覧は、base にあって今に無い行を壊れとし、足した行は見ない", () => {
  const base = ". a value\n. a type\n./sub b value\n";

  expect(removedExports(base, `${base}. c value\n`)).toEqual([]);
  expect(removedExports(base, ". a type\n./sub c value\n")).toEqual([
    "export が無くなった: . a value",
    "export が無くなった: ./sub b value",
  ]);
});

const repos: string[] = [];

afterAll(() => {
  for (const repo of repos) rmSync(repo, { recursive: true, force: true });
});

const git = (repo: string, ...args: ReadonlyArray<string>) => {
  const identity = ["-c", "user.name=test", "-c", "user.email=test@example.com"];
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([name]) => !name.startsWith("GIT_")),
  );
  const ran = Bun.spawnSync(
    ["git", ...identity, "-c", "commit.gpgsign=false", "-c", "core.hooksPath=/dev/null", ...args],
    { cwd: repo, env },
  );
  expect(ran.exitCode).toBe(0);
};

const PACKAGE_JSON = "packages/auth-client/package.json";

const writeInto = (repo: string, files: Readonly<Record<string, string>>) => {
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(repo, path)), { recursive: true });
    writeFileSync(join(repo, path), content);
  }
};

const COMMITTED = {
  [PACKAGE_JSON]: JSON.stringify({ version: "8.0.0" }),
  [OPENAPI_COPY]: documentOf(BASE),
  [EXPORT_LIST]: ". a value\n. b value\n",
};

const repoWith = (committed: Readonly<Record<string, string>>) => {
  const repo = mkdtempSync(join(tmpdir(), "compare-api-copies-"));
  repos.push(repo);
  writeInto(repo, committed);
  git(repo, "init", "--quiet");
  git(repo, "add", ".");
  git(repo, "commit", "--quiet", "-m", "base");
  return repo;
};

const BROKEN = { [OPENAPI_COPY]: documentOf({ ...BASE, path: "/reads" }) };

const compareAfter = (changed: Readonly<Record<string, string>>) => {
  const repo = repoWith(COMMITTED);
  writeInto(repo, changed);
  return compareApiCopies("HEAD", repo);
};

describe("base の ref の写しと今の写しを比べ、壊れていて SDK の major が同じなら落とす", () => {
  test("写しが base と同じなら exit 0", () => {
    expect(compareAfter({})).toEqual({ exitCode: 0, lines: ["SDK の互換: 破壊的変更なし"] });
  });

  test.each([
    ["契約が壊れる", BROKEN, "POST /read: 無くなった"],
    ["export が無くなる", { [EXPORT_LIST]: ". a value\n" }, "export が無くなった: . b value"],
  ])("%s と exit 1 で、壊れた所と major の上げ方を出す", (_, changed, found) => {
    const { exitCode, lines } = compareAfter(changed);

    expect(exitCode).toBe(1);
    expect(lines).toContain(found);
    expect(lines.at(-1)).toStartWith("::error::破壊的変更がある。SDK の major を上げる");
  });

  test("壊れていても、SDK の major が base より上なら exit 0", () => {
    const raised = { ...BROKEN, [PACKAGE_JSON]: JSON.stringify({ version: "9.0.0" }) };
    const { exitCode, lines } = compareAfter(raised);

    expect(exitCode).toBe(0);
    expect(lines.at(-1)).toStartWith("::notice::破壊的変更がある");
  });

  test("base に export の一覧が無ければ、比べていないと出して通す (一覧を足す変更が通る)", () => {
    const { [EXPORT_LIST]: list, ...withoutList } = COMMITTED;
    const repo = repoWith(withoutList);
    writeInto(repo, { [EXPORT_LIST]: list ?? "" });

    expect(compareApiCopies("HEAD", repo)).toEqual({
      exitCode: 0,
      lines: [
        `::notice::HEAD に ${EXPORT_LIST} が無いので、export の削除は比べていない`,
        "SDK の互換: 破壊的変更なし",
      ],
    });
  });

  test("ref が repo に無い時と、base に OpenAPI の写しが無い時は、判定できないので失敗する", () => {
    const repo = repoWith({ [PACKAGE_JSON]: COMMITTED[PACKAGE_JSON] });

    expect(() => compareApiCopies("no-such-ref", repo)).toThrow("no-such-ref");
    expect(() => compareApiCopies("HEAD", repo)).toThrow(OPENAPI_COPY);
  });

  test("CI が呼ぶ CLI は、判定できないと 0 以外で終わる", () => {
    const script = "packages/auth-client/checks/compare-api-copies.ts";
    const ran = Bun.spawnSync([process.execPath, script, "no-such-ref"], { cwd: REPO_ROOT });

    expect(ran.exitCode).not.toBe(0);
    expect(ran.stderr.toString()).toContain("no-such-ref");
  });
});
