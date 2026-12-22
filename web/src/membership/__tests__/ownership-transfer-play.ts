import { Effect, type Layer, Schema } from "effect";
import { Component } from "effect/ui";
import { Html } from "effect/ui/html";
import { HtmlLocator, HtmlPlay } from "effect/ui/html/testing";

import type { Member } from "@core/membership/membership-contract";

import { PageOperations } from "../../account/page-operations";
import { reopeningControls } from "../../shared/__tests__/reopening-controls";
import type { SpaHttpClient } from "../../shared/spa-http-client";
import { OwnershipTransfer, OwnershipTransferEvents } from "../ownership-transfer";

export const SELF_USER_ID = "user-self";

export const TRANSFER_PROPS = {
  companyId: "company-a",
  companyName: "事業所A",
  selfUserId: SELF_USER_ID,
  showsOpener: true,
};

export const OPEN_TRANSFER = HtmlLocator.role("button", { name: "オーナーを委譲" });
export const TRANSFER_DIALOG = HtmlLocator.role("dialog", { name: "オーナーを委譲" });
export const TRANSFER = HtmlLocator.role("button", { name: "委譲" });
export const CLOSE_TRANSFER = HtmlLocator.role("button", { name: "閉じる" });

const memberOnWire = (userId: string, userName: string, role: Member["role"]): Member => ({
  membership_id: `membership-${userId}`,
  user_id: userId,
  user_name: userName,
  user_email: `${userId}@example.com`,
  role,
  joined_at: "2026-01-01T00:00:00.000Z",
});

export const membersOnWire = (
  ...mates: ReadonlyArray<readonly [userId: string, name: string]>
) => ({
  members: [
    memberOnWire(SELF_USER_ID, "自分", "OWNER"),
    ...mates.map(([userId, name]) => memberOnWire(userId, name, "MEMBER")),
  ],
});

const Props = Schema.Struct({
  opening: Schema.String,
  companyId: Schema.String,
  companyName: Schema.String,
  showsOpener: Schema.Boolean,
});

const FIRST_OPENING = {
  opening: "1",
  companyId: TRANSFER_PROPS.companyId,
  companyName: TRANSFER_PROPS.companyName,
  showsOpener: true,
};

export const openTransferHost = (api: Layer.Layer<SpaHttpClient>) => {
  const Host = Html.component({
    name: "OwnershipTransferHost",
    props: Props,
    model: Schema.Null,
    message: OwnershipTransferEvents,
    events: OwnershipTransferEvents,
  })
    .make({
      init: () => null,
      update: {
        TransferredOwnership: ($, event) => $.emit(event),
        RequiredSignIn: ($, event) => $.emit(event),
      },
      view: (h) =>
        OwnershipTransfer(h, {
          key: h.props.opening,
          props: {
            companyId: h.props.companyId,
            companyName: h.props.companyName,
            selfUserId: SELF_USER_ID,
            showsOpener: h.props.showsOpener,
          },
          onEmit: { TransferredOwnership: (event) => event, RequiredSignIn: (event) => event },
        }),
    })
    .pipe(
      Component.provide(api),
      Component.provide([
        { provider: PageOperations, props: () => ({ isCompanyChanging: false }) },
      ]),
    );
  return Effect.map(HtmlPlay.make(Host, FIRST_OPENING), (play) => {
    const { change, reopen } = reopeningControls(play, FIRST_OPENING);
    return {
      play,
      reopen,
      changeCompany: (company: Readonly<{ companyId: string; companyName: string }>) =>
        change((props) => ({ ...props, ...company })),
      hideOpener: () => change((props) => ({ ...props, showsOpener: false })),
    };
  });
};
