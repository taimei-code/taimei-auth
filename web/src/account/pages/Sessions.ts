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
import { listSessions } from "../auth-client-read";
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
  Failed: {},
  Loaded: { sessions: Schema.Array(SessionRow) },
});
type SessionList = typeof SessionList.Type;

export const SessionsMessage = UiSchema.TaggedEnum({
  SucceededLoadSessions: { sessions: Schema.Array(SessionRow) },
  FailedLoadSessions: {},
});

const expiresAtFormatter = new Intl.DateTimeFormat("ja-JP", {
  dateStyle: "medium",
  timeStyle: "short",
});

export class LoadSessions extends Command.Service<LoadSessions>()("account/LoadSessions", {
  success: SessionsMessage,
}) {
  static readonly layer = this.toLayer(() =>
    listSessions.pipe(
      Effect.map((sessions) =>
        SessionsMessage.SucceededLoadSessions({
          sessions: sessions.map((session) => ({
            id: session.id,
            userAgent: session.userAgent ?? "",
            ipAddress: session.ipAddress ?? "",
            expiresAtLabel: expiresAtFormatter.format(new Date(session.expiresAt)),
          })),
        }),
      ),
      Effect.catchTag("AuthClientReadFailed", () =>
        Effect.succeed(SessionsMessage.FailedLoadSessions()),
      ),
    ),
  );
}

const whileLoading = <Next>(
  model: { readonly list: SessionList },
  next: () => Next,
): Next | typeof model => (SessionList.guards.Loading(model.list) ? next() : model);

const sessionRowView = <M>(h: Html.H<M>, session: SessionRow): View.Element<M> =>
  View.build(h.li.key(session.id).class("flex items-start gap-4 py-4"), [
    h.div
      .class("flex size-10 shrink-0 items-center justify-center rounded-md bg-muted")
      .children(h.span.class("size-5 text-muted-foreground").children(iconView(h, Monitor))),
    h.div.class("min-w-0 flex-1").children(
      h.p
        .class("truncate font-medium")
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
    Failed: () => alertTextView(h, "セッションの取得に失敗しました"),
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

export const SessionsNoDeps = Html.component({
  name: "Sessions",
  props: SessionsPage.props,
  model: Schema.Struct({ list: SessionList }),
  message: SessionsMessage,
  events: SessionsPage.events,
}).make({
  init: ($) => $.set({ list: SessionList.Loading() }).run(LoadSessions.make()),
  update: {
    SucceededLoadSessions: ($, { sessions }) =>
      whileLoading($.model, () => $.evolve({ list: SessionList.Loaded({ sessions }) })),
    FailedLoadSessions: ($) =>
      whileLoading($.model, () => $.evolve({ list: SessionList.Failed() })),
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
