import { Array, Effect, Equal, Option, Schema } from "effect";
import { Nav } from "@foldkit/ui";
import { Command, Update } from "foldkit";
import type { Document, Html, HtmlBuilder } from "foldkit/html";
import { defineMessageUnion } from "foldkit/message";
import { UrlRequest } from "foldkit/navigation";
import { defineTaggedUnion } from "foldkit/schema";
import { modifyFields } from "foldkit/struct";
import { Url } from "foldkit/url";

import {
  NOTHING_RELEASED,
  ReleasedFeatures as ReleasedFeaturesSchema,
} from "@core/feature-flag-contract";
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

import * as CurrentCompany from "../../../account/foldkit/current-company";
import * as Connections from "../../../account/pages/foldkit/Connections";
import * as Profile from "../../../account/pages/foldkit/Profile";
import * as Security from "../../../account/pages/foldkit/Security";
import * as Sessions from "../../../account/pages/foldkit/Sessions";
import * as AuthError from "../../../auth/pages/foldkit/AuthError";
import * as Companies from "../../../company/pages/foldkit/Companies";
import * as CompanySettings from "../../../company/pages/foldkit/CompanySettings";
import * as Members from "../../../membership/pages/foldkit/Members";
import { SIGN_OUT_FAILED, signOut } from "../../../auth/sign-out";
import { leaveSpaToCompanySignup } from "../../../shared/leave-spa";
import * as ReleasedFeatures from "../../../shared/foldkit/released-features";
import { contractFailure, messageOnFailure } from "../../../shared/spa-contract-failure";
import { SpaHttpClient } from "../../../shared/spa-http-client";
import { Submission } from "../../../shared/foldkit/submission";
import { ACCOUNT_PAGE_TITLE_ID } from "../../../shared/ui/account-page-title-id";
import { buttonView } from "../../../shared/foldkit/ui/button-view";
import { focusTarget } from "../../../shared/foldkit/ui/focus-target";
import { Dialog, hasHeldReportIn, releaseDialogsIn } from "../../../shared/foldkit/ui/dialog-view";
import { fullScreenStatusView, iconView } from "../../../shared/foldkit/ui/icon-view";
import {
  NoticeToast,
  type NoticeTone,
  noticeOf,
  noticeToastView,
} from "../../../shared/foldkit/ui/toast-view";
import * as DocumentNavigation from "../../foldkit/document-navigation";
import { documentTitleOf, ERROR_PAGE_NAME } from "../../document-title";
import { screenFoldOf } from "../../screen-fold";
import {
  AccountRoute,
  companiesRouter,
  companySettingsRouter,
  connectionsRouter,
  membersRouter,
  profileRouter,
  securityRouter,
  sessionsRouter,
  urlToAccountRoute,
} from "./route";

const AccountScreen = defineTaggedUnion({
  Profile: { route: AccountRoute.subset(["Profile"]), model: Profile.Model },
  Companies: { route: AccountRoute.subset(["Companies"]), model: Companies.Model },
  CompanySettings: {
    route: AccountRoute.subset(["CompanySettings"]),
    model: CompanySettings.Model,
  },
  Members: { route: AccountRoute.subset(["Members"]), model: Members.Model },
  Security: { route: AccountRoute.subset(["Security"]), model: Security.Model },
  Sessions: { route: AccountRoute.subset(["Sessions"]), model: Sessions.Model },
  Connections: { route: AccountRoute.subset(["Connections"]), model: Connections.Model },
  NotFound: { route: AccountRoute.subset(["NotFound"]) },
});
type AccountScreen = typeof AccountScreen.Type;

const Entry = defineTaggedUnion({
  Checking: { route: AccountRoute },
  Ready: { currentCompany: CurrentCompany.Model, screen: AccountScreen },
});
type Entry = typeof Entry.Type;
type Ready = Extract<Entry, { readonly _tag: "Ready" }>;

const ScreenEntryFocus = defineTaggedUnion({
  Kept: {},
  PageTitle: {},
});
type ScreenEntryFocus = typeof ScreenEntryFocus.Type;

export const Model = Schema.Struct({
  pageVisit: Schema.Int,
  entry: Entry,
  screenEntryFocus: ScreenEntryFocus,
  signOut: Submission,
  toast: NoticeToast.Model,
  releasedFeatures: ReleasedFeaturesSchema,
});
export type Model = typeof Model.Type;

