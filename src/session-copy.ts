import { DateTime, Option, Schema } from "effect";

const decodeCopy = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Record(Schema.String, Schema.Unknown)),
);
const decodeUserRevision = Schema.decodeUnknownOption(
  Schema.Struct({ user: Schema.Struct({ revision: Schema.Finite }) }),
);
const decodeSessionUpdatedAt = Schema.decodeUnknownOption(
  Schema.Struct({ session: Schema.Struct({ updatedAt: Schema.DateTimeUtcFromString }) }),
);

type SessionCopy = Option.Option.Value<ReturnType<typeof decodeCopy>>;

const isUserNewer = (stored: SessionCopy, incoming: SessionCopy) =>
  Option.exists(
    Option.all([decodeUserRevision(stored), decodeUserRevision(incoming)]),
    ([kept, written]) => kept.user.revision > written.user.revision,
  );

const isSessionNewer = (stored: SessionCopy, incoming: SessionCopy) =>
  Option.exists(
    Option.all([decodeSessionUpdatedAt(stored), decodeSessionUpdatedAt(incoming)]),
    ([kept, written]) => DateTime.isGreaterThan(kept.session.updatedAt, written.session.updatedAt),
  );

export type MergedSessionCopy = { readonly value: string; readonly isStoredSessionKept: boolean };

export const mergeSessionCopy = (stored: string | null, incoming: string): MergedSessionCopy =>
  Option.match(Option.all([decodeCopy(stored), decodeCopy(incoming)]), {
    onNone: () => ({ value: incoming, isStoredSessionKept: false }),
    onSome: ([kept, written]) => {
      const isStoredSessionKept = isSessionNewer(kept, written);
      return {
        isStoredSessionKept,
        value: JSON.stringify({
          ...written,
          ...(isStoredSessionKept ? { session: kept.session } : {}),
          ...(isUserNewer(kept, written) ? { user: kept.user } : {}),
        }),
      };
    },
  });
