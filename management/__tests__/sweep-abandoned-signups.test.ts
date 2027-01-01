import { expect, test } from "bun:test";

import { ttlHoursOf } from "../sweep-abandoned-signups";

test.each([
  [undefined, 24],
  ["48", 48],
  ["0.5", 0.5],
])("SWEEP_TTL_HOURS が %j なら、%d 時間より古い登録を対象にする", (given, hours) => {
  expect(ttlHoursOf(given)).toBe(hours);
});

test.each(["", " ", "0", "-1", "24h", "NaN", "Infinity"])(
  "SWEEP_TTL_HOURS が %j なら、対象を探さずに落ちる (空の値を 0 時間と読むと、登録の途中の人も消す)",
  (given) => {
    expect(() => ttlHoursOf(given)).toThrow("SWEEP_TTL_HOURS は 0 より大きい数にする");
  },
);
