import type { ReauthenticationRequired, Unauthorized } from "@core/failures";

import type { TransportOutcome } from "./spa-contract-failure";

type LeavingFailureTag = Unauthorized["_tag"] | ReauthenticationRequired["_tag"];

export type FailureMessages<E extends { readonly _tag: string }> = {
  readonly [Tag in Exclude<E["_tag"], LeavingFailureTag>]: string;
};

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

export const failureTexts = <Declared extends object = never>(
  unexpectedText: string,
  declared: NoInfer<Declared>,
) => ({ ...declared, ...transportOutcomeTexts(unexpectedText) });

export const unavailableText = (text: string, failure: TransportOutcome): string =>
  `${text}${TRANSPORT_OUTCOME_WORDING[failure].unavailableNote}`;

export const staleNoticeOf = (actionText: string, failure: TransportOutcome): string =>
  `${actionText}が、表示の更新${TRANSPORT_OUTCOME_WORDING[failure].staleReason}。ページを再読み込みしてください。`;

export type ReloadTexts = Readonly<{
  tone: "Success" | "Error";
  doneText: string;
  actionText: string;
}>;

const textsOf =
  (tone: ReloadTexts["tone"]) =>
  (actionText: string): ReloadTexts => ({ tone, doneText: `${actionText}。`, actionText });

export const textsWhenDone = textsOf("Success");

export const textsWhenAlreadyGone = textsOf("Error");