const LoadCompanyStateFailure = contractFailure(["Unauthorized"]);

export const Message = defineMessageUnion({
  GotDocumentNavigationMessage: { message: DocumentNavigation.Message },
  ClickedLink: { request: UrlRequest },
  ChangedUrl: { url: Url },
  SucceededLoadCompanyState: { state: CurrentCompany.CompanyMemberships },
  FailedLoadCompanyState: { failure: LoadCompanyStateFailure },
  GotReleasedFeaturesMessage: { message: ReleasedFeatures.Message },
  ClickedSignOut: {},
  SucceededSignOut: {},
  FailedSignOut: {},
  CompletedLeaveToCompanySignup: {},
  CompletedFocusPageTitle: {},
  GotCurrentCompanyMessage: { message: CurrentCompany.Message },
  GotProfileMessage: { message: Profile.Message },
  GotCompaniesMessage: { message: Companies.Message },
  GotCompanySettingsMessage: { message: CompanySettings.Message },
  GotMembersMessage: { message: Members.Message },
  GotSecurityMessage: { message: Security.Message },
  GotSessionsMessage: { message: Sessions.Message },
  GotConnectionsMessage: { message: Connections.Message },
  GotToastMessage: { message: NoticeToast.Message },
  GotLeftPageDialogMessage: { message: Dialog.Message },
});
export type Message = typeof Message.Type;

type UpdateReturn = Update.Return<Model, Message, SpaHttpClient>;
type Step = Update.Step<Model, Message, SpaHttpClient>;

const navigate = (command: Command.Command<DocumentNavigation.Message>) =>
  Command.mapMessage(command, (message) => Message.GotDocumentNavigationMessage({ message }));

export const LoadCompanyState = Command.define("LoadCompanyState", {
  messages: [Message.SucceededLoadCompanyState, Message.FailedLoadCompanyState],
  execute: CurrentCompany.readCompanyState.pipe(
    Effect.map((state) => Message.SucceededLoadCompanyState({ state })),
    messageOnFailure({
      failure: LoadCompanyStateFailure,
      asUnexpected: [],
      toMessage: (failure) => Message.FailedLoadCompanyState({ failure }),
    }),
  ),
});

const loadReleasedFeatures = () =>
  Command.mapMessage(ReleasedFeatures.LoadReleasedFeatures(), (message) =>
    Message.GotReleasedFeaturesMessage({ message }),
  );

export const LeaveToCompanySignup = Command.define("LeaveToCompanySignup", {
  messages: [Message.CompletedLeaveToCompanySignup],
  execute: Effect.sync(leaveSpaToCompanySignup).pipe(
    Effect.as(Message.CompletedLeaveToCompanySignup()),
  ),
});

export const FocusPageTitle = Command.define("FocusPageTitle", {
  messages: [Message.CompletedFocusPageTitle],
  execute: focusTarget(ACCOUNT_PAGE_TITLE_ID).pipe(Effect.as(Message.CompletedFocusPageTitle())),
});

export const SignOut = Command.define("SignOut", {
  messages: [Message.SucceededSignOut, Message.FailedSignOut],
  execute: Effect.promise(() => signOut()).pipe(
    Effect.map((result) =>
      result === "signedOut" ? Message.SucceededSignOut() : Message.FailedSignOut(),
    ),
  ),
});

const AFTER_SIGN_OUT_HREF = "/";

const TOAST_ID = "account-notices";

const toCurrentCompanyMessage = (message: CurrentCompany.Message) =>
  Message.GotCurrentCompanyMessage({ message });
const toProfileMessage = (message: Profile.Message) => Message.GotProfileMessage({ message });
const toCompaniesMessage = (message: Companies.Message) => Message.GotCompaniesMessage({ message });
const toCompanySettingsMessage = (message: CompanySettings.Message) =>
  Message.GotCompanySettingsMessage({ message });
const toMembersMessage = (message: Members.Message) => Message.GotMembersMessage({ message });
const toSecurityMessage = (message: Security.Message) => Message.GotSecurityMessage({ message });
const toSessionsMessage = (message: Sessions.Message) => Message.GotSessionsMessage({ message });
const toConnectionsMessage = (message: Connections.Message) =>
  Message.GotConnectionsMessage({ message });
