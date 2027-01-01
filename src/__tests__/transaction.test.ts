import { describe, expect } from "bun:test";
import { Cause, Data, Duration, Effect, Exit } from "effect";
import type { DbTx } from "@/db/transaction";
import { DbError } from "../errors";
import { MembershipRepo } from "../repositories";
import { afterCommit, Transaction } from "../transaction";
import { dbSuite } from "./scenario";
import { recordSentry } from "./sentry-recorder";
import { TestDb } from "./test-db";
import { withClock } from "./test-layers";

class Rejected extends Data.TaggedError("Rejected") {}

const P = "tx-test-";
const { it } = dbSuite(P);
const sentry = recordSentry();

const inTransaction = <A, E, R>(f: (tx: DbTx) => Effect.Effect<A, E, R>) =>
  Transaction.use((tx) => tx.run(f));

const seeded = Effect.fnUntraced(function* (name: string) {
  const db = yield* TestDb;
  const user = yield* db.seedUser(name);
  const companyId = yield* db.seedCompany(name);
  const insert = (tx: DbTx) =>
    MembershipRepo.use((repo) =>
      repo.insertMembership(tx, {
        id: `${P}m-${name}`,
        userId: user.id,
        companyId,
        role: "MEMBER",
      }),
    );
  const roleNow = Effect.map(db.readMembership(user.id, companyId), (row) => row?.role);
  return { insert, roleNow };
});

const rejected = new Rejected();
const boom = new Error("boom");

describe("Transaction.run", () => {
  it.each<[string, Effect.Effect<string, Rejected>, unknown, "MEMBER" | undefined]>([
    [
      "成功した callback は commit され、戻り値がそのまま返る",
      Effect.succeed("done"),
      "done",
      "MEMBER",
    ],
    [
      "callback の typed failure は rollback され、failure がそのまま E に載る",
      Effect.fail(rejected),
      rejected,
      undefined,
    ],
    [
      "callback の defect も rollback され、Exit の cause に同一 object が載る",
      Effect.die(boom),
      boom,
      undefined,
    ],
  ])("%s", function* ([, ending, result, role]) {
    const { insert, roleNow } = yield* seeded("ending");

    const exit = yield* Effect.exit(inTransaction((tx) => Effect.andThen(insert(tx), ending)));

    expect(Exit.isSuccess(exit) ? exit.value : Cause.squash(exit.cause)).toBe(result);
    expect(yield* roleNow).toBe(role);
  });

  it("commit が成功すると、tx の中で登録した effect を commit の後に登録順で実行する", function* () {
    const { insert, roleNow } = yield* seeded("after-commit");
    const seen: string[] = [];
    const record = (label: string) =>
      roleNow.pipe(
        Effect.orDie,
        Effect.map((role) => void seen.push(`${label}:${role ?? "absent"}`)),
      );

    yield* inTransaction((tx) =>
      insert(tx).pipe(
        Effect.tap(() => afterCommit(record("first"))),
        Effect.tap(() => afterCommit(record("second"))),
      ),
    );

    expect(seen).toEqual(["first:MEMBER", "second:MEMBER"]);
  });

  it("rollback した tx で登録した effect は実行しない", function* () {
    let ran = 0;
    const count = afterCommit(
      Effect.sync(() => {
        ran += 1;
      }),
    );

    const exit = yield* Effect.exit(
      inTransaction(() => Effect.andThen(count, Effect.fail(rejected))),
    );
    expect([Exit.isFailure(exit), ran]).toEqual([true, 0]);

    yield* inTransaction(() => count);
    expect(ran).toBe(1);
  });

  const deadlock = new DbError({ cause: new Error("query", { cause: { code: "40P01" } }) });
  const uniqueViolation = new DbError({ cause: new Error("query", { cause: { code: "23505" } }) });

  it.each<[string, readonly DbError[], number, readonly string[]]>([
    ["1 回だけ待ち合いで中断されると、やり直して成功する", [deadlock], 2, ["done"]],
    ["待ち合いが続くと、3 回目で諦めて失敗を返す", [deadlock, deadlock, deadlock], 3, []],
    ["待ち合いのほかの DB の失敗は、やり直さない", [uniqueViolation], 1, []],
  ])("%s", function* ([, failures, attempts, afterCommits]) {
    const seen: string[] = [];
    let attempt = 0;

    const exit = yield* Effect.exit(
      inTransaction(() =>
        afterCommit(Effect.sync(() => void seen.push("done"))).pipe(
          Effect.andThen(
            Effect.suspend(() => {
              const failure = failures[attempt++];
              return failure === undefined ? Effect.void : Effect.fail(failure);
            }),
          ),
        ),
      ),
    );

    expect([attempt, seen]).toEqual([attempts, [...afterCommits]]);
    expect(Exit.isSuccess(exit) ? undefined : Cause.squash(exit.cause)).toBe(
      afterCommits.length > 0 ? undefined : failures.at(-1),
    );
    expect(sentry.warnings().map(([, context]) => context?.tags?.component)).toEqual(
      failures.filter((failure) => failure === deadlock).map(() => "transaction-deadlock"),
    );
  });

  it("待ち合いで中断されると、相手が lock を取って進めるように、20 ミリ秒ほど、次は 40 ミリ秒ほど待ってからやり直す", function* () {
    const pauses: number[] = [];
    const recordingPauses = withClock(() => ({
      sleep: (duration) => Effect.sync(() => void pauses.push(Duration.toMillis(duration))),
    }));

    yield* inTransaction(() => Effect.fail(deadlock)).pipe(recordingPauses, Effect.exit);

    expect(pauses.map((pause) => Math.round(pause / 20))).toEqual([1, 2]);
  });
});
