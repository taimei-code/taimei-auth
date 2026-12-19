import { Array, Option, Schema } from "effect";
import { UiSchema, View } from "effect/ui";
import { Html } from "effect/ui/html";

import { ACCOUNT_HOME_PATH } from "../src/shared/landing-paths";
import { Submission } from "../src/shared/submission";
import { alertTextView } from "../src/shared/ui/alert-text-view";
import { buttonLinkView, buttonView } from "../src/shared/ui/button-view";
import { alertVariants, badgeVariants, cardClassNames } from "../src/shared/ui/class-names";
import { searchInputView } from "../src/shared/ui/input-view";
import { cn } from "../src/shared/utils";
import { nonProductionBannerView } from "./non-production-banner-view";
import {
  type Destination,
  DevHomeProps,
  PAGE_TITLES,
  type PageAccount,
  type Viewer,
} from "./page-props";

export const DevHomeMessage = UiSchema.TaggedEnum({
  UpdatedQuery: { query: Schema.String },
});
type DevHomeMessage = typeof DevHomeMessage.Type;

const FILTER_SHOWN_ABOVE_ITEM_COUNT = 8;

const accountsMatching = (accounts: readonly PageAccount[], query: string) => {
  const normalizedQuery = query.trim().toLowerCase();
  return accounts.filter(({ name, email }) =>
    `${name} ${email}`.toLowerCase().includes(normalizedQuery),
  );
};

const ACCOUNTS_FORM_ID = "accounts";

const BROWSER_ACCOUNT_GROUP_LABEL = "この browser でログインした利用者";

const noticeTextOf = (viewer: Viewer): Option.Option<string> => {
  if (viewer._tag === "SignedIn") {
    return viewer.notice === "JustSignedIn"
      ? Option.some(`${viewer.account.name} でログインしました`)
      : Option.none();
  } else {
    return viewer.notice === "JustSignedOut" ? Option.some("ログアウトしました") : Option.none();
  }
};

const signedInIdOf = (viewer: Viewer): Option.Option<string> =>
  viewer._tag === "SignedIn" ? Option.some(viewer.account.id) : Option.none();

type H = Html.H<DevHomeMessage>;

const signedOutView = (h: H): View.Element<DevHomeMessage> =>
  View.build(h.div.class("space-y-1"), [
    h.p.class("font-medium").children("ログインしていません"),
    h.p
      .class("text-sm text-muted-foreground")
      .children("下の一覧から利用者を選ぶと、その利用者でログインします。"),
  ]);

const companyRowView = (
  h: H,
  company: PageAccount["companies"][number],
): View.Element<DevHomeMessage> =>
  View.build(h.div.key(company.id).class("flex items-center justify-between gap-3 px-3 py-2"), [
    h.dt
      .class("flex flex-wrap items-center gap-2")
      .children(
        company.name,
        company.isCurrent &&
          h.div.class(badgeVariants({ variant: "secondary" })).children("現在の事業所"),
      ),
    h.dd.children(h.div.class(badgeVariants({ variant: "outline" })).children(company.role)),
  ]);

const signedInView = (
  h: H,
  account: PageAccount,
  signOutAction: string,
): View.Element<DevHomeMessage> =>
  View.build(h.div.class("space-y-3"), [
    h.div.class("flex items-start justify-between gap-3").children(
      h.div
        .class("min-w-0 space-y-1")
        .children(
          h.p.class("font-medium").children(account.name),
          h.p.class("break-all text-sm text-muted-foreground").children(account.email),
        ),
      h.form
        .attr("method", "post")
        .attr("action", signOutAction)
        .children(
          buttonView(h, {
            label: "ログアウト",
            type: "submit",
            look: "outlineSmall",
            submission: Submission.Idle(),
            isBlocked: false,
          }),
        ),
    ),
    h.dl
      .class("divide-y rounded-md border text-sm")
      .attr("aria-label", "所属する事業所と role")
      .children(account.companies.map((company) => companyRowView(h, company))),
  ]);

