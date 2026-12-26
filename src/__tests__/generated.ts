const mulberry32 = (seed: number) => {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let mixed = Math.imul(state ^ (state >>> 15), state | 1);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
};

const randomFrom = (seed: number) => {
  const next = mulberry32(seed);
  const int = (below: number) => Math.floor(next() * below);
  const pick = (from: readonly string[]) => from[int(from.length)];
  const joined = (parts: readonly string[], maxParts: number) =>
    Array.from({ length: int(maxParts + 1) }, () => pick(parts)).join("");
  return { pick, joined };
};

type Random = ReturnType<typeof randomFrom>;

export const eachSeedAsync = async (count: number, body: (random: Random) => Promise<void>) => {
  for (let seed = 1; seed <= count; seed++) await body(randomFrom(seed));
};

const URL_PIECES = [
  "https:",
  "http:",
  "javascript:",
  "/",
  "//",
  "\\",
  "\\\\",
  "app.taimei-code.com",
  "auth.taimei-code.com",
  "localhost",
  "evil.com",
  "@",
  ":",
  ":443",
  ":8443",
  ".",
  "..",
  "%2f",
  "%5C",
  "%2E",
  "%00",
  "?",
  "#",
  "&",
  "=",
  "a",
  "-",
  "_",
  "~",
  "\t",
  "\n",
  "\r",
  " ",
  "\u0000",
  "\u3002",
  "\uff0f",
  "\u0430",
  "[::1]",
  "0x7f.1",
];

const URL_HEADS = [
  "",
  "/",
  "//",
  "https://app.taimei-code.com",
  "https://auth.taimei-code.com",
  "https://",
  "https:",
  "http://localhost",
];

export const urlLike = (random: Random) =>
  `${random.pick(URL_HEADS)}${random.joined(URL_PIECES, 8)}`;