const toToastMessage = (message: typeof NoticeToast.Message.Type) =>
  Message.GotToastMessage({ message });

const readyOf = (model: Model): Option.Option<Ready> =>
  Entry.matchOrElse(model.entry, { Ready: (ready) => Option.some(ready) }, () => Option.none());

const screenOf = (model: Model): Option.Option<AccountScreen> =>
  Option.map(readyOf(model), ({ screen }) => screen);

const routeOf = (model: Model): AccountRoute =>
  Entry.match(model.entry, {
    Checking: ({ route }) => route,
    Ready: ({ screen }) => screen.route,
  });

const withScreen = (model: Model, screen: AccountScreen): Model =>
  Entry.matchOrElse(
    model.entry,
    {
      Ready: ({ currentCompany }) =>
        modifyFields(model, { entry: (): Entry => Entry.Ready({ currentCompany, screen }) }),
    },
    () => model,
  );

const screenFold = screenFoldOf({ read: screenOf, write: withScreen });

const leaveToSignIn: Step = (model) => ({
  model,
  commands: [navigate(DocumentNavigation.LeaveToSignIn())],
});

const leaveToReauthentication: Step = (model) => ({
  model,
  commands: [navigate(DocumentNavigation.LeaveToReauthentication())],
});

const leaveAfterAccountDeleted: Step = (model) => ({
  model,
  commands: [navigate(DocumentNavigation.LeaveAfterAccountDeleted())],
});

const AFTER_LEAVING_PAGE: CurrentCompany.RefreshTexts = {
  maybeDoneText: Option.none(),
  actionText: "画面を移動しました",
};

type Entered = Readonly<{
  screen: AccountScreen;
  commands?: Update.Commands<Message, SpaHttpClient>;
}>;

const initScreen = (
  route: AccountRoute,
  visit: number,
  currentCompany: CurrentCompany.Model,
): Entered =>
  AccountRoute.match<Entered>(route, {
    Profile: (profile) => {
      const profileInit = Profile.init(visit);
      return {
        screen: AccountScreen.Profile({ route: profile, model: profileInit.model }),
        commands: Command.mapMessages(profileInit.commands, toProfileMessage),
      };
    },
    Companies: (companies) => {
      const companiesInit = Companies.init(visit);
      return {
        screen: AccountScreen.Companies({ route: companies, model: companiesInit.model }),
        commands: Command.mapMessages(companiesInit.commands, toCompaniesMessage),
      };
    },
    CompanySettings: (companySettings) => ({
      screen: AccountScreen.CompanySettings({
        route: companySettings,
        model: CompanySettings.init(visit, currentCompany.state),
      }),
    }),
    Members: (members) => {
      const membersInit = Members.init(visit, currentCompany.state, {
        service_name: members.service_name,
        redirect_url: members.redirect_url,
      });
      return {
        screen: AccountScreen.Members({ route: members, model: membersInit.model }),
        commands: Command.mapMessages(membersInit.commands, toMembersMessage),
      };
    },
    Security: (security) => {
      const securityInit = Security.init(visit);
      return {
        screen: AccountScreen.Security({ route: security, model: securityInit.model }),
        commands: Command.mapMessages(securityInit.commands, toSecurityMessage),
      };
    },
    Sessions: (sessions) => {
      const sessionsInit = Sessions.init(visit);
      return {
        screen: AccountScreen.Sessions({ route: sessions, model: sessionsInit.model }),
        commands: Command.mapMessages(sessionsInit.commands, toSessionsMessage),
      };
    },
    Connections: (connections) => {
      const connectionsInit = Connections.init(visit);
      return {
        screen: AccountScreen.Connections({ route: connections, model: connectionsInit.model }),
        commands: Command.mapMessages(connectionsInit.commands, toConnectionsMessage),
      };
    },
    NotFound: (notFound) => ({ screen: AccountScreen.NotFound({ route: notFound }) }),
  });

