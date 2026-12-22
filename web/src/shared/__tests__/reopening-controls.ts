export const reopeningControls = <Props extends { readonly opening: string }>(
  play: { readonly root: { readonly setProps: (props: Props) => void } },
  first: Props,
) => {
  let props = first;
  const change = (next: (current: Props) => Props) => {
    props = next(props);
    play.root.setProps(props);
  };
  return {
    change,
    reopen: () => change((current) => ({ ...current, opening: `${current.opening}+` })),
  };
};
