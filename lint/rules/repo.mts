import { dirname } from "node:path";
import { type AstNode, calleeNameOf, type Comment, stringOf } from "../engine/ast.mts";
import { importVisitors, namedImport } from "../engine/imports.mts";
import { dependenciesOf } from "../engine/manifests.mts";
import { configRootOf, packageNameOf, TSCONFIG_PATH_ALIASES } from "../engine/paths.mts";
import type { Rules } from "../engine/rule.mts";
import { REPO, SOURCE_ROOTS } from "./scopes.mts";

const SERVER_RUNTIME_DIRS = ["src", "db", "management", "testing"];

const SERVER_RUNTIME_ROOTS = SERVER_RUNTIME_DIRS.map((dir) => `${dir}/**`);

const CONTRACT_FILES = ["src/**/*-contract.ts", "src/spa-contract-table.ts"];

const isProvidedToServer = (specifier: string, root: string) =>
  /^(?:\.|node:|cloudflare:|bun$)/.test(specifier) ||
  TSCONFIG_PATH_ALIASES.some(({ prefix }) => specifier.startsWith(prefix)) ||
  dependenciesOf(root).includes(packageNameOf(specifier));

const DISABLE_NEXT_LINE = /^\s*oxlint-disable-next-line\s/;

export const parseDisableNextLine = (
  commentValue: string,
): { readonly ruleNames: readonly string[]; readonly reason: string | undefined } | undefined => {
  const directive = DISABLE_NEXT_LINE.exec(commentValue);
  if (directive === null) return undefined;
  const [rules = "", reason] = commentValue.slice(directive[0].length).split(/(?:^|\s)--\s+/);
  return {
    ruleNames: rules
      .split(/[\s,]+/)
      .filter((token) => token !== "")
      .map((token) => token.split("/").at(-1) ?? token),
    reason: reason?.trim(),
  };
};

export const isUnsafeRule = (name: string) => name.startsWith("no-unsafe-");

const LINE_DIRECTIVES = [/^\/\s*<reference/, /^\s*@ts-expect-error/, DISABLE_NEXT_LINE];

const BLOCK_DIRECTIVES = [DISABLE_NEXT_LINE, /^\s*@vite-ignore/];

const isDirective = (comment: Comment) =>
  comment.type === "Shebang" ||
  (comment.type === "Line" ? LINE_DIRECTIVES : BLOCK_DIRECTIVES).some((directive) =>
    directive.test(comment.value),
  );

const DESIGN_NUMBER =
  /\b(?:AC|QA-(?!MR-)[A-Z]{1,2})-\d+|(?<![A-Za-z0-9])[A-Z]-\d+\b|^[A-Z]{1,2}\d+[a-z]?:|^T\d |\bStage \d|(?<![\w&])#\d+\b/;

const isTestFunction = (callee: AstNode | undefined): boolean => {
  if (callee?.type === "Identifier") {
    return ["describe", "it", "test"].includes(callee.name ?? "");
  }
  if (callee?.type === "MemberExpression") {
    return isTestFunction(callee.object);
  }
  return callee?.type === "CallExpression" && isTestFunction(callee.callee);
};

