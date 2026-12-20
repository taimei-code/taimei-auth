type PageProp =
  | string
  | number
  | boolean
  | null
  | undefined
  | ReadonlyArray<PageProp>
  | Readonly<{ [key: string]: PageProp }>;

type PageProps = Readonly<Record<string, PageProp>>;

export const keyedByProps = <Props extends PageProps>(
  props: Props,
): Readonly<{ key: string; props: Props }> => ({
  key: JSON.stringify(props),
  props,
});
