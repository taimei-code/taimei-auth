import { Option } from "effect";
import { View } from "effect/ui";
import type { Html } from "effect/ui/html";
import { Input } from "effect/ui/kit";

import { fieldRef } from "../focus-field";
import { isSubmitting, type Submission } from "../submission";
import { inputClassName, labelClassName } from "./class-names";

export type InputViewConfig<M> = Readonly<{
  id: string;
  label: string;
  type: "text" | "email";
  value: string;
  onInput?: (value: string) => M;
  submission: Submission;
  placeholder: string;
  autocomplete: "name" | "email" | "username" | "organization" | "one-time-code" | "off";
  enterKeyHint: "go" | "send" | "next" | "done";
  maybeErrorMessage: Option.Option<string>;
  inputMode?: "numeric" | "text";
  maxLength?: number;
  isAutoCorrectionOff?: boolean;
  hint?: string;
  isDisabled?: boolean;
}>;

const inputHintId = (id: string): string => `${id}-hint`;

const inputErrorId = (id: string): string => `${id}-error`;

const describedByOf = <M>(config: InputViewConfig<M>): string | undefined => {
  const ids = [
    ...(config.hint === undefined ? [] : [inputHintId(config.id)]),
    ...(Option.isSome(config.maybeErrorMessage) ? [inputErrorId(config.id)] : []),
  ];
  return ids.length === 0 ? undefined : ids.join(" ");
};

const AUTO_CORRECTION_OFF: Readonly<Record<string, string>> = {
  autocapitalize: "off",
  autocorrect: "off",
  spellcheck: "false",
};

const onUpdateOf = <M>(onInput: ((value: string) => M) | undefined) =>
  onInput === undefined ? undefined : ({ value }: { readonly value: string }) => onInput(value);

export const inputView = <M>(h: Html.H<M>, config: InputViewConfig<M>): View.Element<M> => {
  const isRequired = config.isDisabled !== true;
  return View.build(h.div.class("space-y-2"), [
    h.div
      .class("flex items-baseline gap-1")
      .children(
        h.label.attr("for", config.id).class(labelClassName).children(config.label),
        isRequired &&
          h.span.attr("aria-hidden", "true").class("text-sm text-destructive").children("*"),
      ),
    config.hint !== undefined &&
      h.p.id(inputHintId(config.id)).class("text-xs text-muted-foreground").children(config.hint),
    Input(h, {
      props: {
        value: config.value,
        disabled: config.isDisabled === true || isSubmitting(config.submission),
      },
      onUpdate: onUpdateOf(config.onInput),
    })
      .id(config.id)
      .ref(fieldRef(config.id))
      .class(inputClassName)
      .attrs({
        type: config.type,
        name: config.id,
        placeholder: config.placeholder,
        required: isRequired ? "" : undefined,
        autocomplete: config.autocomplete,
        enterkeyhint: config.enterKeyHint,
        "aria-invalid": Option.isSome(config.maybeErrorMessage) ? "true" : "false",
        "aria-describedby": describedByOf(config),
        inputmode: config.inputMode,
        maxlength: config.maxLength === undefined ? undefined : String(config.maxLength),
        ...(config.isAutoCorrectionOff === true || config.type === "email"
          ? AUTO_CORRECTION_OFF
          : {}),
      }),
    Option.match(config.maybeErrorMessage, {
      onNone: () => undefined,
      onSome: (message) =>
        h.p.id(inputErrorId(config.id)).class("text-sm text-destructive").children(message),
    }),
  ]);
};

export const hiddenInputView = <M>(
  h: Html.H<M>,
  config: Readonly<{ name: string; value: string; id?: string }>,
): View.Element<M> =>
  View.build(
    Input(h, { props: { value: config.value } })
      .id(config.id ?? config.name)
      .attrs({ type: "hidden", name: config.name, "aria-hidden": "true" }),
    [],
  );

export const searchInputView = <M>(
  h: Html.H<M>,
  config: Readonly<{
    id: string;
    label: string;
    placeholder: string;
    value: string;
    onInput: (value: string) => M;
    controls: string;
  }>,
): View.Element<M> =>
  View.build(h.search, [
    h.label.attr("for", config.id).class("sr-only").children(config.label),
    Input(h, {
      props: { value: config.value },
      onUpdate: ({ value }) => config.onInput(value),
    })
      .id(config.id)
      .class(inputClassName)
      .attrs({
        type: "search",
        name: config.id,
        placeholder: config.placeholder,
        autocomplete: "off",
        "aria-controls": config.controls,
      })
      .attrs(AUTO_CORRECTION_OFF),
  ]);
