import { expect, setSystemTime } from "bun:test";
import { Arbitrary, Effect, Schema } from "effect";
import { MemoryKvStore } from "../kv-store.memory";
import { ownKey } from "../ttl-key";
import { memoryBackend, type TtlStoreBackend } from "../ttl-store";
import { SESSION_RULE_KEY_PREFIX } from "./ttl-store-rules";
import { sessionTokenKeyOf } from "./test-ttl-store";

const START = Date.parse("2026-09-20T00:00:00Z");
const SECONDS = [0, 1, 59, 60, 61, 599, 600, 601, 3600] as const;

const COUNT_WINDOW_SECONDS = 60;
const ELAPSED_SECONDS_MOSTLY_WITHIN_A_WINDOW = [
  1, 30, 30, 30, 30, 59, 60, 61, 599, 600, 601, 3600,
] as const;

const Command = Schema.Struct({
  kind: Schema.Literals([
    "read",
    "set",
    "setForever",
    "delete",
    "take",
    "write",
    "end",
    "merge",
    "count",
    "count",
    "count",
    "forgetCount",
    "elapse",
    "elapse",
  ]),
  seconds: Schema.Literals(SECONDS),
  elapsedSeconds: Schema.Literals(ELAPSED_SECONDS_MOSTLY_WITHIN_A_WINDOW),
  windowFrom: Schema.Literals(["firstAttempt", "lastAttempt"]),
  revision: Schema.Literals([0, 1, 2]),
  updated: Schema.Literals([0, 1, 2]),
  tokens: Schema.Array(Schema.Literals(["a", "b", "c"])).check(Schema.isMaxLength(3)),
});
type Command = typeof Command.Type;

const commands = Arbitrary.array(Arbitrary.schema(Command), { minLength: 1, maxLength: 16 });

type Asked = {
  readonly backend: TtlStoreBackend;
  readonly command: Command;
  readonly value: ReturnType<typeof ownKey>;
  readonly list: ReturnType<typeof ownKey>;
  readonly count: ReturnType<typeof ownKey>;
  readonly session: ReturnType<typeof sessionTokenKeyOf>;
};

const copyOf = ({ updated, revision }: Command) =>
  JSON.stringify({
    session: { updatedAt: new Date(START + updated * 1000).toISOString() },
    user: { revision },
  });

const listOf = ({ tokens, seconds }: Command) =>
  JSON.stringify(tokens.map((token, n) => ({ token, expiresAt: Date.now() + seconds * 1000 + n })));

const ANSWERS: Readonly<Record<Command["kind"], (asked: Asked) => Promise<unknown>>> = {
  read: async ({ backend, value, list, count, session }) => [
    await backend.get(value),
    await backend.get(list),
    await backend.get(count),
    await backend.get(session),
  ],
  set: ({ backend, value, command }) =>
    backend.set(value, `v${command.seconds}'"\\`, command.seconds),
  setForever: ({ backend, value }) => backend.set(value, "forever"),
  delete: ({ backend, value }) => backend.delete(value),
  take: ({ backend, value }) => backend.getAndDelete(value),
  write: ({ backend, session, command }) =>
    backend.writeSession(session, copyOf(command), command.seconds),
  end: ({ backend, session }) => backend.endSession(session),
  merge: ({ backend, list, command }) => backend.mergeSessionIndex(list, listOf(command)),
  count: ({ backend, count, command }) =>
    backend.incrementRateWindow(count, COUNT_WINDOW_SECONDS, command.windowFrom),
  forgetCount: ({ backend, count }) => backend.delete(count),
  elapse: async () => undefined,
};

const answerTo = (backend: TtlStoreBackend, run: number, command: Command) =>
  ANSWERS[command.kind]({
    backend,
    command,
    value: ownKey("health", `ttl-rule-value-${run}`),
    list: ownKey("health", `ttl-rule-list-${run}`),
    count: ownKey("health", `ttl-rule-count-${run}`),
    session: sessionTokenKeyOf(`${SESSION_RULE_KEY_PREFIX}${String(run).padStart(25, "0")}`),
  });

type StoreUnderComparison = {
  readonly backend: TtlStoreBackend;
  readonly afterElapsing?: () => Promise<void>;
};

export const expectSameAnswersAsInMemory = async ({
  runs,
  open,
}: {
  readonly runs: number;
  readonly open: () => StoreUnderComparison;
}): Promise<void> => {
  let run = 0;
  const compare = async (sequence: readonly Command[]) => {
    run += 1;
    setSystemTime(new Date(START));
    const inMemory = memoryBackend(new MemoryKvStore());
    const { backend, afterElapsing } = open();
    const [first] = sequence;
    const readAtTheEnd = first === undefined ? [] : [{ ...first, kind: "read" as const }];
    for (const [step, command] of [...sequence, ...readAtTheEnd].entries()) {
      if (command.kind === "elapse") {
        setSystemTime(new Date(Date.now() + command.elapsedSeconds * 1000));
        await afterElapsing?.();
      }
      const expected = await answerTo(inMemory, run, command);
      const answered = await answerTo(backend, run, command);
      if (!Bun.deepEquals(answered, expected))
        throw new Error(
          `${step + 1} 番目の ${command.kind} の答えが ${Bun.inspect(answered)} で、in-memory の ${Bun.inspect(expected)} と違う`,
        );
    }
    return true;
  };
  try {
    const result = await Effect.runPromise(
      Arbitrary.checkEffect(
        commands,
        (sequence) => Effect.tryPromise({ try: () => compare(sequence), catch: String }),
        { runs, size: 16, seed: 1 },
      ),
    );
    expect(Arbitrary.formatCheckFailure(result)).toBeUndefined();
  } finally {
    setSystemTime();
  }
};
