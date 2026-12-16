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

export const exitCodeOfCheck = <E>({
  subject,
  usage,
  ref,
  compareAgainst,
  describeFailure,
}: {
  readonly subject: string;
  readonly usage: string;
  readonly ref: string | undefined;
  readonly compareAgainst: (ref: string) => Effect.Effect<number, E>;
  readonly describeFailure: (failure: E) => string;
}): Effect.Effect<number> => {
  const reportCannotJudge = (message: string) =>
    Effect.sync(() => {
      console.error(`${subject}は判定できない: ${message}`);
      return CANNOT_JUDGE;
    });
  return ref === undefined
    ? reportCannotJudge(usage)
    : compareAgainst(ref).pipe(
        Effect.catch((failure) => reportCannotJudge(describeFailure(failure))),
        Effect.catchCause((cause) => reportCannotJudge(Cause.pretty(cause))),
      );
};
