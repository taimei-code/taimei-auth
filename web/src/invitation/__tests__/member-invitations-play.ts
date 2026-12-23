import { Effect, Layer, Schema } from "effect";
import { Component } from "effect/ui";
import { Html } from "effect/ui/html";
import { HtmlLocator, HtmlPlay } from "effect/ui/html/testing";
import { Locator } from "effect/ui/testing";

import { PageOperations } from "../../account/page-operations";
import { reopeningControls } from "../../shared/__tests__/reopening-controls";
import type { SpaHttpClient } from "../../shared/spa-http-client";
import { MemberInvitations, MemberInvitationsEvents } from "../member-invitations";

export const INVITATIONS_PROPS = {
  companyId: "company-a",
  assignableRoles: ["MEMBER", "ADMIN"],
  redirectSearch: { service_name: "taimei", redirect_url: "https://example.com/x" },
} as const;

const button = (name: string) => HtmlLocator.role("button", { name });

export const EMAIL_INPUT = HtmlLocator.label("メールアドレス");
export const ROLE_SELECT = HtmlLocator.label("役割");
export const INVITE = button("招待する");
export const REVOKE = button("取消");
export const INVITE_REGION = HtmlLocator.role("region", { name: "メンバーを招待" });
export const PENDING_REGION = HtmlLocator.role("region", { name: "招待中" });

const FIRST_OPENING = { opening: "1" };

export const openInvitationsHost = (api: Layer.Layer<SpaHttpClient>) => {
  const Host = Html.component({
    name: "MemberInvitationsHost",
    props: Schema.Struct({ opening: Schema.String }),
    model: Schema.Null,
    message: MemberInvitationsEvents,
    events: MemberInvitationsEvents,
  })
    .make({
      init: () => null,
      update: {
        Notified: ($, event) => $.emit(event),
        RequiredSignIn: ($, event) => $.emit(event),
      },
      view: (h) =>
        MemberInvitations(h, {
          key: h.props.opening,
          props: INVITATIONS_PROPS,
          onEmit: { Notified: (event) => event, RequiredSignIn: (event) => event },
        }),
    })
    .pipe(
      Component.provide(api),
      Component.provide([
        { provider: PageOperations, props: () => ({ isCompanyChanging: false }) },
      ]),
    );
  return Effect.map(HtmlPlay.make(Host, FIRST_OPENING), (play) => ({
    play,
    reopen: reopeningControls(play, FIRST_OPENING).reopen,
  }));
};

export const pendingRowOf = (email: string) =>
  Locator.make(`pending row of ${email}`, (root) =>
    Locator.all(root, Locator.className("border-dashed")).filter((node) =>
      Locator.textOf(node).includes(email),
    ),
  );
