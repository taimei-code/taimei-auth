import { Effect, Layer, Schema } from "effect";
import { Component } from "effect/ui";
import { Html } from "effect/ui/html";
import { HtmlLocator, HtmlPlay } from "effect/ui/html/testing";
import { Locator, type TestHost } from "effect/ui/testing";

import { CompanyChangedSignal } from "../../account/company-changed-signal";
import type { CompanyMemberships } from "../../account/current-company";
import { OwnAccountDeletedSignal } from "../../account/own-account-deleted-signal";
import { CompanySettingsPage, CompanySettingsPageEvents } from "../../account/page-contracts";
import { PageOperations } from "../../account/page-operations";
import { runOnTestHost } from "../../shared/__tests__/effect-ui-runners";
import { arrived } from "../../shared/__tests__/held-spa-http-client";
import { reopeningControls } from "../../shared/__tests__/reopening-controls";
import { CompanyDeletionMessage } from "../company-deletion";
import { CompanySettings } from "../pages/CompanySettings";
import { type CompaniesApi, companiesApi, MEMBERSHIPS_OF_BOTH } from "./companies-play";

const button = (name: string) => HtmlLocator.role("button", { name });

export const SETTINGS_HEADING = HtmlLocator.role("heading", { name: "事業所設定" });
export const SETTINGS_NAME_INPUT = HtmlLocator.label("事業所名");
export const CORPORATE = HtmlLocator.label("法人");
export const PERSONAL = HtmlLocator.label("個人事業主");
export const SAVE = button("保存");
export const DELETION_DIALOG = HtmlLocator.role("dialog", { name: "事業所削除の確認" });
export const CONFIRM_DELETION = Locator.inside(DELETION_DIALOG, button("削除する"));
export const CANCEL_DELETION = button("キャンセル");
export const OPEN_DELETION = button("削除する");

export const NOT_OWNER_TEXT = "事業所設定の編集はオーナーのみ可能です。";

export const TIMED_OUT =
  "応答が時間切れになったため、操作が済んだか確かめられませんでした。ページを再読み込みして確かめてください。";

const Props = Schema.Struct({
  opening: Schema.String,
  companyMemberships: CompanySettingsPage.props.fields.companyMemberships,
});

const settingsHost = (api: CompaniesApi) =>
  Html.component({
    name: "CompanySettingsHost",
    props: Props,
    model: Schema.Null,
    message: CompanySettingsPageEvents,
    events: CompanySettingsPageEvents,
  })
    .make({
      init: () => null,
      update: {
        Notified: ($, event) => $.emit(event),
        RequiredSignIn: ($, event) => $.emit(event),
        RequiredReauthentication: ($, event) => $.emit(event),
        UpdatedCompanyState: ($, event) => $.emit(event),
        DeletedCompany: ($, event) => $.emit(event),
      },
      view: (h) =>
        CompanySettingsPage.render(h, {
          key: h.props.opening,
          props: { companyMemberships: h.props.companyMemberships },
          onEmit: {
            Notified: (event) => event,
            RequiredSignIn: (event) => event,
            RequiredReauthentication: (event) => event,
            UpdatedCompanyState: (event) => event,
            DeletedCompany: (event) => event,
          },
          fallback: () => h.p("準備中"),
        }),
    })
    .pipe(
      Component.provide(
        CompanySettingsPage.toLayer(CompanySettings).pipe(
          Layer.provide(
            Layer.mergeAll(api.layer, OwnAccountDeletedSignal.layer, CompanyChangedSignal.layer),
          ),
        ),
      ),
      Component.provide([
        { provider: PageOperations, props: () => ({ isCompanyChanging: false }) },
      ]),
    );

const openSettings = (companyMemberships: CompanyMemberships) =>
  Effect.gen(function* () {
    const api = companiesApi();
    const first = { opening: "1", companyMemberships };
    const play = yield* HtmlPlay.make(settingsHost(api), first);
    yield* Effect.addFinalizer(() => api.answerWaiting);
    const { reopen } = reopeningControls(play, first);
    return { play, api, reopen: Effect.sync(reopen).pipe(Effect.andThen(arrived)) };
  });

type SettingsOpened = Effect.Success<ReturnType<typeof openSettings>>;

export const runCompanySettingsPage = <A, E>(
  body: (opened: SettingsOpened) => Effect.Effect<A, E>,
  companyMemberships: CompanyMemberships = MEMBERSHIPS_OF_BOTH,
) => runOnTestHost(Effect.flatMap(openSettings(companyMemberships), body));

export const confirmDeletion = ({ play }: Pick<SettingsOpened, "play">) =>
  play
    .click(OPEN_DELETION)
    .pipe(Effect.andThen(play.click(CONFIRM_DELETION)), Effect.andThen(arrived));

export const settleDeletionDialog = (
  root: Pick<TestHost.Root<unknown, never, unknown>, "log" | "instance">,
) =>
  Effect.suspend(() => {
    const mounted = root
      .log()
      .findLast((entry) => entry._tag === "Mounted" && entry.path.endsWith("/CompanyDeletion[]"));
    const deletion = mounted?._tag === "Mounted" ? root.instance(mounted.instance) : undefined;
    if (deletion === undefined) {
      throw new Error("事業所の削除の部品が描かれていない");
    }
    return deletion.dispatch(CompanyDeletionMessage.SettledClose());
  });
