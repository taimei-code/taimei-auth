import { Effect, Layer, Schema } from "effect";
import { Component } from "effect/ui";
import { Html } from "effect/ui/html";
import { HtmlLocator, HtmlPlay } from "effect/ui/html/testing";

import { CompanyChangedSignal } from "../../account/company-changed-signal";
import { OwnAccountDeletedSignal } from "../../account/own-account-deleted-signal";
import { PageOperations } from "../../account/page-operations";
import { SELF_USER_ID } from "../../shared/__tests__/ownership-transfer-screen";
import { reopeningControls } from "../../shared/__tests__/reopening-controls";
import type { SpaHttpClient, UnannouncedSpaRequests } from "../../shared/spa-http-client";
import { OwnershipTransfer, OwnershipTransferEvents } from "../ownership-transfer";

export const TRANSFER_PROPS = {
  companyId: "company-a",
  companyName: "事業所A",
  selfUserId: SELF_USER_ID,
  showsOpener: true,
};

export const TRANSFER_DIALOG = HtmlLocator.role("dialog", { name: "オーナーを委譲" });
export const CLOSE_TRANSFER = HtmlLocator.role("button", { name: "閉じる" });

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

export const openTransferHost = (api: Layer.Layer<SpaHttpClient | UnannouncedSpaRequests>) => {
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
      Component.provide(
        Layer.mergeAll(api, OwnAccountDeletedSignal.layer, CompanyChangedSignal.layer),
      ),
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
