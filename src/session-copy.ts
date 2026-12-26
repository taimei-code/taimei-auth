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

export const withNewestUser = (stored: string | null, incoming: string): string =>
  Option.all([decodeCopy(stored), decodeCopy(incoming)]).pipe(
    Option.filter(([kept, written]) => isUserNewer(kept, written)),
    Option.map(([kept, written]) => JSON.stringify({ ...written, user: kept.user })),
    Option.getOrElse(() => incoming),
  );
