import { Array, Schema, Struct } from "effect";
import { Component, UiSchema } from "effect/ui";

export const PageOperations = Component.define({
  name: "PageOperations",
  props: Schema.Struct({ isCompanyChanging: Schema.Boolean }),
  model: Schema.Null,
  message: UiSchema.TaggedEnum({}),
  shares: {
    value: ({ props, collected }) => ({
      isCompanyChanging: props.isCompanyChanging,
      isPageOperating: Array.some(collected, (isOperating) => isOperating),
    }),
    collects: { schema: Schema.Boolean },
  },
}).make({
  init: () => null,
  update: {},
});

type OperatingBy<Model> = { readonly [Field in keyof Model]-?: (value: Model[Field]) => boolean };

export const notAnOperation = () => false;

export const reportingOperations = <Model extends object = never>(
  operatingBy: OperatingBy<NoInfer<Model>>,
) => ({
  provider: PageOperations,
  report: (model: Model): boolean =>
    Struct.keys(operatingBy).some((field) => operatingBy[field](model[field])),
});