const enterScreen = (model: Model, ready: Ready, route: AccountRoute): UpdateReturn => {
  const leaving = ready.screen;
  const visit = model.pageVisit + 1;
  const { screen, ...start } = initScreen(route, visit, ready.currentCompany);
  const swapScreen: Step = (stepModel) => ({
    model: modifyFields(withScreen(stepModel, screen), { pageVisit: () => visit }),
    commands: Command.mapMessages(releaseDialogsIn(leaving), (message) =>
      Message.GotLeftPageDialogMessage({ message }),
    ),
  });
  const startScreen: Step = (stepModel) => ({ ...start, model: stepModel });
  return hasHeldReportIn(leaving)
    ? Update.combine(model, [swapScreen, refreshCompanyState(AFTER_LEAVING_PAGE), startScreen])
    : Update.combine(model, [swapScreen, startScreen]);
};

export const init = (url: Url): UpdateReturn => ({
  model: {
    pageVisit: 0,
    entry: Entry.Checking({ route: urlToAccountRoute(url) }),
    screenEntryFocus: ScreenEntryFocus.Kept(),
    signOut: Submission.Idle(),
    toast: NoticeToast.init({ id: TOAST_ID }),
    releasedFeatures: NOTHING_RELEASED,
  },
  commands: [loadReleasedFeatures(), LoadCompanyState()],
});

const becomeReady = (model: Model, state: CurrentCompany.CompanyMemberships): UpdateReturn =>
  Entry.matchOrElse(
    model.entry,
    {
      Checking: ({ route }) => {
        const visit = model.pageVisit + 1;
        const currentCompany = CurrentCompany.init(state);
        const { screen, ...start } = initScreen(route, visit, currentCompany);
        return {
          ...start,
          model: modifyFields(model, {
            pageVisit: () => visit,
            entry: (): Entry => Entry.Ready({ currentCompany, screen }),
          }),
        };
      },
    },
    () => ({ model }),
  );

const toastChild = {
  read: (model: Model) => Option.some(model.toast),
  write: (model: Model, nextToast: typeof NoticeToast.Model.Type): Model =>
    modifyFields(model, { toast: () => nextToast }),
  toParentMessage: toToastMessage,
  foldOutMessage: NoticeToast.OutMessage.match<Step>({
    DismissedToast: () => (model) => ({ model }),
  }),
};

const foldToast = Update.foldChild({ ...toastChild, update: NoticeToast.update });

const foldToastShow = Update.foldChild({ ...toastChild, update: NoticeToast.show });

const notify = (tone: NoticeTone, text: string): Step => foldToastShow(noticeOf(tone, text));

const notifyDone =
  (maybeDoneText: Option.Option<string>): Step =>
  (model) =>
    Option.match(maybeDoneText, {
      onNone: () => ({ model }),
      onSome: (text) => notify("Success", text)(model),
    });

const submittingCountOf = (model: Model): number =>
  Option.match(screenOf(model), {
    onNone: () => 0,
    onSome: (screen) =>
      AccountScreen.match(screen, {
        Profile: () => 0,
        Companies: ({ model: companies }) => Companies.submittingCount(companies),
        CompanySettings: ({ model: settings }) => CompanySettings.submittingCount(settings),
        Members: ({ model: members }) => Members.submittingCount(members),
        Security: () => 0,
        Sessions: () => 0,
        Connections: () => 0,
        NotFound: () => 0,
      }),
  });

const isCompanySwitchBlocked = (model: Model): boolean => submittingCountOf(model) > 0;

const reenterCompanyPage: Step = (model) =>
  Option.match(readyOf(model), {
    onNone: () => ({ model }),
    onSome: (ready) =>
      AccountScreen.isAnyOf(["CompanySettings", "Members"])(ready.screen)
        ? enterScreen(model, ready, ready.screen.route)
        : { model },
  });

const reloadReleasedFeatures: Step = (model) => ({
  model,
  commands: [loadReleasedFeatures()],
});

