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
    const counting = (input: A) => {
      acceptedInputs += Number(isAccepted(input));
      return holds(input);
    };
    const result = await Effect.runPromise(
      Arbitrary.checkEffect(inputs, counting, { runs: RUNS, size: 24, seed: 1 }),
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
