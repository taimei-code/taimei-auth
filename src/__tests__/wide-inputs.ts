import { expect, test } from "bun:test";
import { Arbitrary, Effect, Schema } from "effect";

const RUNS = Number(process.env.PROPERTY_RUNS ?? "2000");

export const property = <A>(
  title: string,
  inputs: Arbitrary.Arbitrary<A>,
  holds: (input: A) => boolean | Effect.Effect<boolean>,
  isAccepted: (input: A) => boolean = () => true,
): void =>
  test(title, async () => {
    let acceptedInputs = 0;
    const holdsWithoutThrowing = (input: A) =>
      Effect.suspend(() => {
        acceptedInputs += Number(isAccepted(input));
        const held = holds(input);
        return Effect.isEffect(held) ? held : Effect.succeed(held);
      }).pipe(Effect.catchDefect(() => Effect.succeed(false)));
    const result = await Effect.runPromise(
      Arbitrary.checkEffect(inputs, holdsWithoutThrowing, { runs: RUNS, size: 24, seed: 1 }),
    );
    expect(Arbitrary.formatCheckFailure(result)).toBeUndefined();
    expect(acceptedInputs).toBeGreaterThan(0);
  });

export const oneOf = <const Values extends readonly [string | number, ...(string | number)[]]>(
  values: Values,
) => Arbitrary.schema(Schema.Literals(values));

export const joined = (
  pieces: readonly [string, ...string[]],
  maxLength: number,
): Arbitrary.Arbitrary<string> =>
  Arbitrary.array(oneOf(pieces), { maxLength }).pipe(Arbitrary.map((parts) => parts.join("")));