const currentCompanyChild = {
  read: (model: Model) => Option.map(readyOf(model), ({ currentCompany }) => currentCompany),
  write: (model: Model, nextCurrentCompany: CurrentCompany.Model): Model =>
    Option.match(readyOf(model), {
      onNone: () => model,
      onSome: ({ screen }) =>
        modifyFields(model, {
          entry: (): Entry => Entry.Ready({ currentCompany: nextCurrentCompany, screen }),
        }),
    }),
  toParentMessage: toCurrentCompanyMessage,
  foldOutMessage: CurrentCompany.OutMessage.match<Step>({
    Notified: ({ tone, text }) => notify(tone, text),
    RequiredSignIn: () => leaveToSignIn,
    RefreshedCompanyState: ({ maybeDoneText }) => notifyDone(maybeDoneText),
    ChangedCurrentMembership: ({ maybeDoneText }) =>
      Update.combine([notifyDone(maybeDoneText), reenterCompanyPage, reloadReleasedFeatures]),
  }),
};

const foldCurrentCompany = Update.foldChild({
  ...currentCompanyChild,
  update: CurrentCompany.update,
});

const foldCurrentCompanySwitch = Update.foldChild({
  ...currentCompanyChild,
  update: CurrentCompany.switchTo,
});

const foldCurrentCompanyRefresh = Update.foldChild({
  ...currentCompanyChild,
  update: CurrentCompany.refresh,
});

const refreshCompanyState = (texts: CurrentCompany.RefreshTexts): Step =>
  foldCurrentCompanyRefresh(texts);

const selectCompany = (companyId: string): Step => foldCurrentCompanySwitch(companyId);

const foldUnlessLeftPageChangedCompany = (
  model: Model,
  maybeCompanyChangeVisit: Option.Option<number>,
  foldPage: Step,
): UpdateReturn =>
  Option.exists(maybeCompanyChangeVisit, (visit) => visit !== model.pageVisit)
    ? refreshCompanyState(AFTER_LEAVING_PAGE)(model)
    : foldPage(model);

const pushCompanies: Step = (model) => ({
  model: modifyFields(model, {
    screenEntryFocus: (): ScreenEntryFocus => ScreenEntryFocus.PageTitle(),
  }),
  commands: [navigate(DocumentNavigation.PushUrl({ href: companiesRouter() }))],
});

const foldProfile = Update.foldChild({
  update: Profile.update,
  ...screenFold(AccountScreen.guards.Profile),
  toParentMessage: toProfileMessage,
  foldOutMessage: Profile.OutMessage.match<Step>({
    Notified: ({ tone, text }) => notify(tone, text),
    RequiredSignIn: () => leaveToSignIn,
  }),
});

const foldCompanies = Update.foldChild({
  update: Companies.update,
  ...screenFold(AccountScreen.guards.Companies),
  toParentMessage: toCompaniesMessage,
  foldOutMessage: Companies.OutMessage.match<Step>({
    Notified: ({ tone, text }) => notify(tone, text),
    RequiredSignIn: () => leaveToSignIn,
    UpdatedCompanyState: ({ texts }) => refreshCompanyState(texts),
    SelectedCompany: ({ companyId }) => selectCompany(companyId),
  }),
});

const foldCompanySettings = Update.foldChild({
  update: CompanySettings.update,
  ...screenFold(AccountScreen.guards.CompanySettings),
  toParentMessage: toCompanySettingsMessage,
  foldOutMessage: CompanySettings.OutMessage.match<Step>({
    Notified: ({ tone, text }) => notify(tone, text),
    RequiredSignIn: () => leaveToSignIn,
    UpdatedCompanyState: ({ texts }) => refreshCompanyState(texts),
    DeletedCompany: ({ companyName }) =>
      Update.combine([
        pushCompanies,
        refreshCompanyState({
          maybeDoneText: Option.some(`「${companyName}」を削除しました。`),
          actionText: "事業所を削除しました",
        }),
      ]),
  }),
});

const foldMembers = Update.foldChild({
  update: Members.update,
  ...screenFold(AccountScreen.guards.Members),
  toParentMessage: toMembersMessage,
  foldOutMessage: Members.OutMessage.match<Step>({
    Notified: ({ tone, text }) => notify(tone, text),
    RequiredSignIn: () => leaveToSignIn,
  }),
});

const foldSecurity = Update.foldChild({
  update: Security.update,
  ...screenFold(AccountScreen.guards.Security),
  toParentMessage: toSecurityMessage,
  foldOutMessage: Security.OutMessage.match<Step>({
    Notified: ({ tone, text }) => notify(tone, text),
    RequiredSignIn: () => leaveToSignIn,
    RequiredReauthentication: () => leaveToReauthentication,
  }),
});

