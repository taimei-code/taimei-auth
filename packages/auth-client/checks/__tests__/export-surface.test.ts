import { afterAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Effect, Schema } from "effect";
import {
  describeRemovedExport,
  type ExportSurface,
  type Meaning,
  readExportSurface,
  removedExports,
} from "../export-surface";

const AUTH_CLIENT_ROOT = join(import.meta.dir, "../..");

const surface = (
  subpaths: Readonly<Record<string, Readonly<Record<string, ReadonlyArray<Meaning>>>>>,
): ExportSurface =>
  new Map(
    Object.entries(subpaths).map(([subpath, names]) => [
      subpath,
      new Map(Object.entries(names).map(([name, meanings]) => [name, new Set(meanings)])),
    ]),
  );

const BASE = surface({
  ".": { createAuthClient: ["value"], Role: ["value", "type"], SessionData: ["type"] },
  "./cookie": { getSessionToken: ["value"] },
});

describe("SDK の subpath の export を消す、名前を変える、値を型だけにする変更は、base にあって head に無い (subpath, 名前, 意味) として返る", () => {
  test("変更が無ければ空である", () => {
    expect(removedExports(BASE, BASE)).toEqual([]);
  });

  test("root の export を 1 つ消すと、その 1 件を返す", () => {
    const head = surface({
      ".": { Role: ["value", "type"], SessionData: ["type"] },
      "./cookie": { getSessionToken: ["value"] },
    });

    expect(removedExports(BASE, head)).toEqual([
      { subpath: ".", name: "createAuthClient", meaning: "value" },
    ]);
  });

  test("subpath の export を 1 つ消すと、その 1 件を返す", () => {
    const head = surface({
      ".": { createAuthClient: ["value"], Role: ["value", "type"], SessionData: ["type"] },
      "./cookie": {},
    });

    expect(removedExports(BASE, head)).toEqual([
      { subpath: "./cookie", name: "getSessionToken", meaning: "value" },
    ]);
  });

  test("名前を変えると、古い名前を消した 1 件を返す", () => {
    const head = surface({
      ".": { createClient: ["value"], Role: ["value", "type"], SessionData: ["type"] },
      "./cookie": { getSessionToken: ["value"] },
    });

    expect(removedExports(BASE, head)).toEqual([
      { subpath: ".", name: "createAuthClient", meaning: "value" },
    ]);
  });

  test("export を足すだけの変更は空である", () => {
    const head = surface({
      ".": {
        createAuthClient: ["value"],
        Role: ["value", "type"],
        SessionData: ["type"],
        createOtherClient: ["value"],
      },
      "./cookie": { getSessionToken: ["value"] },
      "./consumer-api": { ConsumerApi: ["value", "type"] },
    });

    expect(removedExports(BASE, head)).toEqual([]);
  });

  test("値の export を型だけにすると、値の 1 件を返す", () => {
    const head = surface({
      ".": { createAuthClient: ["type"], Role: ["value", "type"], SessionData: ["type"] },
      "./cookie": { getSessionToken: ["value"] },
    });

    expect(removedExports(BASE, head)).toEqual([
      { subpath: ".", name: "createAuthClient", meaning: "value" },
    ]);
  });

  test("値と型を兼ねる export を型だけにすると値の 1 件、値だけにすると型の 1 件を返す", () => {
    const typeOnly = surface({
      ".": { createAuthClient: ["value"], Role: ["type"], SessionData: ["type"] },
      "./cookie": { getSessionToken: ["value"] },
    });
    const valueOnly = surface({
      ".": { createAuthClient: ["value"], Role: ["value"], SessionData: ["type"] },
      "./cookie": { getSessionToken: ["value"] },
    });

    expect(removedExports(BASE, typeOnly)).toEqual([
      { subpath: ".", name: "Role", meaning: "value" },
    ]);
    expect(removedExports(BASE, valueOnly)).toEqual([
      { subpath: ".", name: "Role", meaning: "type" },
    ]);
  });

  test("subpath ごと消すと、その subpath の名前をすべて返す", () => {
    const head = surface({
      ".": { createAuthClient: ["value"], Role: ["value", "type"], SessionData: ["type"] },
    });

    expect(removedExports(BASE, head)).toEqual([
      { subpath: "./cookie", name: "getSessionToken", meaning: "value" },
    ]);
  });

  test("返す順は subpath、名前、値が先で型が後である", () => {
    const head = surface({});

    expect(removedExports(BASE, head).map(describeRemovedExport)).toEqual([
      ". の Role (値) が無い",
      ". の Role (型) が無い",
      ". の SessionData (型) が無い",
      ". の createAuthClient (値) が無い",
      "./cookie の getSessionToken (値) が無い",
    ]);
  });
});

const fixtureDirectories: string[] = [];

