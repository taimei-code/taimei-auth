import { Schema } from "effect";
import { AsyncResult } from "effect/reactivity";
import { Command, Query, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";

const SessionRow = Schema.Struct({
  id: Schema.String,
  userAgent: Schema.String,
  ipAddress: Schema.String,
  expiresAtLabel: Schema.String,
});

export class ListSessions extends Query.Service<ListSessions>()("account/ListSessions", {
  success: Schema.Array(SessionRow),
  staleTime: "30 seconds",
}) {}

export class RevokeSessionFailed extends Schema.TaggedError<RevokeSessionFailed>()(
  "RevokeSessionFailed",
  {},
) {}

export class RevokeSession extends Command.Service<RevokeSession>()("account/RevokeSession", {
  args: { id: Schema.String },
  success: Schema.Void,
  error: RevokeSessionFailed,
}) {}

export const SessionsMessage = UiSchema.TaggedEnum({
  ClickedRevoke: { id: Schema.String },
  SucceededRevokeSession: { id: Schema.String },
  FailedRevokeSession: {},
});

export const Sessions = Html.component({
  name: "Sessions",
  model: Schema.Struct({ notice: Schema.String }),
  message: SessionsMessage,
  queries: { sessions: { query: ListSessions, args: () => ({}) } },
}).make({
  init: () => ({ notice: "" }),
  update: {
    ClickedRevoke: ($, { id }) =>
      $.run(
        RevokeSession.make({ id }).pipe(
          Command.match({
            onSuccess: () => SessionsMessage.SucceededRevokeSession({ id }),
            onFailure: () => SessionsMessage.FailedRevokeSession(),
          }),
        ),
      ),
    SucceededRevokeSession: ($) => $.evolve({ notice: "ログアウトしました" }),
    FailedRevokeSession: ($) => $.evolve({ notice: "ログアウトに失敗しました" }),
  },
  view: (h, model) =>
    h.div(
      h.h1("セッション"),
      AsyncResult.match(h.queries.sessions, {
        onInitial: () => h.p.attr("role", "status").children("読み込み中…"),
        onFailure: () => h.p.attr("role", "alert").children("セッションの取得に失敗しました"),
        onSuccess: ({ value }) =>
          value.length === 0
            ? h.p("アクティブなセッションはありません。")
            : h.ul(
                value.map((session) =>
                  h.li
                    .key(session.id)
                    .children(
                      session.userAgent,
                      h.button
                        .on("click", SessionsMessage.ClickedRevoke({ id: session.id }))
                        .children("ログアウト"),
                    ),
                ),
              ),
      }),
      model.notice !== "" && h.p.attr("role", "note").children(model.notice),
    ),
});

export const SessionsForgettingFailure = Html.component({
  name: "SessionsForgettingFailure",
  model: Schema.Struct({ notice: Schema.String }),
  message: SessionsMessage,
}).make({
  init: () => ({ notice: "" }),
  update: {
    // @ts-expect-error
    ClickedRevoke: ($, { id }) => $.run(RevokeSession.make({ id })),
    SucceededRevokeSession: ($) => $.model,
    FailedRevokeSession: ($) => $.model,
  },
  view: (h) => h.div(),
});
