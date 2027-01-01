import { NOTHING_RELEASED, ReleasedFeatures } from "@core/feature-flag-contract";
import { Effect, Layer, Option, Schema, Stream, Struct } from "effect";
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
import { type LeftPageOutcome, LeftPageSignal } from "../../shared/left-page-signal";
import { SessionExpiry } from "../../shared/session-expiry";
import { ChangesInFlight } from "../../shared/changes-in-flight";
import { OwnAccountDeletedSignal } from "../../account/own-account-deleted-signal";
import {
  AFTER_SWITCH,
  canSwitchTo,
  CompanyMemberships,
  currentCompanyMessages,
  CurrentCompanyModel,
  currentCompanyView,
  init as initCurrentCompany,
  isBusy,
  LoadCompanyState,
  pageMembershipKeyOf,
  RefreshCompanyState,
  refreshed,
  refreshRequested,
  isShownStateUpToNewerRefresh,
  refreshSettled,
  RefreshTexts,
  SWITCH_FAILURE_TEXTS,
  SwitchCompany,
  switching,
  switchSettled,
} from "../../account/current-company";
import { PageOperations } from "../../account/page-operations";
import { authErrorView } from "../../auth/pages/AuthError";
import { SIGN_OUT_FAILED, signOut } from "../../auth/sign-out";
import { staleNoticeOf } from "../../shared/failure-message";
import { FocusPageTitle, RestorePageTitleFocus, settledNavigations } from "../focus-page-title";
import { LoadReleasedFeatures } from "../released-features";
import { isSubmitting, Submission } from "../../shared/submission";
import { buttonView, skipLinkView } from "../../shared/ui/button-view";
import { fullScreenStatusView, iconView, loadingStatusView } from "../../shared/ui/icon-view";
import { NoticeTone } from "../../shared/notice-tone";
import { noticeToastView, ShowNotice } from "../toast-view";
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
});
type AccountModel = typeof AccountModel.Type;

const AccountMessage = UiSchema.TaggedEnum({
  ...currentCompanyMessages,
  ChangedRoute: { route: AccountRoute },
  LoadedReleasedFeatures: { releasedFeatures: ReleasedFeatures },
  SelectedCompany: { companyId: Schema.String },
  ClickedSignOut: {},
  SettledSignOut: { result: SignOutResult },
  NotifiedPage: { tone: NoticeTone, text: Schema.String },
  ClickedSkipToContent: {},
  SettledNavigation: { isRestoringScroll: Schema.Boolean },
  ExpiredSession: {},
  RequiredReauthenticationPage: {},
  UpdatedCompanyStatePage: { texts: RefreshTexts },
  DeletedCompanyPage: { companyLabel: Schema.String },
  DeletedAccount: {},
  ChangedCompanyAfterLeavingPage: {},
});
type AccountMessage = typeof AccountMessage.Type;

type AccountStep = Component.Step<
  AccountModel,
  AccountMessage,
  never,
  | ShowNotice
  | LeaveToSignIn
  | LoadReleasedFeatures
  | SwitchCompany
  | RefreshCompanyState
  | RestorePageTitleFocus
>;

const AFTER_SIGN_OUT_HREF = "/";

const AFTER_LEAVING_PAGE: RefreshTexts = {
  maybeDoneText: Option.none(),
  actionText: "画面を移動しました",
};

const loadReleasedFeatures = LoadReleasedFeatures.make().pipe(
  Command.map((releasedFeatures) => AccountMessage.LoadedReleasedFeatures({ releasedFeatures })),
);

const accountDeleted = Stream.fromEffect(
  OwnAccountDeletedSignal.use(({ raised }) => Effect.as(raised, AccountMessage.DeletedAccount())),
);

const sessionExpired = Stream.fromEffect(
  SessionExpiry.use(({ expired }) => Effect.as(expired, AccountMessage.ExpiredSession())),
);

const MFA_ENABLED_AFTER_LEAVING_PAGE =
  "多要素認証 (MFA) を有効にしましたが、画面を移ったためリカバリーコードを表示できませんでした。控えるには、セキュリティの画面で無効にしてから、もう一度登録してください。";

type ApplicationOutcome = Exclude<
  LeftPageOutcome,
  "PasskeyRegistered" | "PasskeyRegistrationFailed"
>;

const isApplicationOutcome = (outcome: LeftPageOutcome): outcome is ApplicationOutcome =>
  outcome !== "PasskeyRegistered" && outcome !== "PasskeyRegistrationFailed";

