import { Effect, Layer, Schema } from "effect";
import { Component } from "effect/ui";
import { Html } from "effect/ui/html";
import { HtmlLocator, HtmlPlay } from "effect/ui/html/testing";
import { Locator } from "effect/ui/testing";

import { CompanyChangedSignal } from "../../account/company-changed-signal";
import { OwnAccountDeletedSignal } from "../../account/own-account-deleted-signal";
import { PageOperations } from "../../account/page-operations";
import { reopeningControls } from "../../shared/__tests__/reopening-controls";
import type { SpaHttpClient, UnannouncedSpaRequests } from "../../shared/spa-http-client";
import { CompanyAddition, CompanyAdditionEvents } from "../add-company";

export const COMPANY_NAME = "新事業所";

export const ADD_FAILED = "事業所の作成に失敗しました。";

export const OPEN_ADDITION = HtmlLocator.role("button", { name: "事業所を追加" });
export const ADDITION_DIALOG = HtmlLocator.role("dialog", { name: "事業所を追加" });
export const NAME_INPUT = HtmlLocator.label("事業所名");
export const CREATE = HtmlLocator.role("button", { name: "作成する" });
export const CLOSE_ADDITION = HtmlLocator.role("button", { name: "閉じる" });
export const NAME_ERROR = Locator.text("事業所名を入力してください。");

export const CREATED_ON_WIRE = {
  company: {
    id: "company-new",
    name: COMPANY_NAME,
    org_code: "CORPORATE",
    activation_status: "ACTIVE",
    created_at: "2026-01-01T00:00:00.000Z",
  },
  membership: {
    id: "membership-new",
    role: "OWNER",
    company_id: "company-new",
    joined_at: "2026-01-01T00:00:00.000Z",
  },
};

const Props = Schema.Struct({ opening: Schema.String });

const FIRST_OPENING = { opening: "1" };

export const openAdditionHost = (api: Layer.Layer<SpaHttpClient | UnannouncedSpaRequests>) => {
  const Host = Html.component({
    name: "CompanyAdditionHost",
    props: Props,
    model: Schema.Null,
    message: CompanyAdditionEvents,
    events: CompanyAdditionEvents,
  })
    .make({
      init: () => null,
      update: {
        AddedCompany: ($, event) => $.emit(event),
        RequiredSignIn: ($, event) => $.emit(event),
      },
      view: (h) =>
        CompanyAddition(h, {
          key: h.props.opening,
          onEmit: { AddedCompany: (event) => event, RequiredSignIn: (event) => event },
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
  return Effect.map(HtmlPlay.make(Host, FIRST_OPENING), (play) => ({
    play,
    reopen: reopeningControls(play, FIRST_OPENING).reopen,
    submitName: Effect.gen(function* () {
      yield* play.click(OPEN_ADDITION);
      yield* play.type(NAME_INPUT, COMPANY_NAME);
      yield* play.click(CREATE);
    }),
  }));
};