const destinationView = (h: H, destination: Destination): View.Element<DevHomeMessage> =>
  destination._tag === "Application"
    ? View.build(h.div.class("space-y-3"), [
        h.dl
          .class("text-sm")
          .children(
            h.dt.class("text-muted-foreground").children("戻り先"),
            h.dd.class("break-all").children(destination.redirectUrl),
          ),
        buttonLinkView(h, { label: "アプリケーションに戻る", href: destination.redirectUrl }),
      ])
    : View.build(h.div.class("space-y-3"), [
        h.p
          .class("text-sm text-muted-foreground")
          .children(
            "戻り先のアプリケーションが指定されていないので、taimei-auth のアカウント管理画面を開きます。",
          ),
        buttonLinkView(h, { label: "アカウント管理画面を開く", href: ACCOUNT_HOME_PATH }),
      ]);

const listMessageView = (h: H, text: string): View.Element<DevHomeMessage> =>
  View.build(h.p.class("px-4 py-2 text-sm text-muted-foreground"), [text]);

const accountGroupView = (
  h: H,
  label: string,
  content: View.Element<DevHomeMessage>,
): View.Element<DevHomeMessage> =>
  View.build(h.fieldset.class("space-y-1"), [
    h.legend.class("px-4 text-xs font-medium text-muted-foreground").children(label),
    content,
  ]);

const accountRowsView = (
  h: H,
  accounts: ReadonlyArray<PageAccount>,
  maybeSignedInId: Option.Option<string>,
): View.Element<DevHomeMessage> =>
  View.build(
    h.ul,
    accounts.map((account) => {
      const isSignedIn = Option.contains(maybeSignedInId, account.id);
      return h.li.key(account.id).children(
        buttonView(h, {
          label: account.email,
          type: "submit",
          look: "listRow",
          submission: Submission.Idle(),
          isBlocked: isSignedIn,
          submitValue: { name: "userId", value: account.id },
          ...(isSignedIn ? { note: "ログイン中" } : {}),
        }),
      );
    }),
  );

const matchingGroupView = (
  h: H,
  label: string,
  accounts: ReadonlyArray<PageAccount>,
  maybeSignedInId: Option.Option<string>,
): View.Element<DevHomeMessage> | false =>
  Array.isReadonlyArrayNonEmpty(accounts) &&
  accountGroupView(h, label, accountRowsView(h, accounts, maybeSignedInId));

const browserGroupView = (
  h: H,
  props: DevHomeProps,
  shownAccounts: ReadonlyArray<PageAccount>,
  maybeSignedInId: Option.Option<string>,
): View.Element<DevHomeMessage> | false =>
  Array.isReadonlyArrayNonEmpty(props.browserAccounts)
    ? matchingGroupView(h, BROWSER_ACCOUNT_GROUP_LABEL, shownAccounts, maybeSignedInId)
    : accountGroupView(
        h,
        BROWSER_ACCOUNT_GROUP_LABEL,
        listMessageView(
          h,
          "ログインした状態でこの browser の開発者ホームを開くと、その利用者がここに出ます。",
        ),
      );

