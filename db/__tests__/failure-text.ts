export const failureOf = async (run: () => PromiseLike<unknown>) =>
  run().then(
    () => undefined,
    (e: unknown) => String(e instanceof Error ? (e.cause ?? e) : e),
  );
