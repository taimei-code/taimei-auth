import { expect, test } from "bun:test";
import { toRateWindowResult } from "../ttl-store";

test.each([1, 3])("TTL store の計数 %p は、そのまま count にする", (count) => {
  expect(toRateWindowResult(count)).toEqual({ count });
});

test.each([0, -1, Number.NaN])(
  "TTL store の計数 %p は契約に外れるので throw する (0 に潰すと、通す側の試行枠が storage の障害を黙って通す)",
  (count) => {
    expect(() => toRateWindowResult(count)).toThrow(/^incrementRateWindow:/);
  },
);
