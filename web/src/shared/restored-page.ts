import { Stream } from "effect";

export const restoredPages = Stream.suspend(() =>
  typeof window === "undefined"
    ? Stream.empty
    : Stream.fromEventListener<PageTransitionEvent>(window, "pageshow").pipe(
        Stream.filter(({ persisted }) => persisted),
      ),
);
