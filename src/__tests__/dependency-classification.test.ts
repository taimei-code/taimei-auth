import { describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { Schema } from "effect";
import {
  decodeJson,
  readOxlintConfig,
  readPackageJson,
  UnknownRecord,
  workspacePackageNames,
} from "./config-invariant-helpers";
import { readRepoFile, REPO_ROOT, repoFiles } from "./source-scan";

test("root と SDK の package.json は @connectrpc と @bufbuild の package を持たない (consumer の問い合わせは契約の HttpApi で受ける。ADR-0035)", () => {
  const mentions = ["package.json", "packages/auth-client/package.json"].flatMap(
    (file) => readRepoFile(file).match(/"@(connectrpc|bufbuild)\/[^"]*"/g) ?? [],
  );
  expect(mentions).toEqual([]);
});

test.each(["@connectrpc/connect", "@bufbuild/protobuf"])(
  "%s は、ほかの依存が持ち込んでも、repo から解決できない",
  (name) => {
    expect(() => Bun.resolveSync(name, REPO_ROOT)).toThrow();
  },
);

test("oxlint は files の否定の glob を黙って無視するので、override の files に ! で始まる glob を書かない (除外は excludeFiles に書く)", () => {
  const files = (readOxlintConfig().overrides ?? []).flatMap((override) => override.files);
  expect(files.filter((pattern) => pattern.startsWith("!"))).toEqual([]);
});

test("WebAuthn の検証の library @simplewebauthn/server は、範囲でなく 1 つの版に固定して dependencies に置き、bun.lock もその版を解決する (ADR-0029)", () => {
  const pinned = readPackageJson().dependencies?.["@simplewebauthn/server"];
  expect(pinned).toMatch(/^\d+\.\d+\.\d+$/);
  expect(readRepoFile("bun.lock")).toContain(`"@simplewebauthn/server@${pinned}"`);
});

const InstalledPackage = Schema.Struct({ version: Schema.String });

const WRITE_STYLE_THROUGH_EFFECT_UI = `
  import { makeHost } from "./node_modules/effect/dist/ui/html/internal/dom.js";
  const host = makeHost({ ownerDocument: {} }, {});
  const attributes = [];
  const element = {
    localName: "div",
    style: {},
    getAttribute: () => null,
    setAttribute: (name) => attributes.push(name),
  };
  host.setAttr(element, "style", "position:fixed", undefined);
  host.setAttr(element, "id", "probe", undefined);
  console.log(JSON.stringify({ style: element.style, attributes }));
`;

describe("依存に当てる patch", () => {
  test("patchedDependencies の版は、入っている版と一致する。食い違うと bun install は警告だけを出し、patch を当てずに成功する", () => {
    const patched = Object.keys(readPackageJson().patchedDependencies ?? {});
    const installed = patched.map((key) => {
      const name = key.slice(0, key.lastIndexOf("@"));
      const manifest = readRepoFile(`node_modules/${name}/package.json`);
      return `${name}@${decodeJson(InstalledPackage, manifest).version}`;
    });
    expect(patched).toEqual(installed);
  });

  test("effect/ui は style を setAttribute でなく style.cssText で書く。setAttribute で書くと、CSP の style-src 'self' が dialog と通知の style を止める", () => {
    const { stdout, stderr } = spawnSync("bun", ["-e", WRITE_STYLE_THROUGH_EFFECT_UI], {
      cwd: REPO_ROOT,
      encoding: "utf8",
    });
    expect(stderr).toBe("");
    expect(decodeJson(UnknownRecord, stdout)).toEqual({
      style: { cssText: "position:fixed" },
      attributes: ["id"],
    });
  });
});

describe("repo は React に依存しない", () => {
  test("package.json に react・react-dom・@types/react・@react-email の依存が無い", () => {
    const manifests = [
      "package.json",
      ...workspacePackageNames().map((name) => `packages/${name}/package.json`),
    ];
    const dependsOnReact = /"(react|react-dom|@types\/react|@react-email\/[^"]+)"\s*:/;
    expect(manifests.filter((path) => dependsOnReact.test(readRepoFile(path)))).toEqual([]);
  });

  test("source に JSX を書く .tsx の file が無い", () => {
    const roots = ["src", "web", "testing", "e2e", "packages"];
    expect(repoFiles(...roots.map((root) => `:(glob)${root}/**/*.tsx`))).toEqual([]);
  });

  test("起動時に初期化される prismjs が lockfile に無い", () => {
    expect(readRepoFile("bun.lock")).not.toContain('"prismjs@');
  });
});
