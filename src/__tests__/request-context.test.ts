import { describe, expect, test } from "bun:test";
import type { AuditLogEntry } from "@/db/repositories/audit-log";
import { CLIENT_IP_HEADER } from "../client-ip";
import {
  getClientContext,
  parseProxyTrust,
  type ProxyTrust,
  resolveBunClientIp,
  resolveCloudflareClientIp,
} from "../request-context";

const UNCONFIGURED: ProxyTrust = { _tag: "Unconfigured" };
const BEHIND_1: ProxyTrust = { _tag: "BehindProxy", hops: 1 };
const BEHIND_2: ProxyTrust = { _tag: "BehindProxy", hops: 2 };

test.each([
  ["未設定", undefined, UNCONFIGURED],
  ["空文字", "", UNCONFIGURED],
  ["空白のみ", "  ", UNCONFIGURED],
  ["負数", "-1", UNCONFIGURED],
  ["小数", "1.5", UNCONFIGURED],
  ["指数表記", "1e3", UNCONFIGURED],
  ["非数値", "many", UNCONFIGURED],
  ["16 進", "0x2", UNCONFIGURED],
  ["safe integer 超過", "9007199254740993", UNCONFIGURED],
  ["proxy 無し", "0", { _tag: "Direct" }],
  ["1 段", "1", BEHIND_1],
  ["前後空白付き", " 2 ", BEHIND_2],
])("AUTH_TRUSTED_PROXY_HOPS の解釈: %s (%p)", (_, raw, trust) => {
  expect<unknown>(parseProxyTrust(raw)).toEqual(trust);
});

const behind = (hops: number, headers: Record<string, string>) =>
  resolveBunClientIp(new Headers(headers), null, { _tag: "BehindProxy", hops });

const forwarded = (value: string, hops = 1) => behind(hops, { "x-forwarded-for": value });

const FORWARDING = { "x-forwarded-for": "203.0.113.9", "x-real-ip": "203.0.113.9" };

describe("resolveBunClientIp (Bun: Direct は接続の相手、BehindProxy は X-Forwarded-For を末尾から数える)", () => {
  test.each([
    ["proxy 1 段が付け足した単一要素はそのまま", "203.0.113.9", 1, "203.0.113.9"],
    [
      "client が先頭へ積んだ値は採らず末尾",
      "10.0.0.5, 198.51.100.7, 203.0.113.9",
      1,
      "203.0.113.9",
    ],
    ["hop 2 段は末尾から 2 番目", "10.0.0.5, 203.0.113.9, 198.51.100.7", 2, "203.0.113.9"],
    ["hop 1 段は末尾", "10.0.0.5, 203.0.113.9, 198.51.100.7", 1, "198.51.100.7"],
    ["列が hop 数より短ければ決めない", "203.0.113.9", 2, null],
    ["bracket + port 付き IPv6 は literal 部分", "10.0.0.5, [2001:db8::1]:443", 1, "2001:db8::1"],
    ["port と前後空白は除く", "10.0.0.5 ,  203.0.113.9:54321 ", 1, "203.0.113.9"],
  ])("%s: %p (%i 段) → %p", (_, value, hops, ip) => {
    expect(forwarded(value, hops)).toBe(ip);
  });

  test.each([
    ["空ヘッダ", ""],
    ["空要素で終わる列", "203.0.113.9, "],
    ["ホスト名", "proxy.internal"],
    ["octet 超過", "999.0.113.9"],
    ["IP 風の任意文字列", "203.0.113.9-forged"],
    ["group 過多 IPv6", "2001:db8:0:0:0:0:0:0:1"],
    ["'::' 2 個の IPv6", "2001::db8::1"],
    ["'::' で省略したのに明示 group が 8 個の IPv6", "1:2:3:4::5:6:7:8"],
    ["SQL 断片", "203.0.113.9' OR 1=1--"],
    ["zone id 付きの IPv6", "fe80::1%eth0"],
  ])("IP literal として読めない値なら IP を決めない: %s", (_, value) => {
    expect(forwarded(value)).toBeNull();
  });

  test.each([
    "203.0.113.9",
    "0.0.0.0",
    "255.255.255.255",
    "2001:db8::1",
    "::1",
  ])("正規の IP literal は保持する: %s", (value) => {
    expect(forwarded(value)).toBe(value);
  });

  test.each([
    ["198.51.100.7", "198.51.100.7"],
    ["::1", "::1"],
    [null, null],
    ["forged", null],
  ])("Direct は forwarding header を信用せず、接続の相手 %p から %p を採る", (peer, ip) => {
    expect(resolveBunClientIp(new Headers(FORWARDING), peer, { _tag: "Direct" })).toBe(ip);
  });

  test("X-Forwarded-For 不在なら X-Real-IP (最も近い proxy が見た peer) へ落とすのは 1 hop の時だけ", () => {
    const headers = { "x-real-ip": "203.0.113.9" };
    expect([behind(1, headers), behind(2, headers)]).toEqual(["203.0.113.9", null]);
  });

  test("X-Real-IP と食い違う X-Forwarded-For は client の注入で伸びた疑いがあるので採らず、IP を決めない", () => {
    const headers = { ...FORWARDING, "x-forwarded-for": "203.0.113.9, 10.0.0.5" };
    expect(behind(1, headers)).toBeNull();
  });

  test("cf-connecting-ip は Bun では client が送れるため読まない", () => {
    expect(behind(1, { "cf-connecting-ip": "203.0.113.9" })).toBeNull();
  });
});

