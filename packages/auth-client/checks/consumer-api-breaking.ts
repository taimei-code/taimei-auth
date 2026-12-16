import { join, relative } from "node:path";
import { Effect, Match, Predicate, Schema } from "effect";
import { HttpApi } from "effect/http-api";

import { extractBase, REPO_ROOT } from "./base-ref";
import { type BreakingChange, breakingChangesBetween } from "./breaking-changes";
import {
  exitCodeOfCheck,
  FOUND_BREAKING,
  NO_BREAKING,
  reasonOf,
  scratchDirectory,
} from "./check-cli";

const SDK_SOURCE = "packages/auth-client/src";

const HEAD_CONTRACT = Bun.resolveSync("../src/consumer-api", import.meta.dir);
const CONTRACT = relative(REPO_ROOT, HEAD_CONTRACT);
const cacheDir = join(REPO_ROOT, "packages/auth-client/node_modules/.cache");

class BaseUnreadable extends Schema.TaggedError<BaseUnreadable>()("BaseUnreadable", {
  ref: Schema.String,
  reason: Schema.String,
}) {}

const importContract = (path: string) =>
  Effect.tryPromise({
    try: async () => {
      const contract: unknown = await import(path);
      if (
        Predicate.hasProperty(contract, "ConsumerApi") &&
        HttpApi.isHttpApi(contract.ConsumerApi)
      ) {
        return contract.ConsumerApi;
      }
      throw new Error(`${path} は ConsumerApi を export しない`);
    },
    catch: reasonOf,
  });

const describeBreak = (found: BreakingChange) =>
  Match.valueTags(found, {
    RequestRejected: ({ endpoint, problems }) =>
      `${endpoint}: 変更後の server が base の要求を拒む (${problems.join("、")})`,
    ResponseUnreadable: ({ endpoint, problems }) =>
      `${endpoint}: base の client が変更後の応答を読めない (${problems.join("、")})`,
    UnknownResponse: ({ endpoint, response }) =>
      `${endpoint}: base の client が知らない応答 (${response})`,
    EndpointMissing: ({ endpoint }) => `${endpoint}: 変更後に無い`,
  });

const compareAgainst = Effect.fnUntraced(
  function* (ref: string) {
    const dir = yield* scratchDirectory(cacheDir, "consumer-api-base-");
    yield* extractBase(ref, [SDK_SOURCE], dir);
    const base = yield* importContract(join(dir, CONTRACT)).pipe(
      Effect.mapError((reason) => new BaseUnreadable({ ref, reason })),
    );
    const head = yield* importContract(HEAD_CONTRACT).pipe(Effect.orDie);
    const breaks = yield* breakingChangesBetween(base, head);
    if (breaks.length === 0) {
      console.log("consumer の API 契約: 破壊的変更なし");
      return NO_BREAKING;
    }
    for (const found of breaks) console.error(describeBreak(found));
    return FOUND_BREAKING;
  },
  Effect.scoped,
  Effect.catchTag("BaseUnreadable", ({ ref, reason }) =>
    Effect.sync(() => {
      console.error(
        `consumer の API 契約: ${ref} の契約を今の effect で読めない (${reason})。effect の版か契約の file の場所を変えた変更として扱う`,
      );
      return FOUND_BREAKING;
    }),
  ),
);

process.exit(
  await Effect.runPromise(
    exitCodeOfCheck({
      subject: "consumer の API 契約の検査",
      usage: "usage: bun packages/auth-client/checks/consumer-api-breaking.ts <base ref>",
      ref: process.argv[2],
      compareAgainst,
      describeFailure: Match.valueTags({
        BaseUnavailable: ({ ref, reason }) => `${ref} の契約を取り出せない (${reason})`,
        UnsupportedKinds: ({ kinds }) =>
          `検査が対応していない schema の種類: ${kinds.join(", ")}。breaking-changes.ts の SUPPORTED_KINDS と、その種類の fixture を足す`,
      }),
    }),
  ),
);
