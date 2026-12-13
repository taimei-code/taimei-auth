import { mkdir } from "node:fs/promises";
import { OpenApi } from "effect/http-api";
import type { Fixture } from "./fixtures";

const sourceDir = new URL("../../src/", import.meta.url).pathname;
export const variantsDir = new URL("../../.variants/", import.meta.url).pathname;

const SOURCES = ["contract.ts", "fixtures.ts", "handlers.ts"] as const;

export const buildVariant = async (fixture: Fixture) => {
  const dir = `${variantsDir}${fixture.name}/`;
  await mkdir(dir, { recursive: true });
  for (const file of SOURCES) {
    let text = await Bun.file(`${sourceDir}${file}`).text();
    for (const edit of fixture.edits.filter((candidate) => candidate.file === file)) {
      if (!text.includes(edit.from)) {
        throw new Error(`${fixture.name}: ${file} に置き換える元が無い: ${edit.from}`);
      }
      text = text.replace(edit.from, edit.to);
    }
    await Bun.write(`${dir}${file}`, text);
  }
  const contract: typeof import("../../src/contract") = await import(`${dir}contract.ts`);
  const handlers: typeof import("../../src/handlers") = await import(`${dir}handlers.ts`);
  await Bun.write(
    `${dir}openapi.json`,
    JSON.stringify(OpenApi.fromApi(contract.ConsumerApi), null, 2),
  );
  return {
    dir,
    api: contract.ConsumerApi,
    openapi: `${dir}openapi.json`,
    handler: handlers.makeConsumerApiHandler().handler,
  };
};
