import { Effect } from "effect";
import type { Actor } from "../account/actor-contract";
import { passkeyProviderNameOf } from "./passkey-providers";
import { PasskeyRepo } from "../repositories";

export const listOwnedPasskeys = Effect.fnUntraced(function* (actor: Pick<Actor, "id">) {
  const rows = yield* PasskeyRepo.use((repo) => repo.listPasskeys(actor.id));
  return {
    passkeys: rows.map(({ id, createdAt, lastUsedAt, aaguid }) => ({
      id,
      createdAt,
      lastUsedAt,
      providerName: passkeyProviderNameOf(aaguid),
    })),
  };
});
