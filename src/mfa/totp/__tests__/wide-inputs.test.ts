import { describe } from "bun:test";
import { Arbitrary, Schema } from "effect";
import * as OTPAuth from "otpauth";
import { oneOf, property } from "../../../__tests__/wide-inputs";
import { matchTotpCode } from "../totp-engine";

describe("TOTP", () => {
  const secret = new TextEncoder().encode("abcdefghijklmnopqrstuvwxyz012345");
  const totp = new OTPAuth.TOTP({ secret: new OTPAuth.Secret({ buffer: secret.buffer }) });
  const codeAt = (step: number) => totp.generate({ timestamp: step * 30_000 });

  property(
    "前後 1 段のコードだけが通り、返す段はそのコードを作った段",
    Arbitrary.all([
      Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum: 3, maximum: 90_000_000 }))),
      oneOf([-3, -2, -1, 0, 1, 2, 3]),
      oneOf([0, 1, 15_000, 29_999]),
    ]),
    ([step, offset, elapsed]) => {
      const code = codeAt(step + offset);
      const matched = matchTotpCode(secret, code, step * 30_000 + elapsed);
      const near = [step - 1, step, step + 1].filter((each) => codeAt(each) === code);
      return matched === null ? near.length === 0 : near.includes(matched);
    },
  );
});
