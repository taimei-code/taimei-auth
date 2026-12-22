import { Deferred, Effect, Schema } from "effect";
import { Component, Feature, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { HtmlLocator, HtmlPlay } from "effect/ui/html/testing";
import { Locator } from "effect/ui/testing";

import { runOnTestHost } from "../../shared/__tests__/effect-ui-runners";
import { PageEvents } from "../page-contracts";

class ReopenedPage extends Feature.Service<ReopenedPage>()("account/ReopenedPage", {
  props: Schema.Struct({}),
  events: PageEvents,
}) {}

type LateFailure<Failure, Success> = Readonly<{
  pageLoading: (
    load: () => Effect.Effect<Failure | Success>,
  ) => Component.Mountable<{}, PageEvents>;
  lateFailure: Failure;
  currentSuccess: Success;
  shownAfterSuccess: string;
}>;

export const loadsStartedBeforeIgnoredLateFailure = <Failure, Success>({
  pageLoading,
  lateFailure,
  currentSuccess,
  shownAfterSuccess,
}: LateFailure<Failure, Success>): Promise<number> => {
  const lateLoad = Deferred.makeUnsafe<Failure | Success>();
  const currentLoad = Deferred.makeUnsafe<Failure | Success>();
  let started = 0;
  const load = () => {
    started += 1;
    return Deferred.await(started === 1 ? lateLoad : currentLoad);
  };
  const Host = Html.component({
    name: "ReopenedPageHost",
    props: Schema.Struct({ opening: Schema.String }),
    model: Schema.Null,
    message: UiSchema.TaggedEnum({}),
  })
    .make({
      init: () => null,
      update: {},
      view: (h) =>
        ReopenedPage.render(h, { key: h.props.opening, props: {}, fallback: () => h.p("準備中") }),
    })
    .pipe(Component.provide(ReopenedPage.toLayer(pageLoading(load))));
  return runOnTestHost(
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(Host, { opening: "1 回目" });
      play.root.setProps({ opening: "2 回目" });
      yield* play.expect(HtmlLocator.role("status")).toExist();
      const startedBeforeLateFailure = started;
      yield* Deferred.succeed(lateLoad, lateFailure);
      yield* play.expect(HtmlLocator.role("alert")).toBeAbsent();
      yield* play.expect(HtmlLocator.role("status")).toExist();
      yield* Deferred.succeed(currentLoad, currentSuccess);
      yield* play.expect(Locator.text(shownAfterSuccess)).toExist();
      return startedBeforeLateFailure;
    }),
  );
};
