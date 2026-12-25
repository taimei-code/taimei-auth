import { Effect } from "effect";
import type { TestHost } from "effect/ui/testing";

type MountedRoot = Pick<TestHost.Root<unknown, never, unknown>, "log" | "instance">;

const mountedOf = (root: MountedRoot, component: string) => {
  const isNamed = (path: string) =>
    component.endsWith("]")
      ? path.endsWith(`/${component}`)
      : new RegExp(`/${component}\\[[^\\]]*\\]$`).test(path);
  const mounted = root.log().findLast((entry) => entry._tag === "Mounted" && isNamed(entry.path));
  const instance = mounted?._tag === "Mounted" ? root.instance(mounted.instance) : undefined;
  if (instance === undefined) {
    throw new Error(`${component} が描かれていない`);
  }
  return instance;
};

export const dispatchToMounted = (root: MountedRoot, component: string, message: unknown) =>
  Effect.suspend(() => mountedOf(root, component).dispatch(message));
