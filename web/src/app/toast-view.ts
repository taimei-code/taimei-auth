import { Duration, Effect, Schema } from "effect";
import { Command, View } from "effect/ui";
import type { Html } from "effect/ui/html";
import { Toaster, ToastProvider, type ToastData } from "effect/ui/kit";

import { NoticeTone } from "../shared/notice-tone";
import { closeIconView } from "../shared/ui/icon-view";

export const NoticeToast = ToastProvider;

type NoticeBehavior = Readonly<{ timeoutMillis: number; priority: "low" | "high" }>;

const BEHAVIOR_BY_TONE: Readonly<Record<NoticeTone, NoticeBehavior>> = {
  Success: { timeoutMillis: Duration.toMillis(Duration.seconds(4)), priority: "low" },
  Error: { timeoutMillis: Duration.toMillis(Duration.seconds(10)), priority: "high" },
};

const LONE_SURROGATE = /\p{Surrogate}/gu;

const REPLACEMENT_CHARACTER = "\uFFFD";

export const noticeOf = (tone: NoticeTone, text: string): ToastData => ({
  id: `notice-${tone}-${encodeURIComponent(text.replace(LONE_SURROGATE, REPLACEMENT_CHARACTER))}`,
  title: text,
  type: tone,
  timeout: BEHAVIOR_BY_TONE[tone].timeoutMillis,
  priority: BEHAVIOR_BY_TONE[tone].priority,
});

export class ShowNotice extends Command.Service<ShowNotice>()("app/ShowNotice", {
  args: { tone: NoticeTone, text: Schema.String },
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const toaster = yield* Toaster;
      return ({ tone, text }) => toaster.add(noticeOf(tone, text));
    }),
  );
}

const ENTRY_CLASS =
  "flex w-80 max-w-[calc(100vw-2rem)] items-start gap-3 rounded-md border bg-background p-4 text-sm shadow-lg";

const ENTRY_CLASS_BY_TONE: Readonly<Record<NoticeTone, string>> = {
  Success: ENTRY_CLASS,
  Error: `${ENTRY_CLASS} border-destructive/40 bg-destructive/10 text-destructive`,
};

const VIEWPORT_CLASS =
  "z-[100] flex flex-col gap-2 p-4 inset-auto bottom-0 right-0 m-0 border-0 bg-transparent overflow-visible";

const toneOf = (type: string | undefined): NoticeTone => (type === "Error" ? "Error" : "Success");

export const noticeToastView = <M, R>(h: Html.H<M>, child: View.Content<M, R>) =>
  ToastProvider(h, {
    view: (toastProvider) =>
      View.build(h.div.class("contents"), [
        child,
        View.build(
          toastProvider.viewport(h.div.class(VIEWPORT_CLASS).attr("aria-label", "通知")),
          toastProvider.toasts.map((toast) =>
            View.build(
              toastProvider.root({
                element: h.div.class(ENTRY_CLASS_BY_TONE[toneOf(toast.type)]),
                toast,
              }),
              [
                toastProvider.title({ element: h.p.class("flex-1"), toast }).children(toast.title),
                View.build(
                  toastProvider.close({
                    element: h.button.class(
                      "-my-[calc((var(--target-size)-1.25rem)/2)] inline-flex min-h-target min-w-target shrink-0 items-center justify-center rounded-sm opacity-70 hover:opacity-100 active:opacity-50",
                    ),
                    toast,
                  }),
                  closeIconView(h),
                ),
              ],
            ),
          ),
        ),
      ]),
  });
