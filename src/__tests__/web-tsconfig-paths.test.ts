import { expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { Schema } from "effect";
import { decodeJsonc, REPO_ROOT, UnknownRecord } from "./config-invariant-helpers";

const WebTsconfigCompilerOptions = Schema.Struct({
  compilerOptions: Schema.Struct({
    jsx: Schema.optionalKey(Schema.Unknown),
    exactOptionalPropertyTypes: Schema.optionalKey(Schema.Unknown),
  }),
});

const DomainProject = Schema.Struct({
  extends: Schema.String,
  compilerOptions: Schema.optionalKey(
    Schema.Struct({ exactOptionalPropertyTypes: Schema.optionalKey(Schema.Unknown) }),
  ),
});

const webTsconfigText = () => readFileSync(join(REPO_ROOT, "web/tsconfig.json"), "utf8");

test("web/tsconfig.json の @core/* は ./src/* を先に、../src/* を後に置く (tsc は tsconfig の位置を基準に 2 つ目で、bun test は repo root を基準に 1 つ目で repo の src/ に当たる。../src/* を先に置くと、bun が repo の親 dir から兄弟 repo の src/ に解決し得る。vite は vite.config.ts の alias で解決する)", () => {
  expect(decodeJsonc(UnknownRecord, webTsconfigText())).toMatchObject({
    compilerOptions: { paths: { "@core/*": ["./src/*", "../src/*"] } },
  });
});

test("web/tsconfig.json は JSX を有効にしない (画面は Foldkit の view で書く。.tsx に JSX を書くと型エラーになる)", () => {
  const { compilerOptions } = decodeJsonc(WebTsconfigCompilerOptions, webTsconfigText());
  expect(compilerOptions.jsx).toBeNull();
});

test("web/tsconfig.json は exactOptionalPropertyTypes を有効にし、domain ごとの project はどれも base.json を通して受け継ぎ、上書きしない (省略できる欄に undefined を渡すと型エラーにする。flag を消しても型検査は緩むだけで落ちないので、ここで止める)", () => {
  const web = decodeJsonc(WebTsconfigCompilerOptions, webTsconfigText());
  expect(web.compilerOptions.exactOptionalPropertyTypes).toBe(true);
  const projectDir = join(REPO_ROOT, "web/domain-projects");
  const projects = readdirSync(projectDir)
    .filter((name) => name.endsWith(".json") && name !== "index.json")
    .map((name) => ({
      name,
      config: decodeJsonc(DomainProject, readFileSync(join(projectDir, name), "utf8")),
    }));
  expect(projects.length).toBeGreaterThan(1);
  for (const { name, config } of projects) {
    expect({ name, extends: config.extends }).toEqual({
      name,
      extends: name === "base.json" ? "../tsconfig.json" : "./base.json",
    });
    expect({ name, compilerOptions: config.compilerOptions ?? {} }).not.toMatchObject({
      compilerOptions: { exactOptionalPropertyTypes: expect.anything() },
    });
  }
});
