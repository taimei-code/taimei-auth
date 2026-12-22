import { Effect, type Layer, Schema } from "effect";
import { Component, type Feature } from "effect/ui";
import { Html } from "effect/ui/html";
import { HtmlPlay } from "effect/ui/html/testing";

import { PageEvents } from "../page-contracts";

export const openPage = <Self, Props>(
  page: Feature.Service<Self, Props, PageEvents>,
  props: NoInfer<Props>,
  services: Layer.Layer<Self>,
) => {
  const Host = Html.component({
    name: "PageHost",
    props: Schema.Struct({ opening: Schema.String }),
    model: Schema.Null,
    message: PageEvents,
    events: PageEvents,
  })
    .make({
      init: () => null,
      update: {
        Notified: ($, event) => $.emit(event),
        RequiredSignIn: ($, event) => $.emit(event),
        RequiredReauthentication: ($, event) => $.emit(event),
      },
      view: (h) =>
        page.render(h, {
          key: h.props.opening,
          props,
          onEmit: {
            Notified: (event) => event,
            RequiredSignIn: (event) => event,
            RequiredReauthentication: (event) => event,
          },
          fallback: () => h.p("準備中"),
        }),
    })
    .pipe(Component.provide(services));
  return Effect.map(HtmlPlay.make(Host, { opening: "1 回目" }), (play) => ({
    play,
    reopen: () => play.root.setProps({ opening: "2 回目" }),
  }));
};
