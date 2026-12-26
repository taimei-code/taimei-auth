import { Array, Effect, Schema } from "effect";
import { Command, Component, UiSchema, View } from "effect/ui";
import { Html } from "effect/ui/html";
import { Github } from "lucide";

import { providerLabel } from "../../auth/provider-label";
import { alertTextView } from "../../shared/ui/alert-text-view";
import { iconView, listLoadingStatusView } from "../../shared/ui/icon-view";
import {
  accountPageHeaderView,
  listEmptyView,
  listFootnoteView,
} from "../account-page-header-view";
import { SessionExpiry } from "../../shared/session-expiry";
import { listLinkedAccounts } from "../auth-client-read";
import { ConnectionsPage } from "../page-contracts";

const LinkedAccountRow = Schema.Struct({
  id: Schema.String,
  providerId: Schema.String,
  accountId: Schema.String,
});
type LinkedAccountRow = typeof LinkedAccountRow.Type;

const LinkedAccountList = UiSchema.TaggedEnum({
  Loading: {},
  Failed: {},
  Loaded: { accounts: Schema.Array(LinkedAccountRow) },
});
type LinkedAccountList = typeof LinkedAccountList.Type;

const ConnectionsMessage = UiSchema.TaggedEnum({
  CompletedLoadLinkedAccounts: { list: LinkedAccountList },
});

class LoadLinkedAccounts extends Command.Service<LoadLinkedAccounts>()(
  "account/LoadLinkedAccounts",
  { success: ConnectionsMessage },
) {
  static readonly layer = this.toLayer(
    Effect.map(
      SessionExpiry,
      (sessionExpiry) => () =>
        listLinkedAccounts(sessionExpiry).pipe(
          Effect.map((accounts) =>
            LinkedAccountList.Loaded({
              accounts: accounts.map(({ id, providerId, accountId }) => ({
                id,
                providerId,
                accountId,
              })),
            }),
          ),
          Effect.catchTag("AuthClientFailed", () => Effect.succeed(LinkedAccountList.Failed())),
          Effect.map((list) => ConnectionsMessage.CompletedLoadLinkedAccounts({ list })),
        ),
    ),
  );
}

const providerIconView = <M>(h: Html.H<M>, providerId: string): View.Element<M> =>
  providerId === "github"
    ? View.build(h.span.class("size-5"), [iconView(h, Github)])
    : View.build(h.span.class("text-base font-semibold uppercase").attr("aria-hidden", "true"), [
        providerId.charAt(0),
      ]);

const accountRowView = <M>(h: Html.H<M>, account: LinkedAccountRow): View.Element<M> =>
  View.build(h.li.key(account.id).class("flex items-center gap-4 py-4"), [
    h.div
      .class("flex size-10 shrink-0 items-center justify-center rounded-md bg-muted")
      .children(providerIconView(h, account.providerId)),
    h.div
      .class("min-w-0 flex-1")
      .children(
        h.p
          .class("font-medium capitalize")
          .attr("translate", "no")
          .children(providerLabel(account.providerId)),
        h.p
          .class("text-sm text-muted-foreground")
          .attr("translate", "no")
          .children(account.accountId),
      ),
  ]);

const listView = <M>(h: Html.H<M>, list: LinkedAccountList): View.Element<M> =>
  LinkedAccountList.match(list, {
    Loading: () => listLoadingStatusView(h, "読み込み中…"),
    Failed: () => alertTextView(h, "連携アカウントの取得に失敗しました"),
    Loaded: ({ accounts }) =>
      Array.match(accounts, {
        onEmpty: () => listEmptyView(h, "連携アカウントはありません。"),
        onNonEmpty: (rows) =>
          View.build(
            h.ul.attr("role", "list").class("divide-y"),
            rows.map((account) => accountRowView(h, account)),
          ),
      }),
  });

const ConnectionsNoDeps = Html.component({
  name: "Connections",
  props: ConnectionsPage.props,
  model: Schema.Struct({ list: LinkedAccountList }),
  message: ConnectionsMessage,
  events: ConnectionsPage.events,
}).make({
  init: ($) => $.set({ list: LinkedAccountList.Loading() }).run(LoadLinkedAccounts.make()),
  update: {
    CompletedLoadLinkedAccounts: ($, { list }) => $.evolve({ list }),
  },
  view: (h, model) =>
    View.build(h.div, [
      ...accountPageHeaderView(h, "連携アカウント", "外部サービスとの連携状況"),
      listView(h, model.list),
      listFootnoteView(h, "連携の追加 / 解除は実装予定です。"),
    ]),
});

export const Connections = ConnectionsNoDeps.pipe(Component.provide(LoadLinkedAccounts.layer));
