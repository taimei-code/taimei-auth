import { View } from "effect/ui";
import type { Html } from "effect/ui/html";
import { Input } from "effect/ui/kit";

export type RadioOption<Value extends string> = Readonly<{ value: Value; label: string }>;

type RadioFieldsetViewConfig<Value extends string, M> = Readonly<{
  id: string;
  legend: string;
  name: string;
  options: ReadonlyArray<RadioOption<Value>>;
  selected: Value;
  onSelect: (value: Value) => M;
  isDisabled: boolean;
}>;

const radioView = <Value extends string, M>(
  h: Html.H<M>,
  config: RadioFieldsetViewConfig<Value, M>,
  option: RadioOption<Value>,
): View.Element<M> => {
  const id = `${config.id}-${option.value}`;
  return View.build(
    h.label.attr("for", id).class("flex min-h-target min-w-target items-center gap-2 text-sm"),
    [
      Input(h, { props: { value: option.value, disabled: config.isDisabled } })
        .id(id)
        .attrs({ type: "radio", name: config.name })
        .checked(option.value === config.selected)
        .on("change", config.onSelect(option.value)),
      option.label,
    ],
  );
};

export const radioFieldsetView = <Value extends string, M>(
  h: Html.H<M>,
  config: RadioFieldsetViewConfig<Value, M>,
): View.Element<M> =>
  View.build(h.fieldset.id(config.id).class("space-y-2"), [
    h.legend.id(`${config.id}-legend`).class("text-sm font-medium").children(config.legend),
    config.options.map((option) => radioView(h, config, option)),
  ]);
