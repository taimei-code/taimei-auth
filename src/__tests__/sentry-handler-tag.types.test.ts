import { expect, test } from "bun:test";
import { httpApiErrorReporterLayer } from "../handlers/reporter-http-api";
import { captureCause } from "../sentry";

const misspelledTag = () =>
  // @ts-expect-error Sentry の handler tag は表に並べた名前しか書けない
  captureCause({ tags: { handler: "spaAPI" } });

const unlistedReporter = () =>
  // @ts-expect-error HTTP API の reporter も、表に無い handler の名前を受けない
  httpApiErrorReporterLayer("unlistedApi");

const otherTags = () => captureCause({ tags: { handler: "runRoute", component: "any-name" } });

test("Sentry の handler tag は表に並べた名前しか書けず、ほかの tag の名前は自由に書ける (型の検査は typecheck が行う)", () => {
  expect([misspelledTag, unlistedReporter, otherTags]).toBeArray();
});
