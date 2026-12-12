import { Exit } from "effect";

type OutcomeOf = { readonly case: string | undefined; readonly value?: unknown };
type ExitWith<O extends OutcomeOf> = Exit.Exit<{ readonly outcome: O }, unknown>;

const hasCase = <O extends OutcomeOf, C extends string>(
  outcome: O,
  outcomeCase: C,
): outcome is Extract<O, { readonly case: C }> => outcome.case === outcomeCase;

const valueOfCase = <O extends OutcomeOf, C extends string>(
  exit: ExitWith<O>,
  outcomeCase: C,
): Extract<O, { readonly case: C }>["value"] => {
  if (Exit.isSuccess(exit) && hasCase(exit.value.outcome, outcomeCase))
    return exit.value.outcome.value;
  throw new Error(`not ${outcomeCase}`);
};

export const okValueOf = <O extends OutcomeOf>(exit: ExitWith<O>) => valueOfCase(exit, "ok");
export const errorValueOf = <O extends OutcomeOf>(exit: ExitWith<O>) => valueOfCase(exit, "error");
