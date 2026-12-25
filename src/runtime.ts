import { Layer, ManagedRuntime } from "effect";
import { type EmailSender, EmailSenderLive } from "./email/sender";
import type { FeatureFlags } from "./feature-flags";
import { ttlStoreLayer } from "./ttl-store-service";
import type { TtlStoreBackend } from "./ttl-store";
import { AuthApiLive } from "./auth-wiring";
import { RepositoriesLive } from "./repositories";
import { TransactionLive } from "./transaction";

export const appLayer = (
  ttlStore: TtlStoreBackend,
  featureFlags: Layer.Layer<FeatureFlags>,
  emailSender: Layer.Layer<EmailSender> = EmailSenderLive,
) =>
  Layer.mergeAll(
    AuthApiLive,
    RepositoriesLive,
    TransactionLive,
    ttlStoreLayer(ttlStore),
    featureFlags,
    emailSender,
  );

export type AppServices = Layer.Success<ReturnType<typeof appLayer>>;

export type AppRuntime = ManagedRuntime.ManagedRuntime<AppServices, never>;

let runtime: AppRuntime | undefined;
let runtimeTtlStore: TtlStoreBackend | undefined;

export function initRuntime(
  ttlStore: TtlStoreBackend,
  featureFlags: Layer.Layer<FeatureFlags>,
  emailSender?: Layer.Layer<EmailSender>,
): AppRuntime {
  if (runtimeTtlStore !== undefined && runtimeTtlStore !== ttlStore) {
    throw new Error(
      "initRuntime: 別の TTL store で 2 回目を呼んだ (最初の結線のまま動くので止める)",
    );
  }
  runtimeTtlStore = ttlStore;
  runtime ??= ManagedRuntime.make(appLayer(ttlStore, featureFlags, emailSender));
  return runtime;
}

export function getRuntime(): AppRuntime {
  if (!runtime) throw new Error("getRuntime: initRuntime(ttlStore) を先に呼ぶ");
  return runtime;
}
