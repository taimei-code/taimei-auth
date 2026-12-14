import { plugin } from "bun";

class PlatformObject<Env> {
  constructor(
    readonly ctx: unknown,
    readonly env: Env,
  ) {}
}

plugin({
  name: "cloudflare-workers-stub",
  setup(build) {
    build.module("cloudflare:workers", () => ({
      exports: { WorkerEntrypoint: PlatformObject, DurableObject: PlatformObject },
      loader: "object",
    }));
  },
});
