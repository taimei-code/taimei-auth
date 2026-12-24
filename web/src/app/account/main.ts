import { NOTHING_RELEASED, ReleasedFeatures } from "@core/feature-flag-contract";
import { Effect, Layer, Option, Schema, Stream } from "effect";
import { Command, Component, Head, Router, Subscription, UiSchema, View } from "effect/ui";
import { Html } from "effect/ui/html";
import { NavigationLinks, Toaster, ToasterRelay } from "effect/ui/kit";
import {
  Building2,
  type IconNode,
  LogOut,
  Monitor,
  Plug,
  Settings2,
  ShieldCheck,
  User,
  Users,
} from "lucide";

import { LatestAvatarUpload } from "../../account/avatar-upload";
import { CompanyChangedSignal } from "../../account/company-changed-signal";
import { OwnAccountDeletedSignal } from "../../account/own-account-deleted-signal";
import {
  CompanyMemberships,
  CurrentCompany,
  CurrentCompanyMessage,
  CurrentCompanyModel,
  init as initCurrentCompany,
  isBusy,
  LoadCompanyState,
  LoadCompanyStateOutcome,
  pageMembershipKeyOf,
  refresh,
  RefreshCompanyState,
  RefreshTexts,
  stepped,
  SwitchCompany,
  switchTo,
  update as updateCurrentCompany,
} from "../../account/current-company";
import { PageOperations } from "../../account/page-operations";
import { authErrorView } from "../../auth/pages/AuthError";
import { SIGN_OUT_FAILED, signOut } from "../../auth/sign-out";
import { LoadReleasedFeatures } from "../../shared/released-features";
import { isSubmitting, Submission } from "../../shared/submission";
import { buttonView } from "../../shared/ui/button-view";
import { fullScreenStatusView, iconView, loadingStatusView } from "../../shared/ui/icon-view";
import { NoticeTone, noticeToastView, ShowNotice } from "../../shared/ui/toast-view";
import {
  DocumentNavigation,
  LeaveAfterAccountDeleted,
  LeaveToCompanySignup,
  LeaveToReauthentication,
  LeaveToSignIn,
  ReplaceDocument,
} from "../document-navigation";
import { documentTitleOf, ERROR_PAGE_NAME } from "../document-title";
import {
  CompaniesPage,
  type CompaniesPageEvents,
  CompanySettingsPage,
  type CompanySettingsPageEvents,
  ConnectionsPage,
  MembersPage,
  type PageEvents,
  ProfilePage,
  SecurityPage,
  SessionsPage,
} from "../../account/page-contracts";
import { ACCOUNT_PAGES } from "./pages";
import { AccountRoute } from "./route";

const SignOutResult = Schema.Literals(["signedOut", "failed"]);

export class SignOut extends Command.Service<SignOut>()("account/SignOut", {
  success: SignOutResult,
}) {
  static readonly layer = this.toLayer(() => Effect.promise(() => signOut()));
}

const Entry = UiSchema.TaggedEnum({
  Checking: {},
  Ready: { company: CurrentCompanyModel },
});
type Entry = typeof Entry.Type;

const AccountModel = Schema.Struct({
  route: AccountRoute,
  entry: Entry,
  signOut: Submission,
  releasedFeatures: ReleasedFeatures,
  focusesCompaniesTitle: Schema.Boolean,
});
type AccountModel = typeof AccountModel.Type;

export const AccountMessage = UiSchema.TaggedEnum({
  ChangedRoute: { route: AccountRoute },
  LoadedReleasedFeatures: { releasedFeatures: ReleasedFeatures },
  LoadedCompanyState: { outcome: LoadCompanyStateOutcome },
  SelectedCompany: { companyId: Schema.String },
  ReceivedCurrentCompanyMessage: { message: CurrentCompanyMessage },
  ClickedSignOut: {},
  SettledSignOut: { result: SignOutResult },
  NotifiedPage: { tone: NoticeTone, text: Schema.String },
  RequiredSignInPage: {},
  RequiredReauthenticationPage: {},
  UpdatedCompanyStatePage: { texts: RefreshTexts },
  DeletedCompanyPage: { companyName: Schema.String },
  DeletedAccount: {},
  ChangedCompanyAfterLeavingPage: {},
});
type AccountMessage = typeof AccountMessage.Type;

