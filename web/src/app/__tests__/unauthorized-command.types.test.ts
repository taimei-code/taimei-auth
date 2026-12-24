import { expect, test } from "bun:test";
import { Effect } from "effect";
import { Command, UiSchema } from "effect/ui";

import { Unauthorized } from "@core/failures";

const LoadMessage = UiSchema.TaggedEnum({ CompletedLoad: {}, ExpiredSession: {} });

class Load extends Command.Service<Load>()("test/Load", { success: LoadMessage }) {}

const failingWithUnauthorized = Effect.fail(new Unauthorized()).pipe(
  Effect.as(LoadMessage.CompletedLoad()),
);

const layerLeavingUnauthorized = () =>
  // @ts-expect-error Unauthorized を message にし忘れた body は toLayer に渡せない
  Load.toLayer(() => failingWithUnauthorized);

const layerHandlingUnauthorized = () =>
  Load.toLayer(() =>
    failingWithUnauthorized.pipe(
      Effect.catchTag("Unauthorized", () => Effect.succeed(LoadMessage.ExpiredSession())),
    ),
  );

test("Command の body の失敗に Unauthorized が残ると toLayer に渡せない (typecheck で検査する)", () => {
  expect([layerLeavingUnauthorized, layerHandlingUnauthorized]).toHaveLength(2);
});