export const UNSAFE_TYPE_EXCEPTIONS: Readonly<Record<string, readonly string[]>> = {
  "db/audited-user-agent.ts": ["印は、長さを切った値にだけここで付ける"],
  "db/client.ts": [
    "Pool.query の 7 つの overload は、最後の overload の引数を受ける関数 1 つでは型検査が満たされたと認めない",
    "Pool.connect の 2 つの overload は、最後の overload の引数を受ける関数 1 つでは型検査が満たされたと認めない",
  ],
  "db/repositories/company.ts": ["LockedCompany の印は、事業所の行の lock を取った後にだけ付ける"],
  "src/__tests__/live-runner.ts": [
    "試験の service の偽物は、渡していない method を呼ぶと die する Proxy で、method だけの型に限る",
  ],
  "src/auth-plugins/__tests__/primary-auth-hook.ts": [
    "better-auth の AuthContext は betterAuth の option ごとに型が変わり、auth.$context の型は hook が受ける既定の option の型に代入できない",
  ],
  "src/email/sanitize.ts": ["DisplayText の印は見えない文字を除く toDisplayText だけが付ける"],
  "src/errors.ts": [
    "key ごとの関数の型は Object.fromEntries を通ると型検査が追えない",
    "実行時に確かめられるのは関数かどうかだけで、Promise を返す関数の型は M の key ごとの型からしか決まらない",
  ],
  "src/feature-flag-contract.ts": [
    "gate が受ける endpoint は HttpApiEndpoint.make が作った値で、Constraint の型には annotations・middleware が無い",
  ],
  "src/handlers/__tests__/run-route.test.ts": [
    "catalog の外の failure が届いた時の守りを試すため、型の外の値を RouteError として渡す",
  ],
  "src/spa-contract-schemas.ts": ["欄ごとの wire の名前は、Record.map を通ると型検査が追えない"],
  "src/handlers/client-facing-error.ts": [
    "httpApiStatus の注釈を持つ failure の class は services を要らない schema で、Schema.isSchema は services の型まで絞れない",
  ],
  "src/membership/__tests__/guard.test.ts": [
    "DB に Role の外の文字列が入った時に fail-closed になることを試すため、型の外の値を Role として渡す",
  ],
  "src/membership/__tests__/role-label.test.ts": [
    "bundle が知らない role の文字列が届いた時の fallback を試すため、型の外の値を Role として渡す",
  ],
  "src/membership/guard.ts": ["Verified の印は guard の検査を通した値にだけ付ける"],
  "src/passkey/__tests__/helpers.ts": [
    "非 string の transports を載せた応答で verifyRegistration の絞り込みを試すため、string でない要素を含む配列を string[] として渡す",
  ],
  "src/transaction.ts": [
    "RollbackSignal を投げるのは inside だけで、運ぶのはこの program の E の失敗",
  ],
  "src/ttl-key.ts": [
    "自前の key の印は ownKey だけが付ける",
    "better-auth の key の印は形を確かめた betterAuthKey だけが付ける",
  ],
  "src/worker.ts": [
    "c.env は worker の fetch が app.fetch に渡した Env で、どの runtime でも同じ app を作る Hono の型は Bindings を持たない",
  ],
};

