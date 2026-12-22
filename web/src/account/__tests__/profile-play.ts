import { Effect, Layer, Option, Schema } from "effect";
import { Component } from "effect/ui";
import { Html } from "effect/ui/html";
import { HtmlPlay } from "effect/ui/html/testing";

import type { CompanyMemberships } from "../current-company";
import { PageEvents, ProfilePage } from "../page-contracts";
import {
  LoadSession,
  ProfileMessage,
  ProfileNoDeps,
  SaveProfile,
  UploadAvatar,
} from "../pages/Profile";
import { SIGNED_IN_USER } from "./better-auth-answers";
import { NO_COMPANY } from "./company-memberships";
import { accountDeletionAnswering } from "./deleting-account";

export const USER = { ...SIGNED_IN_USER, maybeImageUrl: Option.none<string>() };

export const succeededLoad = ProfileMessage.SucceededLoadSession({ maybeUser: Option.some(USER) });

const LOADED_AT_ONCE = LoadSession.toLayer(() => Effect.succeed(succeededLoad));

type ProfileFakes = Readonly<{
  loadSession?: Layer.Layer<LoadSession>;
  saveProfile?: Layer.Layer<SaveProfile>;
  companyMemberships?: CompanyMemberships;
}>;

export const openProfile = (fakes: ProfileFakes = {}) => {
  const wire = accountDeletionAnswering();
  const commands = Layer.mergeAll(
    fakes.loadSession ?? LOADED_AT_ONCE,
    fakes.saveProfile ?? SaveProfile.layer,
    UploadAvatar.layer,
  );
  const Host = Html.component({
    name: "ProfileHost",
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
      },
      view: (h) =>
        ProfilePage.render(h, {
          key: h.props.opening,
          props: { companyMemberships: fakes.companyMemberships ?? NO_COMPANY },
          onEmit: { Notified: (event) => event, RequiredSignIn: (event) => event },
          fallback: () => h.p("準備中"),
        }),
    })
    .pipe(
      Component.provide(
        ProfilePage.toLayer(ProfileNoDeps).pipe(
          Layer.provide(Layer.provideMerge(commands, wire.layer)),
        ),
      ),
    );
  return Effect.map(HtmlPlay.make(Host, { opening: "1 回目" }), (play) => ({
    play,
    wire,
    reopen: () => play.root.setProps({ opening: "2 回目" }),
  }));
};