const foldSessions = Update.foldChild({
  update: Sessions.update,
  ...screenFold(AccountScreen.guards.Sessions),
  toParentMessage: toSessionsMessage,
});

const foldConnections = Update.foldChild({
  update: Connections.update,
  ...screenFold(AccountScreen.guards.Connections),
  toParentMessage: toConnectionsMessage,
});

const updateByMessage = (model: Model, message: Message) =>
  Message.match<UpdateReturn>(message, {
    GotDocumentNavigationMessage: () => ({ model }),
    GotReleasedFeaturesMessage: ({ message: releasedFeaturesMessage }) => ({
      model: modifyFields(model, {
        releasedFeatures: () => ReleasedFeatures.releasedFeaturesOf(releasedFeaturesMessage),
      }),
    }),
    ClickedLink: ({ request }) => ({
      model,
      commands: [
        navigate(
          DocumentNavigation.commandForLink(
            request,
            (url) => !AccountRoute.guards.NotFound(urlToAccountRoute(url)),
          ),
        ),
      ],
    }),
    CompletedFocusPageTitle: () => ({ model }),
    ChangedUrl: ({ url }) => {
      const route = urlToAccountRoute(url);
      const settled = modifyFields(model, {
        screenEntryFocus: (): ScreenEntryFocus => ScreenEntryFocus.Kept(),
      });
      return Entry.match(model.entry, {
        Checking: () => ({
          model: modifyFields(settled, { entry: (): Entry => Entry.Checking({ route }) }),
        }),
        Ready: (ready) => {
          if (Equal.equals(ready.screen.route, route)) {
            return { model: settled };
          }
          const entered = enterScreen(settled, ready, route);
          return ScreenEntryFocus.match(model.screenEntryFocus, {
            Kept: () => entered,
            PageTitle: () => ({
              model: entered.model,
              commands: [...(entered.commands ?? []), FocusPageTitle()],
            }),
          });
        },
      });
    },
    SucceededLoadCompanyState: ({ state }) =>
      CurrentCompany.CompanyMemberships.matchOrElse(
        state,
        { NoCompany: () => ({ model, commands: [LeaveToCompanySignup()] }) },
        () => becomeReady(model, state),
      ),
    FailedLoadCompanyState: ({ failure }) =>
      failure === "Unauthorized"
        ? leaveToSignIn(model)
        : becomeReady(model, CurrentCompany.CompanyMemberships.Unavailable({ failure })),
    ClickedSignOut: () =>
      Submission.guards.Submitting(model.signOut)
        ? { model }
        : {
            model: modifyFields(model, { signOut: () => Submission.Submitting() }),
            commands: [SignOut()],
          },
    SucceededSignOut: () => ({
      model,
      commands: [navigate(DocumentNavigation.ReplaceDocument({ href: AFTER_SIGN_OUT_HREF }))],
    }),
    FailedSignOut: () =>
      notify("Error", SIGN_OUT_FAILED)(modifyFields(model, { signOut: () => Submission.Idle() })),
    CompletedLeaveToCompanySignup: () => ({ model }),
    GotCurrentCompanyMessage: ({ message: childMessage }) =>
      foldCurrentCompany(model, childMessage),
    GotProfileMessage: ({ message: pageMessage }) =>
      Profile.isAccountDeleted(pageMessage)
        ? leaveAfterAccountDeleted(model)
        : foldProfile(model, pageMessage),
    GotCompaniesMessage: ({ message: pageMessage }) =>
      Companies.isLastCompanyLeft(pageMessage)
        ? leaveAfterAccountDeleted(model)
        : foldUnlessLeftPageChangedCompany(
            model,
            Companies.visitOfCompanyChange(pageMessage),
            foldCompanies(pageMessage),
          ),
    GotCompanySettingsMessage: ({ message: pageMessage }) =>
      CompanySettings.isLastCompanyDeleted(pageMessage)
        ? leaveAfterAccountDeleted(model)
        : foldUnlessLeftPageChangedCompany(
            model,
            CompanySettings.visitOfCompanyChange(pageMessage),
            foldCompanySettings(pageMessage),
          ),
    GotMembersMessage: ({ message: pageMessage }) => foldMembers(model, pageMessage),
    GotSecurityMessage: ({ message: pageMessage }) => foldSecurity(model, pageMessage),
    GotSessionsMessage: ({ message: pageMessage }) => foldSessions(model, pageMessage),
    GotConnectionsMessage: ({ message: pageMessage }) => foldConnections(model, pageMessage),
    GotToastMessage: ({ message: toastMessage }) => foldToast(model, toastMessage),
    GotLeftPageDialogMessage: () => ({ model }),
  });

