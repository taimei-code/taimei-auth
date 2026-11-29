import { Option } from "effect";

type ScreenAccess<Model, Screen> = Readonly<{
  read: (model: Model) => Option.Option<Screen>;
  write: (model: Model, screen: Screen) => Model;
}>;

export const screenFoldOf =
  <Model, Screen>(access: ScreenAccess<Model, Screen>) =>
  <Current extends Screen & Readonly<{ model: unknown }>>(
    isCurrent: (screen: Screen) => screen is Current,
  ) => {
    const currentOf = (model: Model) => Option.filter(access.read(model), isCurrent);
    return {
      read: (model: Model) =>
        Option.map(currentOf(model), (current): Current["model"] => current.model),
      write: (model: Model, next: Current["model"]): Model =>
        Option.match(currentOf(model), {
          onNone: () => model,
          onSome: (current) => access.write(model, { ...current, model: next }),
        }),
    };
  };
