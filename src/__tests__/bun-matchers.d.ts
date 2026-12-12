import "bun:test";

declare const asymmetricMatch: unique symbol;

type AsymmetricMatch = { readonly [asymmetricMatch]: true };

declare module "bun:test" {
  interface AsymmetricMatchers {
    any(
      constructor: ((...args: never[]) => unknown) | (abstract new (...args: never[]) => unknown),
    ): AsymmetricMatch;
    anything(): AsymmetricMatch;
    arrayContaining<E>(arr: readonly E[]): AsymmetricMatch;
    objectContaining(obj: object): AsymmetricMatch;
    stringContaining(str: string): AsymmetricMatch;
    stringMatching(regex: string | RegExp): AsymmetricMatch;
    closeTo(num: number, numDigits?: number): AsymmetricMatch;
  }

  interface Matchers<T = unknown> {
    toContainEqual(expected: AsymmetricMatch): void;
  }
}
