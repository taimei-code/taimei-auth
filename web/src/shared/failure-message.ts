import { Cause, Option } from "effect";

import type { ReauthenticationRequired, Unauthorized } from "@core/failures";

import type { TransportOutcome } from "./spa-contract-failure";

type LeavingFailureTag = Unauthorized["_tag"] | ReauthenticationRequired["_tag"];

export type FailureOutcomes<E extends { readonly _tag: string }, A> = {
  readonly [Tag in Exclude<E["_tag"], LeavingFailureTag>]: A;
};

export type FailureMessages<E extends { readonly _tag: string }> = FailureOutcomes<E, string>;

export const failureOutcome = <E extends { readonly _tag: string }, A>(
  cause: Cause.Cause<E>,
  byTag: FailureOutcomes<E, A>,
  fallback: NoInfer<A>,
): A => {
  const outcomes: { readonly [tag: string]: A | undefined } = byTag;
  return Option.match(Cause.findErrorOption(cause), {
    onNone: () => fallback,
    onSome: (error) => outcomes[error._tag] ?? fallback,
  });
};

export const failureMessage = <E extends { readonly _tag: string }>(
  cause: Cause.Cause<E>,
  byTag: FailureMessages<E>,
  fallback: string,
): string => failureOutcome(cause, byTag, fallback);

const TRANSPORT_OUTCOME_WORDING: Readonly<
  Record<TransportOutcome, { readonly unavailableNote: string; readonly staleReason: string }>
> = {
  TimedOut: {
    unavailableNote: "応答が時間切れになりました。ページを再読み込みしてください。",
    staleReason: "が時間切れになりました",
  },
  Unexpected: { unavailableNote: "", staleReason: "に失敗しました" },
};

const OPERATION_TIMED_OUT =
  "応答が時間切れになったため、操作が済んだか確かめられませんでした。ページを再読み込みして確かめてください。";

export const transportOutcomeTexts = (
  unexpectedText: string,
): Readonly<Record<TransportOutcome, string>> => ({
  TimedOut: OPERATION_TIMED_OUT,
  Unexpected: unexpectedText,
});

export const unavailableText = (text: string, failure: TransportOutcome): string =>
  `${text}${TRANSPORT_OUTCOME_WORDING[failure].unavailableNote}`;

export const staleNoticeOf = (actionText: string, failure: TransportOutcome): string =>
  `${actionText}が、表示の更新${TRANSPORT_OUTCOME_WORDING[failure].staleReason}。ページを再読み込みしてください。`;

export type ReloadTexts = Readonly<{
  tone: "Success" | "Error";
  doneText: string;
  actionText: string;
}>;

export const textsWhenAlreadyGone = (actionText: string): ReloadTexts => ({
  tone: "Error",
  doneText: `${actionText}。`,
  actionText,
});
