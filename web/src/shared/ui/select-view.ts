import { Schema } from "effect";
import { UiSchema, View } from "effect/ui";
import type { Html } from "effect/ui/html";

import { cn } from "../utils";
import { labelClassName, nativeSelectClassNames } from "./class-names";

export type SelectOption = Readonly<{ value: string; label: string; isDisabled?: boolean }>;

export type SelectViewConfig<M> = Readonly<{
  id: string;
  ariaLabel: string;
  title: string;
  value: string;
  options: ReadonlyArray<SelectOption>;
  isDisabled: boolean;
  onChange: (value: string) => M;
}>;

export const SelectLabel = UiSchema.TaggedEnum({
  Visible: { text: Schema.String },
  AriaOnly: { text: Schema.String },
});
export type SelectLabel = typeof SelectLabel.Type;

type NativeSelectConfig<M> = Readonly<{
  id: string;
  label: SelectLabel;
  value: string;
  options: ReadonlyArray<SelectOption>;
  isDisabled: boolean;
  onChange: (value: string) => M;
  className: string;
  title?: string;
}>;

const optionView = <M>(
  h: Html.H<M>,
  option: SelectOption,
  select: Readonly<{ value: string; isDisabled: boolean }>,
): View.Element<M> => {
  const isChosen = option.value === select.value;
  return View.build(
    h.option
      .key(option.value)
      .attr("value", option.value)
      .selected(isChosen)
      .disabled(option.isDisabled === true || (select.isDisabled && !isChosen)),
    [option.label],
  );
};

const nativeSelectView = <M>(h: Html.H<M>, config: NativeSelectConfig<M>): View.Element<M> => {
  const select = View.build(
    h.select
      .id(config.id)
      .attr("name", config.id)
      .value(config.value)
      .attr("aria-disabled", config.isDisabled ? "true" : undefined)
      .attr("title", config.title)
      .attr("aria-label", SelectLabel.is("AriaOnly")(config.label) ? config.label.text : undefined)
      .class(config.className)
      .on("change", ({ value }) => config.onChange(value)),
    config.options.map((option) => optionView(h, option, config)),
  );
  return SelectLabel.match(config.label, {
    Visible: ({ text }) =>
      View.build(h.div.class("space-y-2"), [
        h.label.attr("for", config.id).class(labelClassName).children(text),
        select,
      ]),
    AriaOnly: () => select,
  });
};

const COMPACT_SELECT_CLASS = cn(
  nativeSelectClassNames.root,
  "h-8 py-1 pl-2 font-medium",
  nativeSelectClassNames.gutter,
);

export const compactSelectView = <M>(h: Html.H<M>, config: SelectViewConfig<M>): View.Element<M> =>
  nativeSelectView(h, {
    id: config.id,
    label: SelectLabel.AriaOnly({ text: config.ariaLabel }),
    value: config.value,
    options: config.options,
    isDisabled: config.isDisabled,
    onChange: config.onChange,
    className: COMPACT_SELECT_CLASS,
    title: config.title,
  });

const FIELD_SELECT_CLASS = {
  InRow: cn(
    nativeSelectClassNames.root,
    nativeSelectClassNames.height,
    "h-9 w-28 text-sm",
    nativeSelectClassNames.gutter,
  ),
  InForm: cn(
    nativeSelectClassNames.root,
    nativeSelectClassNames.height,
    "sm:w-36",
    nativeSelectClassNames.gutter,
  ),
} as const;

export type FieldSelectViewConfig<M> = Readonly<{
  id: string;
  label: SelectLabel;
  value: string;
  options: ReadonlyArray<SelectOption>;
  isDisabled: boolean;
  onChange: (value: string) => M;
  placement: keyof typeof FIELD_SELECT_CLASS;
}>;

export const fieldSelectView = <M>(
  h: Html.H<M>,
  config: FieldSelectViewConfig<M>,
): View.Element<M> =>
  nativeSelectView(h, {
    id: config.id,
    label: config.label,
    value: config.value,
    options: config.options,
    isDisabled: config.isDisabled,
    onChange: config.onChange,
    className: FIELD_SELECT_CLASS[config.placement],
  });
