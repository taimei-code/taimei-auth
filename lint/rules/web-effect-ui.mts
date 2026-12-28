import { isMethodCall, nodeOrUndefined, propertyNamed, stringOf } from "../engine/ast.mts";
import { attributeWritten, onCall, currentDateCall } from "../engine/checks.mts";
import { importSourceCheck, inFilesImporting } from "../engine/imports.mts";
import { pathsOf } from "../engine/referent.mts";
import type { Rules } from "../engine/rule.mts";
import {
  APPLICATION_ENTRY_PATHS,
  SCREENS,
  WEB,
  EFFECT_UI_FILE,
  EFFECT_UI_SOURCE,
  EFFECT_UI_TEST_RUNNERS,
  WEB_EFFECT_SUBPATHS_FOR_TESTS,
} from "./scopes.mts";
import {
  aliasedEffectModulesOf,
  bypassesRunners,
  CLOCK_AND_RANDOM_CALLS,
  commandServiceOptionsOf,
  componentUpdateOf,
  constructorDefaultsInRouteSearch,
  eagerAcquireReleases,
  elementsDrawnBy,
  indexKeysOf,
  isDeferredByRuntime,
  isEffectRunPath,
  isFalse,
  isBrowserGlobal,
  isGlobalReference,
  isOwnerOfBrowserGlobal,
  isModelBuiltOutsideStep,
  isUnkeyedRowElement,
  listMapArgumentsOf,
  navigationsToWrittenRoute,
  noopMessagesDeclaredBy,
  preventDefaultInStreamOperator,
  returnedExpressionsOf,
  TIMER_GLOBALS,
  updateHandlersOf,
} from "./web-effect-ui-checks.mts";

const UI = 'import "effect/ui/html";\n';

const inView = (expression: string) =>
  `import { Command } from "effect/ui";\nimport { Effect } from "effect";\nexport const view = () => ${expression};`;

const component = (part: string) =>
  `export const Todo = Html.component("Todo").make({ init: () => ({ count: 0 }), ${part}, view: () => [] });`;

const handler = (entries: string) => component(`update: { ${entries} }`);

const rows = (expression: string, declarations = "") =>
  `${UI}${declarations}\nexport const rows = ${expression};`;

const acquire = (acquired: string) =>
  `import { Effect } from "effect";\nexport const held = Effect.acquireRelease(${acquired}, () => Effect.void);`;

