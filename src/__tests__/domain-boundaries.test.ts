import { describe, expect, test } from "bun:test";
import { statSync } from "node:fs";
import { basename } from "node:path";
import { Schema } from "effect";
import { writeWebDomainProjects } from "../../scripts/web-domain-projects";
import { decodeJson, showConfig } from "./config-invariant-helpers";
import { readRepoFile, repoFiles } from "./source-scan";

writeWebDomainProjects();

const DomainProject = Schema.Struct({
  references: Schema.optionalKey(Schema.Array(Schema.Struct({ path: Schema.String }))),
});

const projectPath = (name: string) => `web/domain-projects/${name}.json`;

const referencesOf = (name: string) =>
  (decodeJson(DomainProject, readRepoFile(projectPath(name))).references ?? []).map(({ path }) =>
    basename(path, ".json"),
  );

const reachableFrom = (name: string, reached = new Set<string>()): ReadonlySet<string> => {
  if (reached.has(name)) return reached;
  reached.add(name);
  for (const referenced of referencesOf(name)) reachableFrom(referenced, reached);
  return reached;
};

const importableFrom = (project: string) =>
  [...reachableFrom(project)].flatMap((name) => showConfig(projectPath(name)).files);

describe("web の domain の project が import できる file は、references から推移的に届く project の file だけである (ADR-0025)", () => {
  test.each([
    ["web/src/shared/failure-message.ts", "直接参照している shared の file"],
    ["web/src/auth/sign-in-client.ts", "account を通して届く auth の file"],
  ])("invitation の project からは %s を import できる (%s)", (file) => {
    expect(importableFrom("invitation")).toContain(file);
  });

  test.each([
    ["invitation", "web/src/mfa/mfa-code.ts", "invitation から mfa の file"],
    ["company", "web/src/account/pages/Profile.ts", "company の直下から account の page"],
    ["shared", "web/src/auth/sign-in-client.ts", "shared から auth の file"],
    ["auth", "web/src/account/current-company.ts", "auth から account の file (domain の循環)"],
    ["app.account", "web/src/app/auth/route.ts", "/account の application から /auth の route"],
    ["app.auth", "web/src/app/account/route.ts", "/auth の application から /account の route"],
  ])("%s の project からは %s を import できない (%s)", (project, file) => {
    expect(repoFiles(file)).toEqual([file]);
    expect(importableFrom(project)).not.toContain(file);
  });
});

test("domain の project の表は、中身が変わらなければ file を書き直さない (並べて流した試験が、書いている途中の JSON を読む)", () => {
  const writtenAt = () => writeWebDomainProjects().map((path) => statSync(path).mtimeMs);
  expect(writtenAt()).toEqual(writtenAt());
});
