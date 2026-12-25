import { Schema } from "effect";
import type { View } from "effect/ui";
import type { Html } from "effect/ui/html";

import type { MfaCodeKind } from "@core/mfa/mfa-contract";

import { maybeRejectedMessage, type Submission } from "../shared/submission";
import { inputView } from "../shared/ui/input-view";

export const MfaCodeKindSchema: Schema.Codec<MfaCodeKind> = Schema.Literals([
  "totp",
  "recovery_code",
]);

const WHITESPACE = /\s+/g;
const HYPHEN_LIKE = /[-‐-―−ー]/g;

const PASTE_TOLERANT_MAX_LENGTH = 32;

export function normalizeMfaCode(raw: string, kind: MfaCodeKind): string {
  const halfWidth = raw.normalize("NFKC").replace(WHITESPACE, "");
  return kind === "totp" ? halfWidth.replace(HYPHEN_LIKE, "") : halfWidth.replace(HYPHEN_LIKE, "-");
}

type MfaCodeTexts = Readonly<{
  label: string;
  toggleLabel: string;
  hint: string;
  placeholder: string;
  inputMode: "numeric" | "text";
}>;

export const MFA_CODE_TEXTS: Readonly<Record<MfaCodeKind, MfaCodeTexts>> = {
  totp: {
    label: "確認コード",
    toggleLabel: "リカバリーコードを使う",
    hint: "認証アプリに表示されている 6 桁の数字を入力してください。",
    placeholder: "123456",
    inputMode: "numeric",
  },
  recovery_code: {
    label: "リカバリーコード",
    toggleLabel: "認証アプリの確認コードを使う",
    hint: "有効化時に控えたリカバリーコードを 1 つ入力してください (1 つにつき 1 回だけ使えます)。",
    placeholder: "xxxxx-xxxxx",
    inputMode: "text",
  },
};

export const otherMfaCodeKind = (kind: MfaCodeKind): MfaCodeKind =>
  kind === "totp" ? "recovery_code" : "totp";

export const mfaCodeInputView = <M>(
  h: Html.H<M>,
  config: Readonly<{
    id: string;
    kind: MfaCodeKind;
    value: string;
    onInput: (value: string) => M;
    submission: Submission;
  }>,
): View.Element<M> => {
  const { label, placeholder, inputMode, hint } = MFA_CODE_TEXTS[config.kind];
  return inputView(h, {
    id: config.id,
    label,
    type: "text",
    value: config.value,
    onInput: config.onInput,
    submission: config.submission,
    placeholder,
    autocomplete: "one-time-code",
    inputMode,
    maxLength: PASTE_TOLERANT_MAX_LENGTH,
    isAutoCorrectionOff: true,
    hint,
    maybeErrorMessage: maybeRejectedMessage(config.submission),
    enterKeyHint: "go",
  });
};