type OutcomeCommands = ShowNotice | LeaveToSignIn | LoadReleasedFeatures;

type AccountStep = Component.Step<AccountModel, AccountMessage, never, OutcomeCommands>;

type CompanyStep = Component.Step<
  AccountModel,
  AccountMessage,
  never,
  OutcomeCommands | SwitchCompany | RefreshCompanyState
>;

const AFTER_SIGN_OUT_HREF = "/";

const AFTER_LEAVING_PAGE: RefreshTexts = {
  maybeDoneText: Option.none(),
  actionText: "画面を移動しました",
};

const loadReleasedFeatures = LoadReleasedFeatures.make().pipe(
  Command.map((releasedFeatures) => AccountMessage.LoadedReleasedFeatures({ releasedFeatures })),
);

const loadCompanyState = LoadCompanyState.make().pipe(
  Command.map((outcome) => AccountMessage.LoadedCompanyState({ outcome })),
);

const accountDeleted = Stream.fromEffect(
  OwnAccountDeletedSignal.use(({ raised }) => Effect.as(raised, AccountMessage.DeletedAccount())),
);

const companyChangedAfterLeavingPage = Stream.unwrap(
  CompanyChangedSignal.useSync(({ raised }) =>
    Stream.map(raised, () => AccountMessage.ChangedCompanyAfterLeavingPage()),
  ),
);

const enteredPage = (pageKey: string) =>
  Subscription.make("enteredPage", pageKey, () =>
    Stream.fromEffectDrain(CompanyChangedSignal.use((signal) => signal.enteredPage)),
  );

const pageEventHandlers = {
  Notified: ({ tone, text }: Extract<PageEvents, { readonly _tag: "Notified" }>) =>
    AccountMessage.NotifiedPage({ tone, text }),
  RequiredSignIn: () => AccountMessage.RequiredSignInPage(),
  RequiredReauthentication: () => AccountMessage.RequiredReauthenticationPage(),
};

const companyChangeEventHandlers = {
  ...pageEventHandlers,
  UpdatedCompanyState: ({ texts }: { readonly texts: RefreshTexts }) =>
    AccountMessage.UpdatedCompanyStatePage({ texts }),
};

const companySettingsPageEventHandlers = {
  ...companyChangeEventHandlers,
  DeletedCompany: ({
    companyName,
  }: Extract<CompanySettingsPageEvents, { readonly _tag: "DeletedCompany" }>) =>
    AccountMessage.DeletedCompanyPage({ companyName }),
};

const companiesPageEventHandlers = {
  ...companyChangeEventHandlers,
  SelectedCompany: ({
    companyId,
  }: Extract<CompaniesPageEvents, { readonly _tag: "SelectedCompany" }>) =>
    AccountMessage.SelectedCompany({ companyId }),
};

const signOutCommand = SignOut.make().pipe(
  Command.map((result) => AccountMessage.SettledSignOut({ result })),
);

const noticeDone =
  (maybeDoneText: Option.Option<string>) =>
  (step: CompanyStep): CompanyStep =>
    Option.match(maybeDoneText, {
      onNone: () => step,
      onSome: (text) => step.run(ShowNotice.make({ tone: "Success", text })),
    });

const currentCompanyConfig = ($: AccountStep) => ({
  set: (company: CurrentCompanyModel): AccountStep => $.evolve({ entry: Entry.Ready({ company }) }),
  toMessage: (message: CurrentCompanyMessage) =>
    AccountMessage.ReceivedCurrentCompanyMessage({ message }),
  outcomes: {
    Notified:
      ({ tone, text }: { readonly tone: NoticeTone; readonly text: string }) =>
      (step: CompanyStep) =>
        step.run(ShowNotice.make({ tone, text })),
    RequiredSignIn: () => (step: CompanyStep) => step.run(LeaveToSignIn.make()),
    RefreshedCompanyState: ({ maybeDoneText }: { readonly maybeDoneText: Option.Option<string> }) =>
      noticeDone(maybeDoneText),
    ChangedCurrentMembership:
      ({ maybeDoneText }: { readonly maybeDoneText: Option.Option<string> }) =>
      (step: CompanyStep) =>
        noticeDone(maybeDoneText)(step).run(loadReleasedFeatures),
  },
});

