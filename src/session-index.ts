import { Option, Schema } from "effect";

const SessionIndexEntry = Schema.Struct({ token: Schema.String, expiresAt: Schema.Finite });
type SessionIndexEntry = typeof SessionIndexEntry.Type;

export const SessionIndexJson = Schema.fromJsonString(Schema.Array(SessionIndexEntry));

const decodeStoredItems = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Array(Schema.Unknown)),
);
const decodeEntry = Schema.decodeUnknownOption(SessionIndexEntry);

export type MergedSessionIndex = { readonly value: string; readonly ttlSeconds: number };

const entriesOf = (raw: string | null): SessionIndexEntry[] =>
  Option.getOrElse(decodeStoredItems(raw ?? "[]"), () => []).flatMap((item) =>
    Option.toArray(decodeEntry(item)),
  );

export const mergeSessionIndex = (
  stored: string | null,
  incoming: string,
  now: number,
): MergedSessionIndex => {
  const byToken = new Map(
    [...entriesOf(stored), ...entriesOf(incoming)].map((entry) => [entry.token, entry]),
  );
  const merged = [...byToken.values()]
    .filter(({ expiresAt }) => expiresAt > now)
    .sort((a, b) => a.expiresAt - b.expiresAt);
  const latest = merged.at(-1)?.expiresAt ?? now;
  return {
    value: JSON.stringify(merged),
    ttlSeconds: Math.max(0, Math.ceil((latest - now) / 1000)),
  };
};