const isCompanyChanging = (model: Model): boolean =>
  Option.exists(currentCompanyChild.read(model), CurrentCompany.isBusy);

const isSwitchingCompany = (model: Model): boolean =>
  Option.exists(currentCompanyChild.read(model), CurrentCompany.isSwitching);

const startsPageOperationWhileCompanyChanging = (before: Model, after: Model): boolean =>
  isCompanyChanging(before) && submittingCountOf(after) > submittingCountOf(before);

const startsCompanySwitchWhilePageOperating = (before: Model, after: Model): boolean =>
  isCompanySwitchBlocked(before) && !isSwitchingCompany(before) && isSwitchingCompany(after);

export const update = (model: Model, message: Message): UpdateReturn => {
  const next = updateByMessage(model, message);
  return startsPageOperationWhileCompanyChanging(model, next.model) ||
    startsCompanySwitchWhilePageOperating(model, next.model)
    ? { model }
    : next;
};

const NAV_LINK_CLASS =
  "flex items-center gap-2 rounded-md px-3 py-2 text-sm font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-accent-foreground data-[current]:bg-accent data-[current]:font-semibold data-[current]:text-accent-foreground [&_svg]:size-4";

const NAV_GROUP_LABEL_CLASS =
  "mb-1 px-3 text-xs font-medium uppercase tracking-wide text-muted-foreground";

type NavRoute = Exclude<AccountRoute["_tag"], "NotFound">;

const NAV_ITEMS: Readonly<
  Record<NavRoute, Readonly<{ href: string; icon: IconNode; label: string }>>
> = {
  Companies: { href: companiesRouter(), icon: Building2, label: "所属事業所" },
  Members: { href: membersRouter({}), icon: Users, label: "メンバー" },
  CompanySettings: { href: companySettingsRouter(), icon: Settings2, label: "事業所設定" },
  Profile: { href: profileRouter(), icon: User, label: "プロフィール" },
  Security: { href: securityRouter(), icon: ShieldCheck, label: "セキュリティ" },
  Sessions: { href: sessionsRouter(), icon: Monitor, label: "セッション" },
  Connections: { href: connectionsRouter(), icon: Plug, label: "連携アカウント" },
};

const COMPANY_NAV_ROUTES: ReadonlyArray<NavRoute> = ["Companies", "Members", "CompanySettings"];

const ACCOUNT_NAV_ROUTES: ReadonlyArray<NavRoute> = [
  "Profile",
  "Security",
  "Sessions",
  "Connections",
];

const NAV_ROUTES: ReadonlyArray<NavRoute> = [...COMPANY_NAV_ROUTES, ...ACCOUNT_NAV_ROUTES];

const navLinkView = (item: Nav.ItemInfo<NavRoute>, h: HtmlBuilder<Message>): Html =>
  h.keyed("a")(
    item.value,
    [...item.link, h.Class(NAV_LINK_CLASS)],
    [iconView(NAV_ITEMS[item.value].icon, h), NAV_ITEMS[item.value].label],
  );

const navGroupView = (
  label: string,
  labelClass: string,
  items: ReadonlyArray<Nav.ItemInfo<NavRoute>>,
  h: HtmlBuilder<Message>,
): ReadonlyArray<Html> => [
  h.div([h.Class(labelClass)], [label]),
  ...items.map((item) => navLinkView(item, h)),
];

