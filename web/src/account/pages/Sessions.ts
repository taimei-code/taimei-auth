import { Array, Effect, Schema } from "effect";
import { Command, Component, UiSchema, View } from "effect/ui";
import { Html } from "effect/ui/html";
import { Monitor } from "lucide";

import { alertTextView } from "../../shared/ui/alert-text-view";
import { iconView, listLoadingStatusView } from "../../shared/ui/icon-view";
import {
  accountPageHeaderView,
  listEmptyView,
  listFootnoteView,
} from "../account-page-header-view";
import { AuthClient } from "../../shared/auth-client";
import { unavailableText } from "../../shared/failure-message";
import { messageOnFailure, UndistinguishedFailure } from "../../shared/spa-contract-failure";
import { SessionsPage } from "../page-contracts";

const SessionRow = Schema.Struct({
  id: Schema.String,
  userAgent: Schema.String,
  ipAddress: Schema.String,
  expiresAtLabel: Schema.String,
});
type SessionRow = typeof SessionRow.Type;

const SessionList = UiSchema.TaggedEnum({
  Loading: {},
  Failed: { failure: UndistinguishedFailure },
  Loaded: { sessions: Schema.Array(SessionRow) },
});
type SessionList = typeof SessionList.Type;

const SessionsMessage = UiSchema.TaggedEnum({
  CompletedLoadSessions: { list: SessionList },
});

const expiresAtFormatter = new Intl.DateTimeFormat("ja-JP", {
  dateStyle: "medium",
  timeStyle: "short",
});

class LoadSessions extends Command.Service<LoadSessions>()("account/LoadSessions", {
  success: SessionsMessage,
}) {
  static readonly layer = this.toLayer(
    Effect.map(
      AuthClient,
      (auth) => () =>
        auth.sessions.pipe(
          Effect.map((sessions) =>
            SessionList.Loaded({
              sessions: sessions.map((session) => ({
                id: session.id,
                userAgent: session.userAgent ?? "",
                ipAddress: session.ipAddress ?? "",
                expiresAtLabel: expiresAtFormatter.format(new Date(session.expiresAt)),
              })),
            }),
          ),
          messageOnFailure({
            failure: UndistinguishedFailure,
            toMessage: (failure) => SessionList.Failed({ failure }),
          }),
          Effect.map((list) => SessionsMessage.CompletedLoadSessions({ list })),
        ),
    ),
  );
}

const sessionRowView = <M>(h: Html.H<M>, session: SessionRow): View.Element<M> =>
  View.build(h.li.key(session.id).class("flex items-start gap-4 py-4"), [
    h.div
      .class("flex size-10 shrink-0 items-center justify-center rounded-md bg-muted")
      .children(h.span.class("size-5 text-muted-foreground").children(iconView(h, Monitor))),
    h.div.class("min-w-0 flex-1").children(
      h.p
        .class("font-medium")
        .attr("translate", "no")
        .children(session.userAgent || "不明なデバイス"),
      h.p
        .class("mt-1 text-sm text-muted-foreground")
        .children(
          "IP: ",
          h.span.attr("translate", "no").children(session.ipAddress || "—"),
          ` ・ 期限: ${session.expiresAtLabel}`,
        ),
    ),
  ]);

const listView = <M>(h: Html.H<M>, list: SessionList): View.Element<M> =>
  SessionList.match(list, {
    Loading: () => listLoadingStatusView(h, "読み込み中…"),
    Failed: ({ failure }) =>
      alertTextView(h, unavailableText("セッションの取得に失敗しました", failure)),
    Loaded: ({ sessions }) =>
      Array.match(sessions, {
        onEmpty: () => listEmptyView(h, "アクティブなセッションはありません。"),
        onNonEmpty: (rows) =>
          View.build(
            h.ul.attr("role", "list").class("divide-y"),
            rows.map((session) => sessionRowView(h, session)),
          ),
      }),
  });

const SessionsNoDeps = Html.component({
  name: "Sessions",
  props: SessionsPage.props,
  model: Schema.Struct({ list: SessionList }),
  message: SessionsMessage,
  events: SessionsPage.events,
}).make({
  init: ($) => $.set({ list: SessionList.Loading() }).run(LoadSessions.make()),
  update: {
    CompletedLoadSessions: ($, { list }) => $.evolve({ list }),
  },
  view: (h, model) =>
    View.build(h.div, [
      ...accountPageHeaderView(h, "セッション", "アクティブなログインセッション一覧"),
      listView(h, model.list),
      listFootnoteView(
        h,
        "セッションの個別ログアウト / 全デバイスからの一括ログアウトは実装予定です。",
      ),
    ]),
});

export const Sessions = SessionsNoDeps.pipe(Component.provide(LoadSessions.layer));