export const webEffectUiRules = {
  "no-effect-run-in-web": {
    in: SCREENS,
    by: APPLICATION_ENTRY_PATHS,
    check: (report, context) => ({
      MemberExpression: (node) => {
        if (pathsOf(context, node).some(isEffectRunPath)) {
          report(node);
        }
      },
    }),
    message: `web の画面は Effect を自分で走らせない。update か init が Command を返し、runtime が走らせる。Effect.run* を書けるのは、BrowserHost.mount の Layer を launch する effect/ui の application の起動の file (${APPLICATION_ENTRY_PATHS.join("・")}) だけで、そこでも launch の 1 回にとどめる`,
    bad: 'import { Effect } from "effect"; export const run = () => Effect.runPromise(Effect.void);',
  },
  "no-browser-global-outside-command": {
    in: SCREENS,
    by: APPLICATION_ENTRY_PATHS,
    check: inFilesImporting(EFFECT_UI_SOURCE, (report, context) => ({
      Identifier: (node) => {
        if (
          isBrowserGlobal(context, node) &&
          !isOwnerOfBrowserGlobal(context, node) &&
          !context.sourceCode.getAncestors(node).some(isDeferredByRuntime)
        ) {
          report(node);
        }
      },
    })),
    message: `${EFFECT_UI_FILE} の update・view・init は window・document・navigator・location・history・localStorage・sessionStorage・fetch に触れない。Command の body (Command.make・toLayer)、Effect の関数 (Effect.sync・Effect.gen・Effect.map などに渡す関数) の中に置く`,
    bad: [
      inView("window.location.href"),
      inView("globalThis.location"),
      inView("Effect.succeed({ read: () => window.location.href })"),
      inView("Effect.void.pipe((self) => [window.location.href, self])"),
      inView(
        "Effect.fnUntracedEager(function* (read: () => unknown) { yield read(); })(() => window.location.href)",
      ),
      inView("window"),
    ],
    ok: [
      inView(`[
  Effect.gen(function* () { return window.location.href; }),
  Effect.fn("read")(function* () { return window.location.href; }),
  Effect.fnUntraced(function* () { return window.location.href; }),
  Effect.map(Effect.void, () => window.location.href),
  Effect.tryPromise({ try: () => Promise.resolve(localStorage.getItem("key")), catch: (c) => c }),
  Command.make("Read", {}, () => window.location.href),
  this.toLayer(() => window.location.href),
]`),
      inView(
        "(window: { setTimeout: unknown }, clock: { location: string }) => [window, clock.location]",
      ),
      inView("Effect.fnUntraced(function* () {})(() => window.location.href)"),
    ],
  },
  "effect-ui-static-import-only": {
    in: WEB,
    tests: true,
    check: (report) => ({
      ImportExpression: importSourceCheck(
        (source) => (EFFECT_UI_SOURCE.test(source) ? source : undefined),
        report,
      ),
    }),
    message: `web は effect/ui を import 文で読み、import() で読まない。${EFFECT_UI_FILE} に効く行と、effect/ui の試験を helper に通す行は、file の先頭の import 文で対象の file を見分けるので、import() で読む file には効かない`,
    at: ["web/probe.ts", "web/__tests__/probe.ts"],
    bad: 'export const load = () => import("effect/ui");',
    ok: 'export const load = () => import("x/effect/ui");',
  },
  "no-timer-clock-random-in-web": {
    in: SCREENS,
    reads: CLOCK_AND_RANDOM_CALLS,
    check: [
      inFilesImporting(EFFECT_UI_SOURCE, (report, context) => ({
        Identifier: (node) => {
          if (TIMER_GLOBALS.has(node.name ?? "") && isGlobalReference(context, node)) {
            report(node);
          }
        },
      })),
      currentDateCall,
    ],
    message: `web の画面は今の時刻と乱数を直に読まない (${CLOCK_AND_RANDOM_CALLS.join("・")}・引数の無い new Date・new の無い Date)。時刻は Clock、乱数と ID は Random か SecureRandom を Command の中で使う。${EFFECT_UI_FILE} は setTimeout・setInterval・requestAnimationFrame も使わない。待つのは Effect.sleep、次の描画は Subscription で書く`,
    bad: [
      inView("setTimeout(() => undefined, 1)"),
      "export const read = () => new window.Date();",
      "export const read = () => performance.now();",
      "export const read = () => Math.random();",
      "export const read = () => crypto.randomUUID();",
      "export const read = () => crypto.getRandomValues(new Uint8Array(1));",
      "export type Date = string;\nexport const read = () => new Date();",
    ],
  },
  "no-raw-form-element": {
    in: SCREENS,
    by: ["web/src/shared/ui/**", "web/src/app/toast-view.ts"],
    check: (report, context) => ({
      MemberExpression: (node) => {
        if (
          pathsOf(context, node).some((path) => /^h\.(button|input|textarea|select)$/.test(path))
        ) {
          report(node);
        }
      },
    }),
    message:
      "h.button・h.input・h.textarea・h.select は shared/ui/ の部品だけが書く。画面はその部品を使う",
    bad: "export const view = (h: any) => h.button([]);",
  },
  "effect-ui-update-is-handler-record": {
    in: WEB,
    tests: true,
    check: onCall((call) => {
      const update = componentUpdateOf(call);
      return update?.type === "ObjectExpression" ? [] : [update];
    }),
    message:
      "effect/ui の component の update は、message の tag ごとに handler を並べた object literal で書く (`update: { Tag: ($, message) => ... }`)。tag を足すと handler を書くまで型エラーになるので、1 つの関数・変数・Def.update(...) を渡さない",
    at: ["web/probe.ts", "web/__tests__/probe.ts"],
    bad: [
      component("update: ($) => $.model"),
      'export const Todo = Html.component("Todo").make({ "update": ($) => $.model, view: () => [] } as const);',
    ],
    ok: "export const issued = SaveTodo.make({ update });",
  },
  "no-error-in-effect-ui-command-service": {
    in: WEB,
    tests: true,
    check: onCall((call, context) => {
      const options = commandServiceOptionsOf(context, call);
      return [propertyNamed(options, "error")];
    }),
    message:
      "web の Command.Service は error を書かず、body の中で失敗を message に変えて success の message で返す。失敗の変え忘れは toLayer の型エラーになるので、options に error を書かない",
    at: ["web/probe.ts", "web/__tests__/probe.ts"],
    bad: 'export class Save extends Command.Service<Save>()("Save", { args: {}, success: {}, error: SaveFailed }) {}',
  },
  "effect-ui-handler-returns-step": {
    in: WEB,
    tests: true,
    check: onCall((call, context) =>
      updateHandlersOf(componentUpdateOf(call))
        .flatMap(returnedExpressionsOf)
        .filter((expression) => isModelBuiltOutsideStep(context, expression)),
    ),
    message:
      "effect/ui の update の handler は $.evolve(...)・$.set(...) などの $ の step を返し、何も変えない時は $.model を返す。object literal や UiStruct.evolve(...) で作った Model を返さない",
    at: ["web/probe.ts", "web/__tests__/probe.ts"],
    bad: [
      handler("Reset: () => ({ count: 0 })"),
      handler("Reset: ($) => ($.model.count === 0 ? $.model : { count: 0 })"),
      handler("Restore: () => (ready, cached ?? (ready && ({ count: 1 } as Model)!))"),
      handler("Reset() { return { count: 0 }; }"),
      handler("Reset: (() => ({ count: 0 })) satisfies Handler"),
      handler("Keep: ($) => $.model, Reset: () => <Model>{ count: 0 }"),
      handler("Increment: ($) => UiStruct.evolve($.model, { count: (n: number) => n + 1 })"),
      "export const Shared = Def.logic({ init: () => ({}), update: { Reset: () => ({ count: 0 }) } });",
    ],
    ok: [
      handler("Reset: ($) => $.evolve({ count: () => 0 }), Keep: ($) => $.model"),
      handler("Reset: ($) => { function read() { return { count: 0 }; } return read; }"),
    ],
  },
  "effect-ui-testing-only-in-web-tests": {
    in: WEB,
    anyImport: /^effect\/ui(\/html)?\/testing$/,
    message: `${WEB_EFFECT_SUBPATHS_FOR_TESTS.join("・")} を import するのは web の試験 (__tests__ の下) だけ。本番の file は import しない`,
    bad: 'import { Story } from "effect/ui/testing";',
    ok: 'import { Story } from "x/effect/ui/testing";',
  },
  "enabled-check-sees-every-way-to-disable": {
    in: ["web/**/__tests__/**"],
    tests: true,
    check: onCall((call) => {
      const [first, second] = call.arguments ?? [];
      const seesOnlyNative = isMethodCall(call, "toBeDisabled") && isFalse(first);
      const seesOnlyAria =
        isMethodCall(call, "toHaveAttribute") &&
        stringOf(first) === "aria-disabled" &&
        isFalse(second);
      return seesOnlyNative || seesOnlyAria ? [call] : [];
    }),
    message:
      "押せることは .toHaveAttributes(ENABLED) (web/src/shared/__tests__/enabled.ts) で確かめる。toBeDisabled(false) は native の disabled だけを見るので、aria-disabled で止める shared/ui の buttonView の button には、止まっていても通る。aria-disabled だけを見る書き方は、native の disabled で止まる入力欄を見逃す",
    bad: [
      "export const checked = (found: any) => found.toBeDisabled(false);",
      'export const checked = (found: any) => found.toHaveAttribute("aria-disabled", false);',
    ],
    ok: [
      "export const checked = (found: any) => found.toBeDisabled();",
      'export const checked = (found: any) => found.toHaveAttribute("aria-disabled", "true");',
    ],
  },
  "effect-ui-test-runs-through-runners": {
    in: ["web/**/__tests__/**"],
    by: [EFFECT_UI_TEST_RUNNERS],
    tests: true,
    check: inFilesImporting(/^effect\/ui(\/html)?\/testing$/, (report, context) => ({
      MemberExpression: (node) => {
        if (pathsOf(context, node).some(bypassesRunners)) {
          report(node);
        }
      },
    })),
    message: `${WEB_EFFECT_SUBPATHS_FOR_TESTS.join("・")} を import する試験は、${EFFECT_UI_TEST_RUNNERS} の runScoped (HtmlScene) か runOnTestHost (Play) で走らせ、HtmlScene.start・Effect.run* を直接書かない。Scope を閉じる時の検査 (解決していない Command と、受け取っていない event や send で落とす) は、HtmlScene.make を helper の Scope で走らせた時だけ効く`,
    bad: [
      'import { HtmlPlay } from "effect/ui/html/testing"; export const run = () => Effect.runPromise(HtmlPlay.make(Todo, {}));',
      {
        at: "web/src/shared/__tests__/shared-views.test.ts",
        code: 'import { HtmlScene } from "effect/ui/html/testing"; export const s = HtmlScene.start(Todo, {});',
      },
    ],
    ok: 'import { Effect } from "effect"; export const run = () => Effect.runPromise(Effect.void);',
  },
  "effect-ui-mapped-row-keyed": {
    in: SCREENS,
    check: inFilesImporting(EFFECT_UI_SOURCE, (report, context) =>
      onCall((call) =>
        listMapArgumentsOf(call)
          .slice(0, 1)
          .flatMap((callback) => elementsDrawnBy(context, callback))
          .filter((expression) => isUnkeyedRowElement(context, expression)),
      )(report, context),
    ),
    message:
      "effect/ui の view で、並べる row (li・div・tr・article・section) を map で作る時は、row に h.li.key(item.id) のように key を付ける。row を同じ file の関数や変数に任せる時は、その要素に付ける。key が無いと、並びが変わった時や row が減った時に、残る row を同じ位置で更新して、event の handler が別の row に付く",
    bad: [
      rows("items.map((item) => h.li.children(item.id))"),
      rows("h.div.children(items.map((item) => h.div.children(item.name)))"),
      rows(
        "items.map((item) => rowView(item.name))",
        'const rowView = (name: string) => h.li.class("flex").children(name);',
      ),
    ],
    ok: rows(
      "items.map((item) => first(item))",
      "const first = (item: Item) => second(item);\nconst second = (item: Item): unknown => (item.name ? first(item) : h.li.key(item.id));",
    ),
  },
  "no-array-index-key-in-effect-ui": {
    in: SCREENS,
    check: inFilesImporting(EFFECT_UI_SOURCE, onCall(indexKeysOf)),
    message:
      "effect/ui の view の key (.key(...)) に、map の callback の index を使わない (String(index)・テンプレート文字列でも同じ)。並びが変わると index が指す row が変わり、状態と event の handler が別の row に付く。Model の安定した id を使う",
    bad: rows("items.map((item, index) => h.li.key(String(index)).children(item.id))"),
    ok: rows("items.map((item, index) => h.li.key(item.id).children(String(index)))"),
  },
  "no-module-level-mutable-state-in-web": {
    in: SCREENS,
    select:
      ":matches(Program, Program > ExportNamedDeclaration) > VariableDeclaration[kind=/^(let|var)$/][declare!=true]",
    message:
      "web の画面の file の最上位に let・var を置かない。変わる値は component の Model に置く。runtime が持つ handle は Mount・Subscription・Command の中で作って閉じる",
    bad: ["export let attempts = 0;", "var attempts = 0;\nexport const read = () => attempts;"],
  },
  "no-noop-message-in-effect-ui": {
    in: SCREENS,
    check: inFilesImporting(EFFECT_UI_SOURCE, onCall(noopMessagesDeclaredBy)),
    message:
      "UiSchema.TaggedEnum に NoOp・Noop・NoOperation の message を宣言しない。message は起きた事実を過去形で書く (UpdatedQuery・SubmittedForm など)。何もしない結果は Command.asNoop か、結果を返さない Command で表す",
    bad: `${UI}const TodoMessage = UiSchema.TaggedEnum({ NoOp: {}, UpdatedQuery: {} });`,
  },
  "effect-ui-message-built-by-constructor": {
    in: SCREENS,
    check: (report) => ({
      ObjectExpression: (node) => {
        const tag = propertyNamed(node, "_tag")?.value;
        if (
          stringOf(nodeOrUndefined(tag)) !== undefined &&
          nodeOrUndefined(tag)?.type === "Literal"
        ) {
          report(node);
        }
      },
    }),
    message:
      "web の画面で、_tag を文字列で書いた object literal を作らない。message・event・Phase は UiSchema.TaggedEnum が返す constructor で作る (Message.Foo({ ... }))。object literal は constructor の検査を通らず、型を付けても cast しても tag の綴りを写すことになる",
    bad: 'export const clicked: Message = { _tag: "Clicked" };',
  },
  "no-hardcoded-route-in-router-navigate": {
    in: SCREENS,
    check: inFilesImporting(EFFECT_UI_SOURCE, onCall(navigationsToWrittenRoute)),
    message:
      "Router の navigate に、/ や http(s):// で始まる文字列を直に渡さない。application の route を作る時は route の値を push・replace に渡し (AuthNavigation.Error.push())、別の document へ移る時は、page は event で知らせ、application が ReplaceDocument を run する",
    bad: `${UI}export const go = () => router.navigate("/auth/" + id);`,
  },
  "no-constructor-default-in-route-search": {
    in: SCREENS,
    check: inFilesImporting(EFFECT_UI_SOURCE, onCall(constructorDefaultsInRouteSearch)),
    message:
      "Route.make の search に Schema.withConstructorDefault を書かない。constructor の既定値は Schema を組み立てる時にだけ働き、search を decode する時は働かないので、URL に無い値の既定にならない。URL の既定は Schema.withDecodingDefaultKey か Schema.OptionFromOptional で書く",
    bad: `${UI}export const List = Route.make("/list", { search: { page: Schema.String.pipe(Schema.withConstructorDefault(one)) } });`,
    ok: `${UI}export const List = Route.make("/list", { params: { by: Schema.String.pipe(Schema.withConstructorDefault(one)) }, search: { page: Schema.String.pipe(Schema.withDecodingDefaultKey(one)) } });`,
  },
  "no-raw-dom-event-attribute-in-effect-ui": {
    in: SCREENS,
    check: inFilesImporting(
      EFFECT_UI_SOURCE,
      attributeWritten(({ name }) => /^on[a-z]+$/.test(name)),
    ),
    message:
      'effect/ui の view で、onclick・oninput などの DOM の event の属性を .attr・.attrs で書かない。event は h.button.on("click", message) のように .on で message に変える。属性の文字列は update を通らず、型の検査も受けない',
    bad: `${UI}export const label = h.span.attr("onclick", "go()");`,
  },
  "no-prevent-default-in-stream-operator-in-web": {
    in: SCREENS,
    check: onCall((call, context) => preventDefaultInStreamOperator(context, call)),
    message:
      "Stream.map・mapEffect・filter・filterMap・tap などの callback の中で preventDefault() を呼ばない。callback はブラウザの event の dispatch の中では走らないので、既定の動作が先に起きていることがある。要素の event は .on(..., { preventDefault: true })、document と window の event は HtmlSubscription の onDocument・onWindow の preventDefault の option で止める",
    bad: 'import { Stream } from "effect";\nconst stop = (event: Event) => { event.preventDefault(); };\nexport const keys = (source: any) => source.pipe(Stream.map(stop));',
  },
  "acquire-release-constructs-in-acquire-body-in-web": {
    in: SCREENS,
    tests: true,
    check: onCall(eagerAcquireReleases),
    message:
      "Effect.acquireRelease の acquire に、先に作った handle を返す Effect (Effect.succeed(handle)・Effect.sync(() => handle)) を渡さない。作ってから acquire するまでの間に interrupt されると handle が漏れる。Effect.sync(() => new Handle()) のように、acquire の中で作る",
    at: ["web/src/probe.ts", "web/src/__tests__/probe.ts", "web/non-production/probe.ts"],
    bad: [acquire("Effect.succeed(handle)"), acquire("Effect.sync(() => { return handle; })")],
    ok: acquire("Effect.sync(() => new Handle())"),
  },
  "effect-module-names-without-alias-in-web": {
    in: SCREENS,
    tests: true,
    check: (report) => ({
      ImportDeclaration: (node) => {
        aliasedEffectModulesOf(node).forEach((specifier) => report(specifier));
      },
    }),
    message:
      "effect の module (Array・Option・Schema など) は、別名を付けずに import する (import { Array as Arr } としない)。別名は file ごとに綴りが変わり、読む人と agent が同じ module を別物と見る。同じ名前の global と重なる時は globalThis.Array のように global の方を書く",
    at: ["web/src/probe.ts", "web/src/__tests__/probe.ts"],
    bad: 'import { Array as Arr } from "effect";\nexport const first = Arr.head;',
  },
} satisfies Rules;
