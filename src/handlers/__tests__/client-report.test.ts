import { describe, expect, test } from "bun:test";
import { jsonPost } from "../../__tests__/scenario";
import { recordSentry } from "../../__tests__/sentry-recorder";
import { buildTestApp } from "../../__tests__/test-app";
import { CLIENT_IP_HEADER } from "../../client-ip";
import {
  REPORTED_POSITIONS_MAX,
  REPORTED_TEXT_MAX_LENGTH,
} from "../../client-report/client-report-contract";

const REPORT = {
  method: "GET",
  path: "/api/account/companies/company-1/members",
  positions: ["members.[].role"],
};

const uniqueIp = () => `2001:db8::${crypto.randomUUID().slice(0, 4)}`;

const send = (body: unknown, ip = uniqueIp()) =>
  buildTestApp().request("/api/unreadable-responses", jsonPost(body, { [CLIENT_IP_HEADER]: ip }));

describe("SPA が読めなかった応答の報告を受ける口", () => {
  const sentry = recordSentry();

  test("session の無い画面からも受け、endpoint の名前で分かれる warning を、id を含めずに Sentry に 1 件残す", async () => {
    const before = sentry.messages.length;

    const response = await send(REPORT);

    expect(response.status).toBe(200);
    expect(sentry.messages.slice(before)).toEqual([
      {
        message: "SPA が応答を読めなかった: membership.list",
        context: {
          level: "warning",
          tags: { component: "spa-unreadable-response", endpoint: "membership.list" },
          extra: { positions: REPORT.positions },
        },
      },
    ]);
  });

  test.each([
    ["長すぎる path", { ...REPORT, path: "a".repeat(REPORTED_TEXT_MAX_LENGTH + 1) }],
    ["項目の名前でない位置", { ...REPORT, positions: ["https://evil.example.com/ を見て"] }],
    ["長すぎる位置", { ...REPORT, positions: ["a".repeat(REPORTED_TEXT_MAX_LENGTH + 1)] }],
    ["多すぎる位置", { ...REPORT, positions: Array(REPORTED_POSITIONS_MAX + 1).fill("a") }],
  ])("%sは 400 で、Sentry に残さない", async (_, body) => {
    const before = sentry.messages.length;

    expect((await send(body)).status).toBe(400);
    expect(sentry.messages.slice(before)).toEqual([]);
  });

  test("決まった path の endpoint を、id を持つ path の endpoint と取り違えない", async () => {
    const before = sentry.messages.length;

    await send({ ...REPORT, method: "POST", path: "/api/account/companies/add" });

    expect(sentry.messages[before]?.context?.tags?.endpoint).toBe("company.add");
  });

  test("契約に無い path は 404 で、Sentry に残さない", async () => {
    const before = sentry.messages.length;

    expect((await send({ ...REPORT, path: "/api/made-up" })).status).toBe(404);
    expect(sentry.messages.slice(before)).toEqual([]);
  });

  test("同じ IP からは 1 分に 10 回まで受け、次は 429 で、Sentry に残さない", async () => {
    const ip = uniqueIp();
    const before = sentry.messages.length;

    const statuses: number[] = [];
    for (let sent = 0; sent < 11; sent++) statuses.push((await send(REPORT, ip)).status);

    expect(statuses).toEqual([...Array<number>(10).fill(200), 429]);
    expect(sentry.messages.slice(before)).toHaveLength(10);
  });
});
