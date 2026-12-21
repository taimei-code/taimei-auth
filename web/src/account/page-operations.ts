import { Array, Schema } from "effect";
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