const sidebarNavView = (route: AccountRoute, h: HtmlBuilder<Message>): Html =>
  Nav.view<NavRoute>({
    items: NAV_ROUTES,
    ariaLabel: "アカウントのメニュー",
    toHref: (route) => NAV_ITEMS[route].href,
    isItemCurrent: (item) => AccountRoute.isAnyOf([item])(route),
    toView: ({ nav, items }) => {
      const [companyItems, accountItems] = Array.splitAt(items, COMPANY_NAV_ROUTES.length);
      return h.nav(
        [...nav, h.Class("flex flex-col gap-1")],
        [
          ...navGroupView("事業所", NAV_GROUP_LABEL_CLASS, companyItems, h),
          ...navGroupView("アカウント", `${NAV_GROUP_LABEL_CLASS} mt-3`, accountItems, h),
        ],
      );
    },
  });

const pageView = (
  screen: AccountScreen,
  currentCompany: CurrentCompany.Model,
  h: HtmlBuilder<Message>,
): Html =>
  AccountScreen.match(screen, {
    Profile: ({ model: pageModel }) =>
      h.submodel({
        slotId: "profile",
        view: Profile.view,
        model: pageModel,
        viewInputs: { currentCompany },
        toParentMessage: toProfileMessage,
      }),
    Companies: ({ model: pageModel }) =>
      h.submodel({
        slotId: "companies",
        view: Companies.view,
        model: pageModel,
        viewInputs: { currentCompany },
        toParentMessage: toCompaniesMessage,
      }),
    CompanySettings: ({ model: pageModel }) =>
      h.submodel({
        slotId: "company-settings",
        view: CompanySettings.view,
        model: pageModel,
        viewInputs: { currentCompany },
        toParentMessage: toCompanySettingsMessage,
      }),
    Members: ({ model: pageModel }) =>
      h.submodel({
        slotId: "members",
        view: Members.view,
        model: pageModel,
        viewInputs: { currentCompany },
        toParentMessage: toMembersMessage,
      }),
    Security: ({ model: pageModel }) =>
      h.submodel({
        slotId: "security",
        view: Security.view,
        model: pageModel,
        toParentMessage: toSecurityMessage,
      }),
    Sessions: ({ model: pageModel }) =>
      h.submodel({
        slotId: "sessions",
        view: Sessions.view,
        model: pageModel,
        toParentMessage: toSessionsMessage,
      }),
    Connections: ({ model: pageModel }) =>
      h.submodel({
        slotId: "connections",
        view: Connections.view,
        model: pageModel,
        toParentMessage: toConnectionsMessage,
      }),
    NotFound: () => AuthError.view(Option.none(), h),
  });

const frameView = (
  model: Model,
  currentCompany: CurrentCompany.Model,
  screen: AccountScreen,
  h: HtmlBuilder<Message>,
): Html =>
  h.div(
    [h.Class("flex min-h-svh bg-background")],
    [
      h.aside(
        [h.Class("flex w-60 flex-col gap-1 border-r p-4")],
        [
          h.submodel({
            slotId: "current-company",
            view: CurrentCompany.view,
            model: currentCompany,
            viewInputs: { isBlocked: isCompanySwitchBlocked(model) },
            toParentMessage: toCurrentCompanyMessage,
          }),
          sidebarNavView(screen.route, h),
          h.div(
            [h.Class("mt-auto border-t pt-3")],
            [
              buttonView(
                {
                  label: "ログアウト",
                  type: "button",
                  look: "navItem",
                  submission: Submission.Idle(),
                  isBlocked: Submission.guards.Submitting(model.signOut),
                  onClick: Message.ClickedSignOut(),
                  icon: LogOut,
                },
                h,
              ),
            ],
          ),
        ],
      ),
      h.main(
        [h.Class("flex-1 p-6 md:p-10")],
        [h.div([h.Class("mx-auto max-w-2xl")], [pageView(screen, currentCompany, h)])],
      ),
      noticeToastView(model.toast, toToastMessage, h),
    ],
  );

const titleOf = (route: AccountRoute): string =>
  AccountRoute.guards.NotFound(route) ? ERROR_PAGE_NAME : NAV_ITEMS[route._tag].label;

export const view = (model: Model, h: HtmlBuilder<Message>): Document => ({
  title: documentTitleOf(titleOf(routeOf(model))),
  body: Entry.match(model.entry, {
    Checking: () => fullScreenStatusView("読み込み中…", h),
    Ready: ({ currentCompany, screen }) =>
      AccountScreen.guards.NotFound(screen)
        ? AuthError.view(Option.none(), h)
        : frameView(model, currentCompany, screen, h),
  }),
});
