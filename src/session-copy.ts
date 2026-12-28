import { Option, Schema } from "effect";

const decodeCopy = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Record(Schema.String, Schema.Unknown)),
);
const decodeUserRevision = Schema.decodeUnknownOption(
  Schema.Struct({ user: Schema.Struct({ revision: Schema.Finite }) }),
);

type SessionCopy = Option.Option.Value<ReturnType<typeof decodeCopy>>;

const isUserNewer = (stored: SessionCopy, incoming: SessionCopy) =>
  Option.exists(
    Option.all([decodeUserRevision(stored), decodeUserRevision(incoming)]),
    ([kept, written]) => kept.user.revision > written.user.revision,
  );

export const mergeSessionCopy = (stored: string | null, incoming: string): string =>
  Option.match(Option.all([decodeCopy(stored), decodeCopy(incoming)]), {
    onNone: () => incoming,
    onSome: ([kept, written]) =>
      JSON.stringify({ ...written, ...(isUserNewer(kept, written) ? { user: kept.user } : {}) }),
  });
