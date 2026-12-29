import { describe, expect, test } from "bun:test";
import {
  addedComment,
  candidateFindings,
  parseCommunityList,
  parseTable,
  renderBody,
  sourceFindings,
} from "../../scripts/report-passkey-providers";
import { PASSKEY_PROVIDERS } from "../passkey/passkey-providers";
import { REPO_ROOT } from "./config-invariant-helpers";
import { stepsOf, workflowFile } from "./workflow-file";

const GPM = "ea9b8d66-4d01-1d21-3ce4-b6b48cb575d4";
const UNLISTED = "6f0c3e2a-1b4d-4c8e-9a7f-2d5b8e1c4a90";
const SOURCE = "https://example.com/aaguids";
const provider = { aaguid: GPM, name: "Google パスワードマネージャー", source: SOURCE } as const;

const sourceKeys = (status: number, text = "") =>
  sourceFindings([provider], new Map([[SOURCE, { status, text }]])).map(({ key }) => key);

describe("出どころの確認 (scripts/report-passkey-providers.ts)", () => {
  test.each([
    ["大文字で aaguid を載せていると、載っているとみなす", 200, `AAGUID ${GPM.toUpperCase()}`, []],
    ["aaguid が消えたら、その行を知らせる", 200, "no ids", [`source:${GPM}`]],
    ["404 なら、その行を知らせる", 404, "", [`source:${GPM}`]],
  ])("出どころのページが%s", (_, status, text, keys) => {
    expect(sourceKeys(status, text)).toEqual(keys);
  });

  test("出どころが 503 なら知らせずに落ちる。一時の障害で鍵が消えると、戻った時に同じ知らせが出直す", () => {
    expect(() => sourceKeys(503)).toThrow("503");
  });
});

describe("community の一覧との差 (scripts/report-passkey-providers.ts)", () => {
  test("表に無い aaguid だけを候補にし、表の行と全 0 の aaguid は候補にしない", () => {
    const community = parseCommunityList({
      [GPM.toUpperCase()]: { name: "Google Password Manager" },
      [UNLISTED]: { name: "Unlisted" },
      "00000000-0000-0000-0000-000000000000": { name: "Zero" },
    });

    expect(candidateFindings([provider], community).map(({ key }) => key)).toEqual([
      `candidate:${UNLISTED}`,
    ]);
  });

  test.each([
    ["一覧の鍵が UUID でない", () => parseCommunityList({ "x -->": { name: "n" } }), "UUID でない"],
    ["一覧が object でない", () => parseCommunityList([]), "object でない"],
    [
      "表の JSON の aaguid が UUID でない",
      () => parseTable(JSON.stringify([{ ...provider, aaguid: "x" }])),
      "UUID でない",
    ],
  ])(
    "%s と落ちる (issue の本文の印に鍵を入れるので、形を崩す値を通さない)",
    (_, parse, message) => {
      expect(parse).toThrow(message);
    },
  );

  test("一覧の名前は inline code に入れ、@ を mention にせず、改行と backtick で本文の形を崩さない", () => {
    const [finding] = candidateFindings(
      [],
      parseCommunityList({ [UNLISTED]: { name: "@team `x`\n# heading" } }),
    );

    expect(finding?.line).toBe(`- \`${UNLISTED}\` \`@team 'x' # heading\``);
  });
});

describe("issue の本文 (scripts/report-passkey-providers.ts)", () => {
  test("知らせる項目が無い時も、2 つの確認の結果を書く", () => {
    const body = renderBody([]);

    expect(body).toContain("すべての行の出どころに aaguid が載っている。");
    expect(body).toContain("community の一覧の aaguid はすべて表にある。");
  });

  test("前回に無かった項目の comment は、増えた項目の行を含む", () => {
    const added = candidateFindings([], parseCommunityList({ [UNLISTED]: { name: "U" } }));

    expect(addedComment(added)).toContain(UNLISTED);
  });
});

describe("提供元の表を点検する workflow", () => {
  const workflow = workflowFile("passkey-providers.yml");
  const runs = stepsOf(workflow).flatMap(({ run }) => run ?? []);
  const [producer = "", consumer] = runs.join().split("|");

  test("schedule で起動し、main でだけ、表の JSON を script に渡す 1 つの step を走らせ、書ける権限は issues だけ (表に足すのは人の PR に任せる)", () => {
    const jobs = Object.values(workflow.jobs);

    expect(workflow.on?.schedule).toBeDefined();
    expect(jobs.map((job) => [job.if, job.permissions])).toEqual([
      ["github.ref == 'refs/heads/main'", { contents: "read", issues: "write" }],
    ]);
    expect(runs).toHaveLength(1);
    expect(consumer?.trim()).toBe("bun scripts/report-passkey-providers.ts");
  });

  test("step が script に渡す JSON は、今の表の全行と同じ値になる。scripts/ は表を import できない (ADR-0009 §H)", async () => {
    const child = Bun.spawn(["bash", "-c", producer], { cwd: REPO_ROOT, stdout: "pipe" });
    const output = await new Response(child.stdout).text();

    expect(await child.exited).toBe(0);
    expect(parseTable(output)).toEqual(PASSKEY_PROVIDERS);
  });
});