const MESSAGE_BY_LEFT_PAGE_OUTCOME = {
  CompanyChanged: AccountMessage.ChangedCompanyAfterLeavingPage(),
  MfaEnabled: AccountMessage.NotifiedPage({ tone: "Error", text: MFA_ENABLED_AFTER_LEAVING_PAGE }),
} as const satisfies Record<ApplicationOutcome, unknown>;

const settledAfterLeavingPage = Stream.unwrap(
  LeftPageSignal.useSync(({ raised }) =>
    raised.pipe(
      Stream.filter(isApplicationOutcome),
      Stream.map((outcome) => MESSAGE_BY_LEFT_PAGE_OUTCOME[outcome]),
    ),
  ),
);

const enteredPage = (pageKey: string) =>
  Subscription.make("enteredPage", pageKey, () =>
    Stream.fromEffectDrain(LeftPageSignal.use((signal) => signal.enteredPage)),
  );

const pageEventHandlers = {
  Notified: ({ tone, text }: Extract<PageEvents, { readonly _tag: "Notified" }>) =>
    AccountMessage.NotifiedPage({ tone, text }),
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
    companyLabel,
  }: Extract<CompanySettingsPageEvents, { readonly _tag: "DeletedCompany" }>) =>
    AccountMessage.DeletedCompanyPage({ companyLabel }),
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

const onCompany = (
  $: AccountStep,
  next: (company: CurrentCompanyModel) => AccountStep,
): AccountStep => (Entry.guards.Ready($.model.entry) ? next($.model.entry.company) : $);

const withCompany = ($: AccountStep, company: CurrentCompanyModel): AccountStep =>
  $.evolve({ entry: Entry.Ready({ company }) });

const refreshing = ($: AccountStep, texts: RefreshTexts): AccountStep =>
  onCompany($, (company) => {
    const requested = refreshRequested(company);
    return withCompany($, requested).run(
      RefreshCompanyState.make({ refreshNumber: requested.refreshNumber, texts }),
    );
  });

const doneNotices = (maybeDoneText: RefreshTexts["maybeDoneText"]) =>
  Option.toArray(maybeDoneText).map((text) => ShowNotice.make({ tone: "Success", text }));

const becomingReady = ($: AccountStep, state: CompanyMemberships): AccountStep =>
  Entry.guards.Checking($.model.entry) ? withCompany($, initCurrentCompany(state)) : $;

const pushCompanies = Command.asNoop(Router.push(AccountRoute, AccountRoute.Companies()));

type NavTag = Exclude<AccountRoute["_tag"], "NotFound">;

type NavItem = Readonly<{
  group: "事業所" | "アカウント";
  label: string;
  icon: IconNode;
  href: () => string;
  rebuiltWhen: "urlChanges" | "urlOrMembershipChanges";
}>;

const NAV_ITEMS: Readonly<Record<NavTag, NavItem>> = {
  Companies: {
    group: "事業所",
    label: "所属事業所",
    icon: Building2,
    href: () => AccountRoute.Companies.href(),
    rebuiltWhen: "urlChanges",
  },
  Members: {
    group: "事業所",
    label: "メンバー",
    icon: Users,
    href: () => AccountRoute.Members.href({ search: {} }),
    rebuiltWhen: "urlOrMembershipChanges",
  },
  CompanySettings: {
    group: "事業所",
    label: "事業所設定",
    icon: Settings2,
    href: () => AccountRoute.CompanySettings.href(),
    rebuiltWhen: "urlOrMembershipChanges",
  },
  Profile: {
    group: "アカウント",
    label: "プロフィール",
    icon: User,
    href: () => AccountRoute.Profile.href(),
    rebuiltWhen: "urlChanges",
  },
  Security: {
    group: "アカウント",
    label: "セキュリティ",
    icon: ShieldCheck,
    href: () => AccountRoute.Security.href(),
    rebuiltWhen: "urlChanges",
  },
  Sessions: {
    group: "アカウント",
    label: "セッション",
    icon: Monitor,
    href: () => AccountRoute.Sessions.href(),
    rebuiltWhen: "urlChanges",
  },
  Connections: {
    group: "アカウント",
    label: "連携アカウント",
    icon: Plug,
    href: () => AccountRoute.Connections.href(),
    rebuiltWhen: "urlChanges",
  },
};

const navTagsIn = (group: NavItem["group"]) =>
  Struct.keys(NAV_ITEMS).filter((tag) => NAV_ITEMS[tag].group === group);