export const repoRules = {
  "no-code-comment": {
    in: [
      "src/**",
      "db/**",
      "web/**",
      "e2e/**",
      "management/**",
      "infra/**",
      "testing/**",
      "scripts/**",
      "lint/**",
      "packages/**",
      "*.config.ts",
      "*.config.mts",
    ],
    tests: true,
    check: (report, context) => ({
      Program: () => {
        context.sourceCode
          .getAllComments()
          .filter((comment) => !isDirective(comment))
          .forEach((comment) => report(comment));
      },
    }),
    message:
      "TS にコメントを書かない。理由は名前・型・test 名へ移す。書けるのは directive (@ts-expect-error・oxlint-disable-next-line・/// <reference・@vite-ignore) だけ。SDK の consumer への説明は README と型の名前に書く",
    at: ["src/probe.ts", "scripts/probe.ts", "packages/probe.ts"],
    bad: "export const x = 1; // note",
    ok: [
      '/// <reference types="vite/client" />\nexport const r = 1;',
      '// @ts-expect-error 型の検査\nexport const e: number = "x";',
      'export const v = import(/* @vite-ignore */ "x");',
      "#!/usr/bin/env bun\nexport const a = 1;",
    ],
  },
  "unsafe-type-exception-only-in-listed-places": {
    in: REPO,
    tests: true,
    allow: UNSAFE_TYPE_EXCEPTIONS,
    check: (report, context) => ({
      Program: () => {
        context.sourceCode.getAllComments().forEach((comment) => {
          const directive = parseDisableNextLine(comment.value);
          if (directive === undefined) return;
          if (directive.ruleNames.length === 0) report(comment);
          else if (directive.ruleNames.some(isUnsafeRule)) report(comment, directive.reason);
        });
      },
    }),
    message:
      "型検査を外す例外 (oxlint-disable-next-line typescript/no-unsafe-type-assertion -- 理由。no-unsafe- で始まる規則はどれも同じ) は、この行の allowedMatches に path と理由を並べた場所にだけ置く。規則の名前の無い directive は書かない。値は型どおりに作り、外から来た値は decode する",
    at: ["src/probe.ts", "src/__tests__/probe.ts"],
    bad: [
      {
        at: "src/ttl-key.ts",
        code: "// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- 別の理由\nexport const k = 1;",
      },
      {
        at: "src/ttl-key.ts",
        code: "// oxlint-disable-next-line -- 自前の key の印は ownKey だけが付ける\nexport const k = 1;",
      },
    ],
    ok: {
      at: "src/ttl-key.ts",
      code: "// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- 自前の key の印は ownKey だけが付ける\nexport const k = 1;",
    },
  },
  "no-design-number-in-test-name": {
    in: SOURCE_ROOTS.flatMap((root) =>
      ["*.test.ts", "*.test.tsx", "*.e2e.ts"].map((name) => `${root}/**/${name}`),
    ),
    tests: true,
    check: (report) => {
      const numberedRows: AstNode[] = [];
      let runsEach = false;
      return {
        CallExpression: (node) => {
          if (!isTestFunction(node.callee)) {
            return;
          }
          runsEach ||= calleeNameOf(node.callee) === "each";
          const name = stringOf(node.arguments?.[0]);
          if (name !== undefined && DESIGN_NUMBER.test(name)) {
            report(node);
          }
        },
        ArrayExpression: (node) => {
          const label = stringOf(node.elements?.[0]);
          if (node.parent?.type === "ArrayExpression" && DESIGN_NUMBER.test(label ?? "")) {
            numberedRows.push(node);
          }
        },
        "Program:exit": () => {
          if (runsEach) {
            numberedRows.forEach((node) => report(node));
          }
        },
      };
    },
    message:
      "test 名は振る舞いの文で書き、repo の外にしか定義の無い番号 (AC-001・#52 など) を書かない。番号から意味を引けないためである。書いてよいのは repo に定義のある QA-MR-* (docs/qa/manual-regression.md) と ADR-NNNN だけ",
    at: ["src/probe.test.ts", "src/__tests__/probe.test.ts", "db/probe.test.ts"],
    bad: [
      'test("AC-001: 失敗を返す", () => {});',
      'const rows = [["AC-001 x", 1]];\ntest.each(rows)("%s", () => {});',
      'test("F-1 失敗の宣言", () => {});',
      'test("G1: token が無い", () => {});',
      'test("T1 発行した cookie を読む", () => {});',
      'test("Stage 2 ゲート", () => {});',
      'describe.skip("Hono の route の登録 (#52)", () => {});',
    ],
    ok: [
      'test.each(["AC-001: x"])("振る舞いの文 %s", () => {});',
      'export const rows = [["AC-001 x", 1]];',
    ],
  },
  "scripts-import-only-node-builtins": {
    in: ["scripts/**"],
    anyTarget: /^(?!node:|scripts\/)/,
    anyImport: /^(?!node:|\.)/,
    names: ["createRequire"],
    reads: ["import.meta.require"],
    message:
      "scripts/ の検査は依存を install する前に走り、検査の対象の package に結果を書き換えさせないため、node: の組み込みの module と、同じ規則に従う scripts/ の中の file (./) だけを import する (ADR-0009 §H)",
    bad: [
      'import "effect";',
      'import "../src/boot";',
      'import "./../src/boot";',
      "export const load = createRequire(import.meta.url);",
      "export const load = import.meta.require;",
      'import type { X } from "effect";',
      'import "@/scripts/helper";',
    ],
    ok: 'import "node:fs";\nimport "./sibling";',
  },
  "only-listed-scripts-run-processes": {
    in: ["scripts/**"],
    by: ["scripts/check.ts", "scripts/check-lockfile-release-age.ts"],
    anyImport: /^node:(?:child_process|vm|worker_threads)$/,
    reads: ["Bun.$", "Bun.spawn", "Bun.spawnSync", "process.getBuiltinModule"],
    invokes: ["Worker"],
    message:
      "scripts/ で process を起こすのは、検査を流す check.ts と、git を読む check-lockfile-release-age.ts だけにする。Dependabot の PR の関門とその import 先が PR の code を checkout か実行すると、PR が判定を書き換えられる",
    bad: [
      'import { spawnSync } from "node:child_process";',
      'export const run = () => Bun.spawnSync(["git", "checkout"]);',
      "export const run = () => Bun.$`git checkout`;",
      'export const load = () => process.getBuiltinModule("node:child_process");',
      'export const run = () => new Worker("./head.ts");',
    ],
    ok: 'import { argv } from "node:process";',
  },
  "dependabot-scripts-receive-env-through-ci-step": {
    guards: { defect: 1083 },
    in: ["scripts/dependabot-*.ts"],
    reads: ["process.env", "Bun.env", "import.meta.env"],
    check: namedImport("node:process", ["env"]),
    message:
      "Dependabot の script は環境変数を直接読まない。scripts/ci-script.ts の ciStep の receives に名前を書き、run の body の引数で受ける。直接読むと、workflow が値を渡し忘れても試験が見つけず、空の値で判定が進む",
    bad: [
      'import { env } from "node:process";',
      'import * as runtime from "node:process";',
      "export const pull = process.env.PULL;",
      "export const pull = Bun.env.PULL;",
    ],
    ok: 'import { argv } from "node:process";',
  },
  "commit-signer-judged-only-in-dependabot-gate": {
    in: ["scripts/**"],
    by: ["scripts/dependabot-gate.ts"],
    text: /^web-flow$/,
    message:
      "Dependabot の PR の commit を誰が作ったかは、scripts/dependabot-gate.ts の isCommitBy だけで判定する。作者の名前だけを比べると、名前を書き換えた commit が、自動の merge と修復の境界を越える",
    bad: 'export const isSigned = (login: string) => login === "web-flow";',
    ok: 'export const label = "web";',
  },
  "listed-import-only-in-management": {
    in: ["management/**"],
    allow: {
      "management/disable-user-mfa.ts": ["src/boot", "src/mfa/totp/disable-mfa"],
      "management/sweep-abandoned-signups.ts": ["src/account/sweep-abandoned-signups", "src/boot"],
    },
    module: ["src/**", "db/**"],
    valueImport: /^(@\/|@core\/)/,
    message:
      "management/ が import してよい src と db の module は、決まった file の決まったものだけ",
    bad: ['import { client } from "../src/email/client";', 'import "@/testing/serve";'],
  },
  "no-services-or-utils-dir": {
    in: ["src/**/services/**", "src/**/utils/**"],
    tests: true,
    select: "Program",
    message:
      "services/ や utils/ のような、無関係な実装の寄せ集めの dir を作らない。変更理由を所有する domain の dir に置き、肥大化したら操作名で下位 dir を作る",
    bad: [
      { at: "src/company/services/probe.ts", code: "export const x = 1;" },
      { at: "src/utils/probe.ts", code: "export const x = 1;" },
    ],
  },
  "no-external-font-host": {
    in: ["web/**", "testing/**", "src/email/**"],
    text: /fonts\.(googleapis|gstatic)\.com/,
    message:
      "外部の font (Google Fonts) を読まない。書体は Tailwind の既定の system の font を使う。外部の stylesheet は描画を止め、画面とメールを開いた事実を第三者に送る",
    at: ["web/probe.ts", "testing/probe.ts", "src/email/probe.ts"],
    bad: "export const style = `@import url('https://fonts.googleapis.com/css2?family=Noto+Sans+JP');`;",
  },
  "stage-name-only-in-stages-table": {
    in: ["infra/**"],
    by: ["infra/stages.ts"],
    text: /^(staging|production)$/,
    message:
      "infra の定義は stage の名前で分岐しない。stage の差は infra/stages.ts の表の値で表し、定義は STAGES[stage] の値だけを読む (ADR-0022)",
    bad: 'export const isStaging = (stage: string) => stage === "staging";',
    ok: 'export const name = "non-production";',
  },
  "server-imports-only-dependencies": {
    in: SERVER_RUNTIME_ROOTS,
    check: (report, { filename }) =>
      importVisitors(
        (specifier) =>
          isProvidedToServer(specifier, configRootOf(dirname(filename))) ? undefined : specifier,
        false,
        report,
      ),
    message:
      "server の本番の code が値で import できる外部の package は、package.json の dependencies だけ。画面の部品と build の道具は devDependencies に置き、server からは読まない (docs/adr/0014-docker-runner-dev-stage-separation.md)",
    at: ["src/probe.ts", "db/probe.ts", "management/probe.ts", "testing/probe.ts"],
    bad: 'import "clsx";',
    ok: [
      'import "node:fs";',
      'import "@sentry/cloudflare/worker";',
      'import type { ClassValue } from "clsx";',
    ],
  },
  "no-zod-import": {
    in: ["src/**", "db/**", "e2e/**", "management/**", "testing/**", "web/**"],
    tests: true,
    packages: ["zod"],
    message:
      "zod はこの repo の直接の依存ではない (better-auth が持ち込む)。入力の検査は effect の Schema で書く (docs/adr/0017-effect-v4-full-adoption.md)",
    at: ["db/__tests__/probe.ts", "e2e/probe.ts", "web/probe.ts"],
    bad: 'import { z } from "zod";',
  },
  "effect-subpath-in-server-only-listed": {
    in: SERVER_RUNTIME_ROOTS,
    tests: true,
    allow: {
      ...Object.fromEntries(
        [...CONTRACT_FILES, "src/__tests__/consumer-contract-samples.ts"].map((path) => [
          path,
          ["effect/http-api"],
        ]),
      ),
      ...Object.fromEntries(
        [
          "src/handlers/*-http-api.ts",
          "testing/smoke/*.ts",
          "src/__tests__/feature-gate.test.ts",
          "src/__tests__/spa-contract-schemas.test.ts",
        ].map((path) => [path, ["effect/http-api", "effect/http"]]),
      ),
      "src/**/__tests__/**": ["effect/testing"],
    },
    anyImport: /^effect\//,
    message:
      "effect は root から import する。effect/http や effect/sql などの area module は @stability unstable で、minor で breaking し得る。使えるのは、契約 (*-contract.ts と spa-contract-table.ts) と契約の endpoint を試験に配る表の effect/http-api と、Hono に載せる実装 (handlers/*-http-api.ts) と image の smoke の effect/http-api・effect/http と、試験の時計の effect/testing (src の __tests__ の下) だけ (docs/adr/0017-effect-v4-full-adoption.md)",
    at: ["src/probe.ts", "src/__tests__/probe.ts", "testing/probe.ts", "src/probe-contract.ts"],
    bad: [
      'import "effect/http";',
      { at: "src/handlers/probe-http-api.ts", code: 'import "effect/sql";' },
    ],
    ok: [
      'import "x/effect/sql";',
      { at: "src/probe-contract.ts", code: 'import "effect/http-api";' },
    ],
  },
  "no-server-implementation-in-contract": {
    in: CONTRACT_FILES,
    check: namedImport("effect/http-api", ["HttpApiBuilder", "HttpApiTest"]),
    message:
      "契約の module は web と共有するため、server の実装 (HttpApiBuilder) を import しない。実装は src/handlers/*-http-api.ts に置く",
    bad: [
      'import { HttpApiBuilder } from "effect/http-api";',
      'import { HttpApiTest } from "effect/http-api";',
    ],
  },
} satisfies Rules;
