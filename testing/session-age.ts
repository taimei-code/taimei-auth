import { Effect, Schema } from "effect";
import { AuthApi } from "../src/auth-service";
import { Forbidden } from "../src/failures";
import { betterAuthKey, isSessionTokenKey } from "../src/ttl-key";
import { TtlStore } from "../src/ttl-store-service";

const JsonRecord = Schema.Record(Schema.String, Schema.Json);

const StoredSession = Schema.StructWithRest(
  Schema.Struct({
    session: Schema.StructWithRest(Schema.Struct({ expiresAt: Schema.String }), [JsonRecord]),
  }),
  [JsonRecord],
);

export const decodeStoredSession = (raw: string | null | undefined) =>
  Schema.decodeUnknownEffect(StoredSession)(JSON.parse(raw ?? "null")).pipe(Effect.orDie);

export const withSessionTimestamps = (
  stored: typeof StoredSession.Type,
  timestamps: { readonly createdAt: string; readonly updatedAt?: string },
) => ({ ...stored, session: { ...stored.session, ...timestamps } });

export const backdateSignedInSession = Effect.fnUntraced(function* (
  headers: Headers,
  issuedSecondsAgo: number,
) {
  const signedIn = yield* AuthApi.use((authApi) => authApi.getSession(headers));
  const key = signedIn === null ? null : betterAuthKey(signedIn.session.token);
  if (key === null || !isSessionTokenKey(key)) return yield* new Forbidden();
  const ttlStore = yield* TtlStore;
  const stored = yield* decodeStoredSession(yield* ttlStore.get(key));
  const now = Date.now();
  const backdated = withSessionTimestamps(stored, {
    createdAt: new Date(now - issuedSecondsAgo * 1000).toISOString(),
  });
  const remainingSeconds = Math.ceil((new Date(stored.session.expiresAt).getTime() - now) / 1000);
  yield* ttlStore.writeSession(key, JSON.stringify(backdated), remainingSeconds);
});