const pageKeyOf = (route: AccountRoute, companyMemberships: CompanyMemberships): string =>
  AccountRoute.guards.NotFound(route) || NAV_ITEMS[route._tag].rebuiltWhen === "urlChanges"
    ? AccountRoute.print(route)
    : `${AccountRoute.print(route)}#${pageMembershipKeyOf(companyMemberships)}`;

const NAV_LINK_CLASS =
  "flex min-h-target items-center gap-2 rounded-md px-3 py-2 text-sm font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-accent-foreground data-[active]:bg-accent data-[active]:font-semibold data-[active]:text-accent-foreground [&_svg]:size-4";

const NAV_GROUP_LABEL_CLASS =
  "mb-1 px-3 text-xs font-medium uppercase tracking-wide text-muted-foreground";

const titleOf = (route: AccountRoute): string =>
  AccountRoute.guards.NotFound(route) ? ERROR_PAGE_NAME : NAV_ITEMS[route._tag].label;

const sidebarNavView = (h: Html.H<AccountMessage>, route: AccountRoute) =>
  NavigationLinks(h, {
    props: { orientation: "vertical" },
    view: (navigationLinks) => {
      const groupView = (group: NavItem["group"], labelClass: string) => [
        h.div.class(labelClass).children(group),
        navigationLinks.list(h.ul.class("flex flex-row flex-wrap gap-1 md:flex-col")).children(
          navTagsIn(group).map((tag) =>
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
          ...groupView("事業所", NAV_GROUP_LABEL_CLASS),
          ...groupView("アカウント", `${NAV_GROUP_LABEL_CLASS} mt-3`),
        );
    },
  });

const AccountAppNoDeps = Html.component({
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
    }).run(loadReleasedFeatures, LoadCompanyState.make()),
  update: {
    ChangedRoute: ($, { route }) => $.evolve({ route: () => route }),
    LoadedReleasedFeatures: ($, { releasedFeatures }) => $.evolve({ releasedFeatures }),
    SucceededLoadCompanyState: ($, { state }) =>
      CompanyMemberships.guards.NoCompany(state)
        ? $.run(LeaveToCompanySignup.make())
        : becomingReady($, state),
    FailedLoadCompanyState: ($, { failure }) =>
      becomingReady($, CompanyMemberships.Unavailable({ failure })),
    SelectedCompany: ($, { companyId }) =>
      onCompany($, (company) =>
        $.reads.operations.isPageOperating || !canSwitchTo(company, companyId)
          ? $
          : withCompany($, switching(company, companyId)).run(SwitchCompany.make({ companyId })),
      ),
    SucceededSwitchCompany: ($) =>
      onCompany($, (company) => refreshing(withCompany($, switchSettled(company)), AFTER_SWITCH)),
    FailedSwitchCompany: ($, { failure }) =>
      onCompany($, (company) =>
        withCompany($, switchSettled(company)).run(
          ShowNotice.make({ tone: "Error", text: SWITCH_FAILURE_TEXTS[failure] }),
        ),
      ),
    SucceededRefreshCompanyState: ($, { refreshNumber, state, maybeDoneText }) =>
      onCompany($, (company) => {
        const next = refreshed(company, refreshNumber, state);
        const isMembershipChanged =
          pageMembershipKeyOf(next.state) !== pageMembershipKeyOf(company.state);
        return withCompany($, next).run(
          ...doneNotices(maybeDoneText),
          ...(isMembershipChanged ? [loadReleasedFeatures] : []),
          RestorePageTitleFocus.make(),
        );
      }),
    FailedRefreshCompanyState: ($, { refreshNumber, failure, texts }) =>
      onCompany($, (company) => {
        const next = refreshSettled(company);
        const settled = withCompany($, next);
        return isShownStateUpToNewerRefresh(next, refreshNumber)
          ? settled.run(...doneNotices(texts.maybeDoneText))
          : settled.run(
              ShowNotice.make({ tone: "Error", text: staleNoticeOf(texts.actionText, failure) }),
            );
      }),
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
    NotifiedPage: ($, { tone, text }) =>
      $.run(ShowNotice.make({ tone, text }), RestorePageTitleFocus.make()),
    ExpiredSession: ($) => $.run(LeaveToSignIn.make()),
    RequiredReauthenticationPage: ($) => $.run(LeaveToReauthentication.make()),
    UpdatedCompanyStatePage: ($, { texts }) => refreshing($, texts),
    DeletedCompanyPage: ($, { companyLabel }) =>
      refreshing($, {
        maybeDoneText: Option.some(`「${companyLabel}」を削除しました。`),
        actionText: "事業所を削除しました",
      }).run(pushCompanies),
    ClickedSkipToContent: ($) => $.run(FocusPageTitle.make({ keepsScroll: false })),
    SettledNavigation: ($, { isRestoringScroll }) =>
      $.run(FocusPageTitle.make({ keepsScroll: isRestoringScroll })),
    DeletedAccount: ($) => $.run(LeaveAfterAccountDeleted.make()),
    ChangedCompanyAfterLeavingPage: ($) => refreshing($, AFTER_LEAVING_PAGE),
  },
  subscriptions: ({ model }) => [
    Router.subscription(AccountRoute, model.route, (route) =>
      AccountMessage.ChangedRoute({ route }),
    ),
    Subscription.make(
      "settledNavigation",
      Stream.map(settledNavigations, ({ location }) =>
        AccountMessage.SettledNavigation({ isRestoringScroll: location.action === "pop" }),
      ),
    ),
    Subscription.make("accountDeleted", accountDeleted),
    Subscription.make("sessionExpired", sessionExpired),
    Subscription.make("settledAfterLeavingPage", settledAfterLeavingPage),
    ...(Entry.guards.Ready(model.entry)
      ? [enteredPage(pageKeyOf(model.route, model.entry.company.state))]
      : []),
  ],
  head: ({ model }) => [Head.title(documentTitleOf(titleOf(model.route)))],
  view: (h, model) => {
    const pageFallback = () => loadingStatusView(h, "読み込み中…");
    const frameView = <R>(company: CurrentCompanyModel, page: View.Child<AccountMessage, R>) =>
      View.build(h.div.class("flex min-h-svh flex-col bg-background md:flex-row"), [
        skipLinkView(h, AccountMessage.ClickedSkipToContent()),
        View.build(
          h.aside.class(
            "flex w-full flex-col gap-1 border-b p-4 md:w-60 md:shrink-0 md:border-b-0 md:border-r",
          ),
          [
            currentCompanyView(h, {
              company,
              isBlocked: h.reads.operations.isPageOperating,
              onSelect: (companyId) => AccountMessage.SelectedCompany({ companyId }),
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
          ],
        ),
        View.build(h.main.class("min-w-0 flex-1 p-4 sm:p-6 md:p-10"), [
          View.build(h.div.class("mx-auto max-w-2xl"), [page]),
        ]),
      ]);
    const content = Entry.match(model.entry, {
      Checking: () => fullScreenStatusView(h, "読み込み中…"),
      Ready: ({ company }) => {
        const companyMemberships = company.state;
        const framed = <R>(page: View.Child<AccountMessage, R>) => frameView(company, page);
        const slot = { key: pageKeyOf(model.route, companyMemberships), fallback: pageFallback };
        return AccountRoute.match(model.route, {
          NotFound: () => authErrorView(h, Option.none()),
          Profile: () =>
            framed(
              ProfilePage.render(h, {
                ...slot,
                props: { companyMemberships },
                onEmit: pageEventHandlers,
              }),
            ),
          Companies: () =>
            framed(
              CompaniesPage.render(h, {
                ...slot,
                props: {
                  companyMemberships,
                  switching: company.switching,
                },
                onEmit: companiesPageEventHandlers,
              }),
            ),
          CompanySettings: () =>
            framed(
              CompanySettingsPage.render(h, {
                ...slot,
                props: { companyMemberships },
                onEmit: companySettingsPageEventHandlers,
              }),
            ),
          Members: (route) =>
            framed(
              MembersPage.render(h, {
                ...slot,
                props: { companyMemberships, search: route.search },
                onEmit: pageEventHandlers,
              }),
            ),
          Security: () =>
            framed(
              SecurityPage.render(h, {
                ...slot,
                props: {},
                onEmit: pageEventHandlers,
              }),
            ),
          Sessions: () =>
            framed(
              SessionsPage.render(h, {
                ...slot,
                props: {},
                onEmit: pageEventHandlers,
              }),
            ),
          Connections: () =>
            framed(
              ConnectionsPage.render(h, {
                ...slot,
                props: {},
                onEmit: pageEventHandlers,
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
  FocusPageTitle.layer,
  RestorePageTitleFocus.layer,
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
        LeftPageSignal.layer,
        ChangesInFlight.layer,
        LatestAvatarUpload.layer,
      ),
    ),
  );

export const AccountApp = accountAppProviding(Layer.mergeAll(ACCOUNT_PAGES, ACCOUNT_COMMANDS));