afterAll(() => {
  for (const directory of fixtureDirectories) rmSync(directory, { recursive: true, force: true });
});

const fixtureRoot = ({
  exports,
  declarations,
}: {
  readonly exports: Readonly<Record<string, string>>;
  readonly declarations: Readonly<Record<string, string>>;
}) => {
  const root = mkdtempSync(join(tmpdir(), "export-surface-fixture-"));
  fixtureDirectories.push(root);
  mkdirSync(join(root, "api"));
  writeFileSync(
    join(root, "package.json"),
    JSON.stringify({
      exports: Object.fromEntries(
        Object.entries(exports).map(([subpath, types]) => [subpath, { types }]),
      ),
    }),
  );
  for (const [file, source] of Object.entries(declarations)) {
    writeFileSync(join(root, "api", file), source);
  }
  return root;
};

const readSurface = (root: string) => Effect.runPromise(readExportSurface(root));

const meaningsOfNames = (read: ExportSurface, subpath: string) =>
  Object.fromEntries(
    [...(read.get(subpath) ?? [])].map(([name, meanings]) => [name, [...meanings].sort()]),
  );

describe("api/*.d.ts の写しから、subpath ごとの export の名前と意味 (値、型) を読む", () => {
  test("値だけ、型だけ、値と型を兼ねる class と enum を、意味ごとに読み分ける", async () => {
    const root = fixtureRoot({
      exports: { ".": "./dist/index.d.ts" },
      declarations: {
        "index.d.ts": [
          "export declare const VALUE_ONLY = 1;",
          "export declare function valueFunction(): void;",
          "export type TypeOnly = { readonly a: string };",
          "export interface InterfaceOnly { readonly a: string }",
          "export declare class Both {}",
          "export declare enum Direction { Up = 0 }",
          "export declare const Merged: { readonly a: 1 };",
          "export type Merged = typeof Merged;",
          "",
        ].join("\n"),
      },
    });

    expect(meaningsOfNames(await readSurface(root), ".")).toEqual({
      VALUE_ONLY: ["value"],
      valueFunction: ["value"],
      TypeOnly: ["type"],
      InterfaceOnly: ["type"],
      Both: ["type", "value"],
      Direction: ["type", "value"],
      Merged: ["type", "value"],
    });
  });

  test("型だけを持つ namespace は型として、値を持つ namespace は値と型として読む (Foo.X の形で型の位置から使える)", async () => {
    const root = fixtureRoot({
      exports: { ".": "./dist/index.d.ts" },
      declarations: {
        "index.d.ts": [
          "export declare namespace TypesOnly { type X = 1 }",
          "export declare namespace WithValue { const x: 1 }",
          "",
        ].join("\n"),
      },
    });

    expect(meaningsOfNames(await readSurface(root), ".")).toEqual({
      TypesOnly: ["type"],
      WithValue: ["type", "value"],
    });
  });

  test("別の file からの再 export は、元の宣言の意味で読む (値の再 export は値、型の再 export は型)", async () => {
    const root = fixtureRoot({
      exports: { ".": "./dist/index.d.ts", "./server": "./dist/server.d.ts" },
      declarations: {
        "index.d.ts": [
          'export { createClient, type ClientOptions, Settings } from "./server";',
          'export type { Settings as SettingsType } from "./server";',
          "",
        ].join("\n"),
        "server.d.ts": [
          "export declare const createClient: () => void;",
          "export type ClientOptions = { readonly a: string };",
          "export declare class Settings {}",
          "",
        ].join("\n"),
      },
    });

    const read = await readSurface(root);

    expect(meaningsOfNames(read, ".")).toEqual({
      createClient: ["value"],
      ClientOptions: ["type"],
      Settings: ["type", "value"],
      SettingsType: ["type"],
    });
    expect(meaningsOfNames(read, "./server")).toEqual({
      createClient: ["value"],
      ClientOptions: ["type"],
      Settings: ["type", "value"],
    });
  });

  test("辿れない file からの再 export は値と型の両方として読む (base と head で同じ扱いになる)。type を付けた名前は型だけである", async () => {
    const root = fixtureRoot({
      exports: { ".": "./dist/index.d.ts" },
      declarations: {
        "index.d.ts": 'export { Generated, type GeneratedType } from "./gen/missing";\n',
      },
    });

    expect(meaningsOfNames(await readSurface(root), ".")).toEqual({
      Generated: ["type", "value"],
      GeneratedType: ["type"],
    });
  });

  test("元の宣言を変えずに、再 export を型だけの形 (export type、export { type })、または型だけの import の再 export にすると、型だけとして読む", async () => {
    const forms = [
      'export type { Settings } from "./server";',
      'export { type Settings } from "./server";',
      'import type { Settings } from "./server";\nexport { Settings };',
      'export type * as Namespaced from "./server";\nimport type { Settings } from "./server";\nexport { Settings };',
    ];
    const meanings = await Promise.all(
      forms.map(async (index) => {
        const root = fixtureRoot({
          exports: { ".": "./dist/index.d.ts" },
          declarations: {
            "index.d.ts": `${index}\n`,
            "server.d.ts": "export declare class Settings {}\n",
          },
        });
        return meaningsOfNames(await readSurface(root), ".")["Settings"];
      }),
    );

    expect(meanings).toEqual(forms.map(() => ["type"]));
  });

  test("元の宣言を変えずに、値の再 export を型だけの再 export にすると、base と比べて値を消した変更になる", async () => {
    const declarations = { "server.d.ts": "export declare class Settings {}\n" };
    const base = fixtureRoot({
      exports: { ".": "./dist/index.d.ts" },
      declarations: { ...declarations, "index.d.ts": 'export { Settings } from "./server";\n' },
    });
    const head = fixtureRoot({
      exports: { ".": "./dist/index.d.ts" },
      declarations: {
        ...declarations,
        "index.d.ts": 'export type { Settings } from "./server";\n',
      },
    });

    expect(removedExports(await readSurface(base), await readSurface(head))).toEqual([
      { subpath: ".", name: "Settings", meaning: "value" },
    ]);
  });

  test("型だけに変えた再 export は、base と比べて値を消した変更になる", async () => {
    const base = fixtureRoot({
      exports: { ".": "./dist/index.d.ts" },
      declarations: {
        "index.d.ts": 'export { Settings } from "./server";\n',
        "server.d.ts": "export declare class Settings {}\n",
      },
    });
    const head = fixtureRoot({
      exports: { ".": "./dist/index.d.ts" },
      declarations: {
        "index.d.ts": 'export type { Settings } from "./server";\n',
        "server.d.ts": "export type Settings = { readonly a: string };\n",
      },
    });

    expect(removedExports(await readSurface(base), await readSurface(head))).toEqual([
      { subpath: ".", name: "Settings", meaning: "value" },
    ]);
  });

  test("types が ./dist/<name>.d.ts でない subpath があると、読めないとして失敗する", async () => {
    const root = fixtureRoot({
      exports: { ".": "./src/index.d.ts" },
      declarations: { "index.d.ts": "export declare const a = 1;\n" },
    });

    expect(await Effect.runPromise(Effect.flip(readExportSurface(root)))).toMatchObject({
      _tag: "ExportSurfaceUnreadable",
    });
  });

  test("api/ に写しが無い subpath があると、読めないとして失敗し、理由に無い file を書く (CI の行だけで原因が分かる)", async () => {
    const root = fixtureRoot({
      exports: { ".": "./dist/index.d.ts" },
      declarations: {},
    });

    const failure = await Effect.runPromise(Effect.flip(readExportSurface(root)));

    expect(failure._tag).toBe("ExportSurfaceUnreadable");
    expect(failure.reason).toContain("index.d.ts");
  });

  test("package.json が無い root は、読めないとして失敗し、理由に読めなかった path を書く", async () => {
    const root = mkdtempSync(join(tmpdir(), "export-surface-fixture-"));
    fixtureDirectories.push(root);

    const failure = await Effect.runPromise(Effect.flip(readExportSurface(root)));

    expect(failure._tag).toBe("ExportSurfaceUnreadable");
    expect(failure.reason).toContain("package.json");
  });
});

describe("今の SDK の api/*.d.ts", () => {
  test("package.json の exports のすべての subpath が、どれも export を持つ", async () => {
    const { exports } = Schema.decodeUnknownSync(
      Schema.fromJsonString(
        Schema.Struct({
          exports: Schema.Record(Schema.String, Schema.Struct({ types: Schema.String })),
        }),
      ),
    )(readFileSync(join(AUTH_CLIENT_ROOT, "package.json"), "utf8"));
    const read = await readSurface(AUTH_CLIENT_ROOT);

    expect([...read.keys()]).toEqual(Object.keys(exports));
    for (const names of read.values()) expect(names.size).toBeGreaterThan(0);
  });

  test("root は buildAuthLoginUrl を値、BuildAuthLoginUrlOptions を型、ConsumerApi は ./consumer-api の値と型として読む", async () => {
    const read = await readSurface(AUTH_CLIENT_ROOT);

    expect(read.get(".")?.get("buildAuthLoginUrl")).toEqual(new Set(["value"]));
    expect(read.get(".")?.get("BuildAuthLoginUrlOptions")).toEqual(new Set(["type"]));
    expect(read.get("./consumer-api")?.get("ConsumerApi")).toEqual(new Set(["value", "type"]));
  });
});
