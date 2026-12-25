import { describe, expect } from "bun:test";
import { Cause, Data, Effect, Exit } from "effect";
import type { DbTx } from "@/db/transaction";
import { MembershipRepo } from "../repositories";
import { afterCommit, Transaction } from "../transaction";
import { dbSuite } from "./scenario";
import { TestDb } from "./test-db";

class Rejected extends Data.TaggedError("Rejected") {}

const P = "tx-test-";
const { it } = dbSuite(P);

const inTransaction = <A, E, R>(f: (tx: DbTx) => Effect.Effect<A, E, R>) =>
  Transaction.use((tx) => tx.run(f));

const seeded = Effect.fnUntraced(function* (name: string) {
  const db = yield* TestDb;
  const user = yield* db.seedUser(name);
  const companyId = yield* db.seedCompany(name);
  const insert = (tx: DbTx) =>
    MembershipRepo.use((repo) =>
      repo.insertMembership(
        { id: `${P}m-${name}`, userId: user.id, companyId, role: "MEMBER" },
        tx,
      ),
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
    const count = afterCommit(Effect.sync(() => void ran++));

    const exit = yield* Effect.exit(
      inTransaction(() => Effect.andThen(count, Effect.fail(rejected))),
    );
    expect([Exit.isFailure(exit), ran]).toEqual([true, 0]);

    yield* inTransaction(() => count);
    expect(ran).toBe(1);
  });
});
