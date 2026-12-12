declare const checkedByGuard: unique symbol;

export type Verified<T> = T & { readonly [checkedByGuard]: T };

export const verified = <T>(value: T): Verified<T> =>
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Verified の印は guard の検査を通した値にだけ付ける
  value as Verified<T>;