const pushCompanies = Command.asNoop(Router.push(AccountRoute, AccountRoute.Companies()));

const refreshing = ($: AccountStep, texts: RefreshTexts) =>
  Entry.guards.Ready($.model.entry)
    ? stepped(refresh($.model.entry.company, texts), currentCompanyConfig($))
    : $;

const pageKeyOf = (route: AccountRoute, companyMemberships: CompanyMemberships): string =>
  AccountRoute.guards.CompanySettings(route) || AccountRoute.guards.Members(route)
    ? `${AccountRoute.print(route)}#${pageMembershipKeyOf(companyMemberships)}`
    : AccountRoute.print(route);

type NavTag = Exclude<AccountRoute["_tag"], "NotFound">;

const NAV_ITEMS: Readonly<
  Record<NavTag, Readonly<{ href: () => string; icon: IconNode; label: string }>>
> = {
  Companies: { href: () => AccountRoute.Companies.href(), icon: Building2, label: "所属事業所" },
  Members: {
    href: () => AccountRoute.Members.href({ search: {} }),
    icon: Users,
    label: "メンバー",
  },
  CompanySettings: {
    href: () => AccountRoute.CompanySettings.href(),
    icon: Settings2,
    label: "事業所設定",
  },
  Profile: { href: () => AccountRoute.Profile.href(), icon: User, label: "プロフィール" },
  Security: { href: () => AccountRoute.Security.href(), icon: ShieldCheck, label: "セキュリティ" },
  Sessions: { href: () => AccountRoute.Sessions.href(), icon: Monitor, label: "セッション" },
  Connections: {
    href: () => AccountRoute.Connections.href(),
    icon: Plug,
    label: "連携アカウント",
  },
};

const COMPANY_NAV_TAGS: ReadonlyArray<NavTag> = ["Companies", "Members", "CompanySettings"];

const ACCOUNT_NAV_TAGS: ReadonlyArray<NavTag> = ["Profile", "Security", "Sessions", "Connections"];

const NAV_LINK_CLASS =
  "flex items-center gap-2 rounded-md px-3 py-2 text-sm font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-accent-foreground data-[active]:bg-accent data-[active]:font-semibold data-[active]:text-accent-foreground [&_svg]:size-4";

const NAV_GROUP_LABEL_CLASS =
  "mb-1 px-3 text-xs font-medium uppercase tracking-wide text-muted-foreground";

const titleOf = (route: AccountRoute): string =>
  AccountRoute.guards.NotFound(route) ? ERROR_PAGE_NAME : NAV_ITEMS[route._tag].label;

const sidebarNavView = (h: Html.H<AccountMessage>, route: AccountRoute) =>
  NavigationLinks(h, {
    props: { orientation: "vertical" },
    view: (navigationLinks) => {
      const groupView = (label: string, labelClass: string, tags: ReadonlyArray<NavTag>) => [
        h.div.class(labelClass).children(label),
        navigationLinks.list(h.ul.class("flex flex-col gap-1")).children(
          tags.map((tag) =>
            navigationLinks.item(h.li.key(tag)).children(
              navigationLinks
                .link({
                  element: h.a.class(NAV_LINK_CLASS).attr("href", NAV_ITEMS[tag].href()),
                  active: AccountRoute.guards[tag](route),
                })
                .children(iconView(h, NAV_ITEMS[tag].icon), NAV_ITEMS[tag].label),
            ),
          ),
        ),
      ];
      return navigationLinks
        .root(h.nav.class("flex flex-col gap-1").attr("aria-label", "アカウントのメニュー"))
        .children(
          ...groupView("事業所", NAV_GROUP_LABEL_CLASS, COMPANY_NAV_TAGS),
          ...groupView("アカウント", `${NAV_GROUP_LABEL_CLASS} mt-3`, ACCOUNT_NAV_TAGS),
        );
    },
  });

