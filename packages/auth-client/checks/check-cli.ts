import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { Cause, Effect } from "effect";

export const reasonOf = (cause: unknown) =>
  cause instanceof Error ? cause.message : String(cause);

export const NO_BREAKING = 0;
export const FOUND_BREAKING = 100;
export const CANNOT_JUDGE = 2;

export const scratchDirectory = (parent: string, prefix: string) =>
  Effect.acquireRelease(
    Effect.promise(async () => {
      await mkdir(parent, { recursive: true });
      return mkdtemp(join(parent, prefix));
    }),
    (dir) => Effect.promise(() => rm(dir, { recursive: true, force: true })),
  );

const ENDS_WITH_ASCII = /[!-~]$/;

export const exitCodeOfCheck = <E>({
  subject,
  usage,
  ref,
  breaksAgainst,
  describeFailure,
}: {
  readonly subject: string;
  readonly usage: string;
  readonly ref: string | undefined;
  readonly breaksAgainst: (ref: string) => Effect.Effect<ReadonlyArray<string>, E>;
  readonly describeFailure: (failure: E) => string;
}): Effect.Effect<number> => {
  const checkName = `${subject}${ENDS_WITH_ASCII.test(subject) ? " " : ""}の検査`;
  const reportCannotJudge = (message: string) =>
    Effect.sync(() => {
      console.error(`${checkName}は判定できない: ${message}`);
      return CANNOT_JUDGE;
    });
  const reportBreaks = (breaks: ReadonlyArray<string>) =>
    Effect.sync(() => {
      if (breaks.length === 0) {
        console.log(`${subject}: 破壊的変更なし`);
        return NO_BREAKING;
      }
      for (const found of breaks) console.error(found);
      return FOUND_BREAKING;
    });
  return ref === undefined
    ? reportCannotJudge(usage)
    : breaksAgainst(ref).pipe(
        Effect.flatMap(reportBreaks),
        Effect.catch((failure) => reportCannotJudge(describeFailure(failure))),
        Effect.catchCause((cause) => reportCannotJudge(Cause.pretty(cause))),
      );
};
