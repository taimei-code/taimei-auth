type PageProps = Readonly<Record<string, string | number | boolean | null | undefined>>;

export const keyedByProps = <Props extends PageProps>(
  props: Props,
): Readonly<{ key: string; props: Props }> => ({
  key: JSON.stringify(props),
  props,
});
