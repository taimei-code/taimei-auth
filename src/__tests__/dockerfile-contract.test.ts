import { describe, expect, test } from "bun:test";
import { workspacePackageNames } from "./config-invariant-helpers";
import { readRepoFile } from "./source-scan";

const instructions = readRepoFile("Dockerfile")
  .split("\n")
  .map((line) => line.trim())
  .filter((line) => /^[A-Z]+\s/.test(line));

const positionOf = (instruction: RegExp) =>
  instructions.findIndex((line) => instruction.test(line));

const INSTALL = /^RUN .*\bbun install\b/;
const ALL_SOURCES = /^COPY \. \.$/;

describe("開発環境の image は、source を触っても依存を入れ直さない", () => {
  test("依存の install より前に写すのは、証明書と node と manifest だけである (source を写すと、1 行直すたびに install の layer が作り直しになる)", () => {
    const copiedBeforeInstall = instructions
      .slice(0, positionOf(INSTALL))
      .filter((line) => line.startsWith("COPY "));

    expect(new Set(copiedBeforeInstall)).toEqual(
      new Set([
        "COPY certs/ /opt/certs/",
        "COPY --from=node:22.23-bookworm-slim /usr/local/bin/node /usr/local/bin/node",
        "COPY package.json bun.lock ./",
        "COPY patches ./patches",
        ...workspacePackageNames().map(
          (name) => `COPY packages/${name}/package.json ./packages/${name}/package.json`,
        ),
      ]),
    );
  });

  test("source は install の後に全部を写し、build はその後に流す (file ごとに写すと、build が読む file を足した時に写し忘れて落ちる)", () => {
    const install = positionOf(INSTALL);
    const sources = positionOf(ALL_SOURCES);

    expect(install).toBeGreaterThan(0);
    expect(sources).toBeGreaterThan(install);
    expect(positionOf(/^RUN .*\bbun run build:web:non-production\b/)).toBeGreaterThan(sources);
  });
});

test(".dockerignore は、手元の秘密と、どの深さの node_modules と dist も外す (COPY . . が、秘密を image に写し、install した node_modules を host の物で上書きする)", () => {
  const ignored = readRepoFile(".dockerignore").split("\n");
  for (const pattern of ["**/.env*", "**/.dev.vars", "**/node_modules", "**/dist"]) {
    expect(ignored).toContain(pattern);
  }
});
