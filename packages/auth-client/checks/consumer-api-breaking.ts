import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { Cause, Effect, Match, Predicate, Schema } from "effect";
import { HttpApi } from "effect/http-api";

import { type BreakingChange, breakingChangesBetween } from "./breaking-changes";

const NO_BREAKING = 0;
const FOUND_BREAKING = 100;
const CANNOT_JUDGE = 2;

const SDK_SOURCE = "packages/auth-client/src";

const repo = fileURLToPath(new URL("../../..", import.meta.url));
const HEAD_CONTRACT = Bun.resolveSync("../src/consumer-api", import.meta.dir);
const CONTRACT = relative(repo, HEAD_CONTRACT);
const cacheDir = join(repo, "packages/auth-client/node_modules/.cache");

class BaseUnreadable extends Schema.TaggedError<BaseUnreadable>()("BaseUnreadable", {
  ref: Schema.String,
  reason: Schema.String,
}) {}

class BaseUnavailable extends Schema.TaggedError<BaseUnavailable>()("BaseUnavailable", {
  ref: Schema.String,
  reason: Schema.String,
}) {}

const reasonOf = (cause: unknown) => (cause instanceof Error ? cause.message : String(cause));

const scratchDir = Effect.acquireRelease(
  Effect.promise(async () => {
    await mkdir(cacheDir, { recursive: true });
    return mkdtemp(join(cacheDir, "consumer-api-base-"));
  }),
  (dir) => Effect.promise(() => rm(dir, { recursive: true, force: true })),
);

const extractBase = (ref: string, dir: string) =>
  Effect.try({
    try: () => {
      const commit = Bun.spawnSync(
        ["git", "rev-parse", "--verify", "--quiet", "--end-of-options", `${ref}^{commit}`],
        { cwd: repo, stdout: "pipe", stderr: "pipe" },
      );
      const archive = Bun.spawnSync(
        ["git", "archive", commit.stdout.toString().trim(), "--", SDK_SOURCE],
        { cwd: repo, stdout: "pipe", stderr: "pipe" },
      );
      const extracted = Bun.spawnSync(["tar", "-x", "-C", dir], {
        stdin: archive.stdout,
        stderr: "pipe",
      });
      if (commit.exitCode !== 0 || archive.exitCode !== 0 || extracted.exitCode !== 0) {
        throw new Error(
          `${ref} の ${SDK_SOURCE} を取り出せない: ${archive.stderr.toString()}${extracted.stderr.toString()}`,
        );
      }
    },
    catch: (cause) => new BaseUnavailable({ ref, reason: reasonOf(cause) }),
  });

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

const reportCannotJudge = (message: string) =>
  Effect.sync(() => {
    console.error(`consumer の API 契約の検査は判定できない: ${message}`);
    return CANNOT_JUDGE;
  });

const compareAgainst = Effect.fnUntraced(
  function* (ref: string) {
    const dir = yield* scratchDir;
    yield* extractBase(ref, dir);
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

const main = (ref: string | undefined) =>
  ref === undefined
    ? reportCannotJudge(
        "usage: bun packages/auth-client/checks/consumer-api-breaking.ts <base ref>",
      )
    : compareAgainst(ref).pipe(
        Effect.catchTag("BaseUnavailable", ({ ref, reason }) =>
          reportCannotJudge(`${ref} の契約を取り出せない (${reason})`),
        ),
        Effect.catchTag("UnsupportedKinds", ({ kinds }) =>
          reportCannotJudge(
            `検査が対応していない schema の種類: ${kinds.join(", ")}。breaking-changes.ts の SUPPORTED_KINDS と、その種類の fixture を足す`,
          ),
        ),
        Effect.catchCause((cause) => reportCannotJudge(Cause.pretty(cause))),
      );

process.exit(await Effect.runPromise(main(process.argv[2])));