test.each<[string, Record<string, string>, string | null]>([
  ["Cloudflare が edge で上書きする値を採る", { "cf-connecting-ip": "203.0.113.9" }, "203.0.113.9"],
  [
    "無ければ X-Forwarded-For / X-Real-IP があっても決めない",
    { "x-forwarded-for": "10.0.0.5", "x-real-ip": "10.0.0.5" },
    null,
  ],
  ["IP literal でなければ決めない", { "cf-connecting-ip": "forged" }, null],
])("resolveCloudflareClientIp (Workers: cf-connecting-ip のみ): %s", (_, headers, ip) => {
  expect(resolveCloudflareClientIp(new Headers(headers))).toBe(ip);
});

describe("getClientContext は、入口が決めて置いた IP の header だけを読む", () => {
  test("入口が置いた IP と user-agent を返す", () => {
    const headers = new Headers({ [CLIENT_IP_HEADER]: "203.0.113.9", "user-agent": "probe/1.0" });
    expect<unknown>(getClientContext(headers)).toEqual({
      ip: "203.0.113.9",
      userAgent: "probe/1.0",
    });
  });

  test.each([
    ["上限ちょうど", 512, 512],
    ["上限を 1 超えた", 513, 512],
  ])("%sの長さの user-agent は %i 文字から %i 文字になり、先頭を残す", (_, sent, kept) => {
    const raw = `probe/${"a".repeat(sent - "probe/".length)}`;
    expect<string>(getClientContext(new Headers({ "user-agent": raw })).userAgent).toBe(
      raw.slice(0, kept),
    );
  });

  test("audit event の userAgent に、長さを切っていない文字列は渡せない (typecheck が固定する)", () => {
    type UserAgentOf<Entry> = Entry extends { payload: { userAgent: infer UserAgent } }
      ? UserAgent
      : never;
    const accept = (_: UserAgentOf<AuditLogEntry>) => undefined;
    // @ts-expect-error
    const passRaw = (raw: string) => accept(raw);
    expect(passRaw).toBeFunction();
  });

  test.each<[string, Record<string, string>]>([
    ["client が書ける x-forwarded-for だけ", { "x-forwarded-for": "203.0.113.9" }],
    ["client が書ける cf-connecting-ip だけ", { "cf-connecting-ip": "203.0.113.9" }],
    ["IP として読めない値", { [CLIENT_IP_HEADER]: "forged" }],
  ])("%s では IP は unknown", (_, headers) => {
    expect(getClientContext(new Headers(headers)).ip).toBe("unknown");
  });

  test("headers 不在 / ヘッダ無しは unknown", () => {
    expect<unknown>([getClientContext(null), getClientContext(new Headers())]).toEqual([
      { ip: "unknown", userAgent: "unknown" },
      { ip: "unknown", userAgent: "unknown" },
    ]);
  });
});