const accountListView = (
  h: H,
  props: DevHomeProps,
  query: string,
): View.Element<DevHomeMessage> => {
  const maybeSignedInId = signedInIdOf(props.viewer);
  const shownDevAccounts = accountsMatching(props.devAccounts, query);
  const shownBrowserAccounts = accountsMatching(props.browserAccounts, query);
  const isFilterShown =
    props.devAccounts.length + props.browserAccounts.length > FILTER_SHOWN_ABOVE_ITEM_COUNT;
  const isNothingMatched =
    query.trim() !== "" && shownDevAccounts.length + shownBrowserAccounts.length === 0;

  return View.build(
    h.section.class("space-y-3 border-t pt-6").attr("aria-labelledby", "accounts-heading"),
    [
      h.h2
        .id("accounts-heading")
        .class("text-sm font-medium text-muted-foreground")
        .children("ログインする利用者を選ぶ"),
      isFilterShown &&
        searchInputView(h, {
          id: "account-filter",
          label: "利用者を絞り込む",
          placeholder: "名前かメールで絞り込む",
          value: query,
          onInput: (nextQuery) => DevHomeMessage.UpdatedQuery({ query: nextQuery }),
          controls: ACCOUNTS_FORM_ID,
        }),
      h.form
        .id(ACCOUNTS_FORM_ID)
        .attr("method", "post")
        .attr("action", props.signInAction)
        .class("-mx-4 space-y-3")
        .children(
          matchingGroupView(h, "開発用アカウント", shownDevAccounts, maybeSignedInId),
          browserGroupView(h, props, shownBrowserAccounts, maybeSignedInId),
          isNothingMatched && listMessageView(h, `「${query}」に一致する利用者はいません。`),
        ),
    ],
  );
};

const noticeView = (h: H, viewer: Viewer): View.Element<DevHomeMessage> | undefined =>
  Option.match(noticeTextOf(viewer), {
    onNone: () => undefined,
    onSome: (notice) =>
      View.build(h.div.attr("role", "status").class(cn(alertVariants(), "bg-muted font-medium")), [
        notice,
      ]),
  });

const devHomeCardView = (h: H, props: DevHomeProps, query: string): View.Element<DevHomeMessage> =>
  View.build(h.div.class(`${cardClassNames.root} w-full max-w-sm`), [
    h.div
      .class(cardClassNames.header)
      .children(
        h.div.class(cardClassNames.title).children(h.h1.children(PAGE_TITLES.DevHome)),
        h.div
          .class(cardClassNames.description)
          .children("ログインする利用者を切り替えて、アプリケーションに戻って確かめます。"),
      ),
    h.div.class(`${cardClassNames.content} space-y-6`).children(
      h.div.class("space-y-4").children(
        h.section
          .class("space-y-3")
          .attr("aria-labelledby", "signed-in")
          .children(
            h.h2
              .id("signed-in")
              .class("text-sm font-medium text-muted-foreground")
              .children("ログイン中の利用者"),
            props.viewer._tag === "SignedIn"
              ? signedInView(h, props.viewer.account, props.signOutAction)
              : signedOutView(h),
          ),
        noticeView(h, props.viewer),
        destinationView(h, props.destination),
      ),
      accountListView(h, props, query),
    ),
  ]);

const featureFlagsLinkView = (h: H, props: DevHomeProps): View.Element<DevHomeMessage> | false =>
  props.featureFlagsHref !== null &&
  View.build(
    h.nav.class("w-full max-w-sm md:w-auto md:pt-2").attr("aria-label", "ほかの開発用のページ"),
    [
      h.a
        .attr("href", props.featureFlagsHref)
        .class("inline-block py-1 text-sm font-medium underline underline-offset-4")
        .children("フィーチャーフラグ"),
    ],
  );

const unreadablePropsView = (h: H): View.Element<DevHomeMessage> =>
  alertTextView(h, "開発者ホームの情報を読めませんでした。ページを再読み込みしてください。");

export const DevHome = Html.component({
  name: "DevHome",
  props: Schema.Option(DevHomeProps),
  model: Schema.Struct({ query: Schema.String }),
  message: DevHomeMessage,
}).make({
  init: () => ({ query: "" }),
  update: {
    UpdatedQuery: ($, { query }) => $.evolve({ query }),
  },
  view: (h, model) =>
    h.div.children(
      nonProductionBannerView(h),
      h.main
        .class(
          "flex flex-col items-center gap-6 p-6 md:flex-row md:items-start md:justify-center md:p-10",
        )
        .children(
          Option.match(h.props, {
            onNone: () => [unreadablePropsView(h)],
            onSome: (props) => [
              devHomeCardView(h, props, model.query),
              featureFlagsLinkView(h, props),
            ],
          }),
        ),
    ),
});
