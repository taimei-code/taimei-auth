import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { Schema } from "effect";

import { readPackageJson, REPO_ROOT } from "./config-invariant-helpers";
import { repoFiles } from "./source-scan";

const readRepoFile = (file: string) => readFileSync(path.join(REPO_ROOT, file), "utf8");

const devDependencies = readPackageJson().devDependencies ?? {};
const installedFoldkitVersion = devDependencies.foldkit ?? "";

const PackageVersion = Schema.fromJsonString(Schema.Struct({ version: Schema.String }));
const subtreePackageVersion = (packageDir: string) =>
  Schema.decodeSync(PackageVersion)(
    readRepoFile(`repos/foldkit/packages/${packageDir}/package.json`),
  ).version;

const AgentSettings = Schema.fromJsonString(
  Schema.Struct({
    claudeMdExcludes: Schema.Array(Schema.String),
    skillOverrides: Schema.Record(Schema.String, Schema.String),
  }),
);

const agentSettings = Schema.decodeSync(AgentSettings)(readRepoFile(".claude/settings.json"));

const upstreamSkillNames = () =>
  repoFiles(":(glob)repos/**/.claude/skills/*/SKILL.md").map((file) =>
    path.basename(path.dirname(file)),
  );

const upstreamInstructionDocuments = () =>
  repoFiles(":(glob)repos/**/CLAUDE.md", ":(glob)repos/**/AGENTS.md");

const isExcludedFromAutoLoad = (file: string) =>
  agentSettings.claudeMdExcludes.some((glob) =>
    new Bun.Glob(glob).match(path.join(REPO_ROOT, file)),
  );

describe("agent が読む Foldkit の subtree は、入れた版と一致する", () => {
  test("package.json の foldkit は範囲を持たない版で固定する", () => {
    expect(installedFoldkitVersion).toMatch(/^\d+\.\d+\.\d+$/);
  });

  test.each([
    ["foldkit", "foldkit"],
    ["@foldkit/ui", "ui"],
  ])("repos/foldkit の subtree の %s は、入れた版と一致する", (packageName, packageDir) => {
    expect(subtreePackageVersion(packageDir)).toBe(devDependencies[packageName] ?? "");
  });

  test.each([
    "FOLDKIT.md",
    "web/FOLDKIT.md",
    "web/.mcp.json",
  ])("Foldkit の scaffold が置く %s を repo に持ち込まない", (file) => {
    expect(existsSync(path.join(REPO_ROOT, file))).toBe(false);
  });

  test("repo の .mcp.json に Foldkit の DevTools の MCP server を足さない", () => {
    expect(readRepoFile(".mcp.json")).not.toMatch(/foldkit/i);
  });
});

describe("写した Foldkit の repo は、この repo の agent の設定と噛み合う", () => {
  test("repo は agent の skill を持たない (Foldkit と fallow の 4 つの skill は、事前登録したアブレーションで書いた code の得点を上げなかった。ADR-0033)", () => {
    expect(repoFiles(":(glob).claude/skills/**")).toEqual([]);
  });

  test("repos/ の下の .claude/skills が持つ上流の skill は、どれも .claude/settings.json の skillOverrides で off にする (上流の repo を保守するための skill で、この repo の作業には使わない)", () => {
    const upstream = upstreamSkillNames();
    expect(upstream.length).toBeGreaterThan(0);
    expect(upstream.filter((name) => agentSettings.skillOverrides[name] !== "off")).toEqual([]);
  });

  test("repos/ の下の CLAUDE.md と AGENTS.md は、どれも .claude/settings.json の claudeMdExcludes で自動の読み込みから外す (上流の文書は、この repo に無い dir で Effect を調べさせる)", () => {
    const documents = upstreamInstructionDocuments();
    expect(documents.length).toBeGreaterThan(0);
    expect(documents.filter((file) => !isExcludedFromAutoLoad(file))).toEqual([]);
  });
});