export const AccountAppNoDeps = Html.component({
  name: "AccountApp",
  props: Schema.Struct({ route: AccountRoute }),
  model: AccountModel,
  message: AccountMessage,
  reads: { operations: PageOperations },
}).make({
  init: ($) =>
    $.set({
      route: $.props.route,
      entry: Entry.Checking(),
      signOut: Submission.Idle(),
      releasedFeatures: NOTHING_RELEASED,
      focusesCompaniesTitle: false,
    }).run(loadReleasedFeatures, loadCompanyState),
  update: {
    ChangedRoute: ($, { route }) =>
      $.evolve({
        route,
        focusesCompaniesTitle: (focuses) => focuses && AccountRoute.guards.Companies(route),
      }),
    LoadedReleasedFeatures: ($, { releasedFeatures }) => $.evolve({ releasedFeatures }),
    LoadedCompanyState: ($, { outcome }) => {
      const becomeReady = (state: CompanyMemberships) =>
        Entry.guards.Checking($.model.entry)
          ? $.evolve({ entry: Entry.Ready({ company: initCurrentCompany(state) }) })
          : $.model;
      return LoadCompanyStateOutcome.match(outcome, {
        SucceededLoadCompanyState: ({ state }) =>
          CompanyMemberships.guards.NoCompany(state)
            ? $.run(LeaveToCompanySignup.make())
            : becomeReady(state),
        FailedLoadCompanyState: ({ failure }) =>
          failure === "Unauthorized"
            ? $.run(LeaveToSignIn.make())
            : becomeReady(CompanyMemberships.Unavailable({ failure })),
      });
    },
    SelectedCompany: ($, { companyId }) =>
      Entry.guards.Ready($.model.entry) && !$.reads.operations.isPageOperating
        ? stepped(switchTo($.model.entry.company, companyId), currentCompanyConfig($))
        : $.model,
    ReceivedCurrentCompanyMessage: ($, { message }) =>
      Entry.guards.Ready($.model.entry)
        ? stepped(updateCurrentCompany($.model.entry.company, message), currentCompanyConfig($))
        : $.model,
    ClickedSignOut: ($) =>
      isSubmitting($.model.signOut)
        ? $.model
        : $.evolve({ signOut: Submission.Submitting() }).run(signOutCommand),
    SettledSignOut: ($, { result }) =>
      result === "signedOut"
        ? $.run(ReplaceDocument.make({ href: AFTER_SIGN_OUT_HREF }))
        : $.evolve({ signOut: Submission.Idle() }).run(
            ShowNotice.make({ tone: "Error", text: SIGN_OUT_FAILED }),
          ),
    NotifiedPage: ($, { tone, text }) => $.run(ShowNotice.make({ tone, text })),
    RequiredSignInPage: ($) => $.run(LeaveToSignIn.make()),
    RequiredReauthenticationPage: ($) => $.run(LeaveToReauthentication.make()),
    UpdatedCompanyStatePage: ($, { texts }) => refreshing($, texts),
    DeletedCompanyPage: ($, { companyName }) =>
      refreshing($.evolve({ focusesCompaniesTitle: true }), {
        maybeDoneText: Option.some(`「${companyName}」を削除しました。`),
        actionText: "事業所を削除しました",
      }).run(pushCompanies),
    DeletedAccount: ($) => $.run(LeaveAfterAccountDeleted.make()),
    ChangedCompanyAfterLeavingPage: ($) => refreshing($, AFTER_LEAVING_PAGE),
  },
  subscriptions: ({ model }) => [
    Router.subscription(AccountRoute, model.route, (route) =>
      AccountMessage.ChangedRoute({ route }),
    ),
    Subscription.make("accountDeleted", accountDeleted),
    Subscription.make("companyChangedAfterLeavingPage", companyChangedAfterLeavingPage),
    ...(Entry.guards.Ready(model.entry)
      ? [enteredPage(pageKeyOf(model.route, model.entry.company.state))]
      : []),
  ],
  head: ({ model }) => [Head.title(documentTitleOf(titleOf(model.route)))],
  view: (h, model) => {
    const pageFallback = () => loadingStatusView(h, "読み込み中…");
    const frameView = <R>(company: CurrentCompanyModel, page: View.Child<AccountMessage, R>) =>
      View.build(h.div.class("flex min-h-svh bg-background"), [
        View.build(h.aside.class("flex w-60 flex-col gap-1 border-r p-4"), [
          CurrentCompany(h, {
            props: { company, isBlocked: h.reads.operations.isPageOperating },
            onEmit: {
              SelectedCompany: ({ companyId }) => AccountMessage.SelectedCompany({ companyId }),
            },
          }),
          sidebarNavView(h, model.route),
          View.build(h.div.class("mt-auto border-t pt-3"), [
            buttonView(h, {
              label: "ログアウト",
              type: "button",
              look: "navItem",
              submission: Submission.Idle(),
              isBlocked: isSubmitting(model.signOut),
              onClick: AccountMessage.ClickedSignOut(),
              icon: LogOut,
            }),
          ]),
        ]),
        View.build(h.main.class("flex-1 p-6 md:p-10"), [
          View.build(h.div.class("mx-auto max-w-2xl"), [page]),
        ]),
      ]);
    const content = Entry.match(model.entry, {
      Checking: () => fullScreenStatusView(h, "読み込み中…"),
      Ready: ({ company }) => {
        const companyMemberships = company.state;
        const framed = <R>(page: View.Child<AccountMessage, R>) => frameView(company, page);
        const key = pageKeyOf(model.route, companyMemberships);
        return AccountRoute.match(model.route, {
          NotFound: () => authErrorView(h, Option.none()),
          Profile: () =>
            framed(
              ProfilePage.render(h, {
                key,
                props: { companyMemberships },
                onEmit: pageEventHandlers,
                fallback: pageFallback,
              }),
            ),
          Companies: () =>
            framed(
              CompaniesPage.render(h, {
                key,
                props: {
                  companyMemberships,
                  switching: company.switching,
                  focusesTitle: model.focusesCompaniesTitle,
                },
                onEmit: companiesPageEventHandlers,
                fallback: pageFallback,
              }),
            ),
          CompanySettings: () =>
            framed(
              CompanySettingsPage.render(h, {
                key,
                props: { companyMemberships },
                onEmit: companySettingsPageEventHandlers,
                fallback: pageFallback,
              }),
            ),
          Members: (route) =>
            framed(
              MembersPage.render(h, {
                key,
                props: { companyMemberships, search: route.search },
                onEmit: pageEventHandlers,
                fallback: pageFallback,
              }),
            ),
          Security: () =>
            framed(
              SecurityPage.render(h, {
                key,
                props: {},
                onEmit: pageEventHandlers,
                fallback: pageFallback,
              }),
            ),
          Sessions: () =>
            framed(
              SessionsPage.render(h, {
                key,
                props: {},
                onEmit: pageEventHandlers,
                fallback: pageFallback,
              }),
            ),
          Connections: () =>
            framed(
              ConnectionsPage.render(h, {
                key,
                props: {},
                onEmit: pageEventHandlers,
                fallback: pageFallback,
              }),
            ),
        });
      },
    });
    return noticeToastView(h, View.build(h.div.class("contents"), [content, ToasterRelay(h, {})]));
  },
});

const ACCOUNT_COMMANDS = Layer.mergeAll(
  LoadReleasedFeatures.layer,
  LoadCompanyState.layer,
  SignOut.layer,
  ShowNotice.layer,
  SwitchCompany.layer,
  RefreshCompanyState.layer,
  Router.Push.layer,
  DocumentNavigation,
);

export const accountAppProviding = <R>(
  services: Layer.Layer<Layer.Success<typeof ACCOUNT_COMMANDS | typeof ACCOUNT_PAGES>, never, R>,
) =>
  AccountAppNoDeps.pipe(
    Component.provide(services),
    Component.provide([
      {
        provider: PageOperations,
        props: (_props: { readonly route: AccountRoute }, model: AccountModel) => ({
          isCompanyChanging: Entry.guards.Ready(model.entry) && isBusy(model.entry.company),
        }),
      },
    ]),
    Component.provide(
      Layer.mergeAll(
        Toaster.layer,
        OwnAccountDeletedSignal.layer,
        CompanyChangedSignal.layer,
        LatestAvatarUpload.layer,
      ),
    ),
  );

export const AccountApp = accountAppProviding(Layer.mergeAll(ACCOUNT_PAGES, ACCOUNT_COMMANDS));
