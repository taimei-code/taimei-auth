import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import taimeiPlugin, {
  allowedGlobsMatchingNoFile,
  messagePathsMatchingNoFile,
  packagesBannedOnEvery,
  isUnsafeRule,
  parseDisableNextLine,
  SHARED_BUTTON_VIEW_MODULE,
  UNSAFE_TYPE_EXCEPTIONS,
} from "../../lint/oxlint-plugin.mjs";
import { Schema } from "effect";
import {
  decodeJson,
  readOxlintConfig,
  readPackageJson,
  type RuleSetting,
  UnknownRecord,
} from "./config-invariant-helpers";
import { repoFiles } from "./source-scan";

const REPO_ROOT = join(import.meta.dir, "../..");
const OXLINT = join(REPO_ROOT, "node_modules/.bin/oxlint");

type Case = {
  readonly name: string;
  readonly path: string;
  readonly source: string;
  readonly expectedRules: readonly string[];
};

const DB_IMPORT = "taimei(db-import-only-in-db)";
const SCRIPTS_IMPORT = "taimei(scripts-import-only-node-builtins)";
const DB_VALUE_IMPORT_IN_TEST = "taimei(db-value-import-only-in-db-in-tests)";
const SDK_IMPORT = "taimei(sdk-import-only-peer-dependencies)";
const NON_PRODUCTION_PACKAGE_IMPORT = "taimei(non-production-package-imports-sdk-only-as-types)";
const RESTRICTED_GLOBAL = "eslint(no-restricted-globals)";
const TEMPLATE_PLACEHOLDER_IN_STRING = "eslint(no-template-curly-in-string)";
const EVAL = "eslint(no-eval)";
const LOOSE_EQUALITY = "eslint(eqeqeq)";
const SWITCH_FALLTHROUGH = "eslint(no-fallthrough)";
const PARSE_INT_WITHOUT_RADIX = "eslint(radix)";
const COMMONJS = "import(no-commonjs)";
const EFFECT_RUN_IN_WEB = "taimei(no-effect-run-in-web)";
const BROWSER_GLOBAL_OUTSIDE_COMMAND = "taimei(no-browser-global-outside-command)";
const TIMER_CLOCK_RANDOM_IN_FOLDKIT = "taimei(no-timer-clock-random-in-foldkit)";
const ATOM_IMPORT_IN_FOLDKIT = "taimei(no-atom-import-in-foldkit)";
const RAW_FORM_ELEMENT = "taimei(no-raw-form-element)";
const DIALOG_VISIBLE = "taimei(dialog-visible-only-by-is-dialog-visible)";
const DIALOG_TRANSITION_STATE = "taimei(dialog-transition-state-only-in-dialog-view)";
const DIALOG_HELD_REPORT = "taimei(dialog-held-report-only-in-dialog-view)";
const CONFIRMATION_PHASE = "taimei(confirmation-phase-only-in-confirmation-dialog)";
const FOLDKIT_DIALOG = "taimei(foldkit-dialog-only-in-dialog-view)";
const KIT_DIALOG = "taimei(kit-dialog-only-in-dialog-view)";
const CONFIRMATION_TRANSITION = "taimei(confirmation-transition-only-through-stepped)";
const CURRENT_COMPANY_TRANSITION = "taimei(current-company-transition-only-through-stepped)";
const KIT_FORM_PARTS = "taimei(kit-form-parts-only-in-shared-ui)";
const LOW_LEVEL_DIALOG_FOLDS = "taimei(low-level-dialog-folds-only-in-enrollment)";
const LOW_LEVEL_DIALOG_VIEW = "taimei(low-level-dialog-view-only-in-enrollment)";
const CHANGE_REQUEST_INTERRUPTIBLE = "taimei(change-request-uninterruptible)";
const ENABLED_CHECK_INCOMPLETE = "taimei(enabled-check-sees-every-way-to-disable)";
const COMPANY_CHANGED_SILENTLY = "taimei(company-change-raises-signal)";
const COMPANY_OPERATION_OUTSIDE_EXCLUSION = "taimei(company-operation-reads-page-operations)";
const PAGE_REQUEST = "taimei(page-request-only-in-page-request)";
const REFRESH_PENDING_COUNT = "taimei(refresh-pending-count-only-in-current-company)";
const EXTERNAL_FONT = "taimei(no-external-font-host)";
const STAGE_NAME_BRANCH = "taimei(stage-name-only-in-stages-table)";
const WEB_BUILD_CONFIG_PATH = "taimei(web-build-config-path-from-own-dir)";
const FORM_VIEW = "taimei(form-only-in-form-view)";
const NO_FOLDKIT_OUTSIDE_FOLDKIT_DIRS = "taimei(no-foldkit-outside-foldkit-dirs)";
const NO_FOLDKIT_IN_AUTH_SCREENS = "taimei(no-foldkit-in-auth-screens)";
const SUBMISSION_PREDICATES = "taimei(submission-predicates-only-in-submission)";
const ACCEPT_INVITATION_URL = "taimei(accept-invitation-url-only-in-accept-path)";
const CHILD_MESSAGE_IN_ROOT = "foldkit(no-child-message-construction-in-root)";
const DIRECT_APPLICATION_START = "taimei(no-direct-application-start)";
const MODULE_LEVEL_MUTABLE_STATE = "foldkit(no-module-level-mutable-state)";
const BRACES_REQUIRED = "eslint(curly)";
const TYPE_ASSERTION = "typescript(consistent-type-assertions)";
const FOLDKIT_IMPURE_CALL = "foldkit(no-impure-call-at-decision-time)";
const BROWSER_MOUNT_OUTSIDE_ENTRY = "taimei(browser-mount-only-in-entries)";
const QUERY_OR_ATOM_IN_WEB = "taimei(no-query-or-atom-in-web)";
const EFFECT_UI_UPDATE_NOT_RECORD = "taimei(effect-ui-update-is-handler-record)";
const ERROR_IN_COMMAND_SERVICE = "taimei(no-error-in-effect-ui-command-service)";
const EFFECT_UI_HANDLER_RETURNS_NON_STEP = "taimei(effect-ui-handler-returns-step)";
const EFFECT_UI_TESTING_OUTSIDE_WEB_TESTS = "taimei(effect-ui-testing-only-in-web-tests)";
const EFFECT_UI_TEST_BYPASSES_RUNNERS = "taimei(effect-ui-test-runs-through-runners)";
const SCREEN_FRAMEWORK_DYNAMIC_IMPORT = "taimei(screen-framework-static-import-only)";
const WEB_EFFECT_SUBPATH_UNLISTED = "taimei(effect-subpath-in-web-only-listed)";
const REL_OUTSIDE_EXTERNAL_LINK_VIEW = "taimei(rel-only-in-external-link-view)";
const HREF_NOT_FROM_ROUTE = "taimei(href-only-from-route)";
const PAGE_CHILD_NOT_KEYED_BY_PROPS = "taimei(page-child-keyed-by-props)";
const PAGE_CONTRACT_FILLED_BY_OTHER_NAME = "taimei(page-contract-filled-by-same-named-page)";
const FOCUS_OUTSIDE_FOCUS_FIELD = "taimei(focus-only-through-focus-field)";
const PAGE_RENDERED_WITHOUT_ON_EMIT = "taimei(page-render-handles-events)";
const CHILD_PLACED_WITHOUT_ON_EMIT = "taimei(child-component-handles-events)";
const OWN_ACCOUNT_DELETED_SILENTLY = "taimei(own-account-deletion-raises-signal)";
const NOTICE_OUTSIDE_APP = "taimei(notice-only-in-app)";
const HIDDEN_TRAP_LINK_OUTSIDE_CANARY = "taimei(hidden-trap-link-only-in-canary-tokens)";
const ROUTE_HREF_BRAND = "taimei(route-href-brand-only-in-route-href)";
const ROUTE_HREF_OUTSIDE_APP_MAIN = "taimei(route-href-only-in-app-main)";
const LEAVE_SPA_OUTSIDE_LEAVE_SPA = "taimei(leave-spa-only-in-leave-spa)";
const BROWSER_ROUTER_ANNOUNCING = "taimei(browser-router-without-announcement)";
const ROUTER_OWN_ROUTES = "taimei(router-routes-only-keeping-typed-url)";
const RELEASED_FEATURES_LOADED_OUTSIDE_ROOT = "taimei(load-released-features-only-in-app-root)";

const RAW_BUTTON_SOURCE =
  "type Builder = { readonly button: (attributes: unknown[]) => unknown };\nexport const view = (h: Builder) => h.button([]);";
const MAKE_APPLICATION_IMPORT_SOURCE =
  'import { makeApplication } from "foldkit/runtime";\nexport { makeApplication };';
const WINDOW_IN_VIEW_SOURCE =
  'import { Command } from "foldkit";\nexport const view = () => [window.location.href, Command];';
const DATE_NOW_SOURCE =
  'import { Command } from "foldkit";\nexport const read = () => [Date.now(), Command];';
const securityChangeSource = (expression: string) =>
  [
    'import { Effect } from "effect";',
    "type Request = (options?: object) => Effect.Effect<string>;",
    "type Mfa = { status: Request; enroll: Request; activate: Request; disable: Request };",
    "type PasskeyApi = { delete: Request; register: Request };",
    "declare const mfa: Mfa;",
    "declare const passkeyApi: PasskeyApi;",
    "declare const client: { mfa: Mfa; passkey: PasskeyApi };",
    `export const changed = [client, mfa, passkeyApi, Effect.as(${expression}, 1)];`,
  ].join("\n");
const PAGE_OPERATIONS_READ =
  "export const reads = { operations: { provider: PageOperations, report: () => false } };";
const guardedHandlerOf = (command: string) =>
  `($: Step) => ($.reads.operations.isCompanyChanging ? null : ${command}.make())`;
const companyOperationCommand = (command: string, expression: string) =>
  `class ${command} { static make = (): unknown => ${expression}; }`;
const companyOperationSource = (...lines: readonly string[]) =>
  [
    'import { Effect } from "effect";',
    'import { PageOperations } from "../account/page-operations";',
    "type Request = (options: object) => Effect.Effect<string>;",
    "export type Step = { reads: { operations: { isCompanyChanging: boolean } } };",
    "declare const client: Record<string, Record<string, Request>>;",
    "declare const signal: { raisedAfter(request: object, isOwnAccountDeleted: () => boolean): object; raisedIfPageLeft(request: object, isCompanyChanged: () => boolean): object };",
    ...lines,
    "export const used = [Effect, PageOperations, signal, client];",
  ].join("\n");
const EVERY_SCREEN_FORM_SOURCE =
  'import { Effect } from "effect";\nimport { Command, Runtime } from "foldkit";\nimport { mfaStatusAtom } from "./mfa-atom";\ntype Builder = { readonly button: (attributes: unknown[]) => unknown };\nexport const all = (h: Builder) => [Effect.runPromise(Effect.void), window.location.href, setTimeout(() => undefined, 1), mfaStatusAtom, h.button([]), Runtime.run, Command];';
const EVERY_SCREEN_FORM_RULES = [
  ATOM_IMPORT_IN_FOLDKIT,
  BROWSER_GLOBAL_OUTSIDE_COMMAND,
  DIRECT_APPLICATION_START,
  EFFECT_RUN_IN_WEB,
  RAW_FORM_ELEMENT,
  TIMER_CLOCK_RANDOM_IN_FOLDKIT,
];

const EFFECT_UI_MAPPED_ROW_KEYED = "taimei(effect-ui-mapped-row-keyed)";
const ARRAY_INDEX_KEY_IN_EFFECT_UI = "taimei(no-array-index-key-in-effect-ui)";
const MODULE_LEVEL_MUTABLE_STATE_IN_EFFECT_UI =
  "taimei(no-module-level-mutable-state-in-effect-ui)";
const NOOP_MESSAGE_IN_EFFECT_UI = "taimei(no-noop-message-in-effect-ui)";
const EFFECT_UI_MESSAGE_FROM_LITERAL = "taimei(effect-ui-message-built-by-constructor)";
const HARDCODED_ROUTE_IN_NAVIGATE = "taimei(no-hardcoded-route-in-router-navigate)";
const CONSTRUCTOR_DEFAULT_IN_ROUTE_SEARCH = "taimei(no-constructor-default-in-route-search)";
const TARGET_BLANK_WITHOUT_REL = "taimei(effect-ui-target-blank-with-protective-rel)";
const RAW_DOM_EVENT_ATTRIBUTE = "taimei(no-raw-dom-event-attribute-in-effect-ui)";
const PREVENT_DEFAULT_IN_STREAM_OPERATOR =
  "taimei(no-prevent-default-in-stream-operator-in-effect-ui)";
const EAGER_ACQUIRE_RELEASE = "taimei(acquire-release-constructs-in-acquire-body-in-effect-ui)";
const ALIASED_EFFECT_MODULE = "taimei(effect-module-names-without-alias-in-effect-ui)";
const TAG_COMPARISON_IN_WEB = "taimei(no-tag-comparison-in-web)";
const FOLDKIT_SWITCH_ON_MESSAGE_TAG = "foldkit(no-switch-on-message-tag)";
const FOLDKIT_PREVENT_DEFAULT_IN_STREAM_OPERATOR = "foldkit(no-prevent-default-in-stream-operator)";
const FOLDKIT_ACQUIRE_RELEASE = "foldkit(acquire-release-constructs-in-acquire-body)";
const FOLDKIT_MODULE_NAMES = "foldkit(prefer-effect-module-names)";

const EFFECT_UI_IMPORT = 'import "effect/ui/html";';
const FOLDKIT_IMPORT = 'import "foldkit/html";';

type EffectUiRowSpec = {
  readonly row: string;
  readonly subject: string;
  readonly file: string;
  readonly violating: string;
  readonly passing: string;
  readonly passingPath?: string;
  readonly alsoStoppedByFoldkit?: readonly string[];
};

const effectUiRowCases = ({
  row,
  subject,
  file,
  violating,
  passing,
  passingPath,
  alsoStoppedByFoldkit = [],
}: EffectUiRowSpec): readonly Case[] => [
  {
    name: `${subject}: effect/ui を import する file に書くと lint が止める`,
    path: `web/src/mfa/${file}Violating.ts`,
    source: [EFFECT_UI_IMPORT, violating].join("\n"),
    expectedRules: [row, ...alsoStoppedByFoldkit],
  },
  {
    name: `${subject}: 止める形でない書き方は effect/ui を import する file でも通る`,
    path: passingPath ?? `web/src/mfa/${file}Passing.ts`,
    source: [EFFECT_UI_IMPORT, passing].join("\n"),
    expectedRules: [],
  },
  {
    name: `${subject}: Foldkit を import する file には効かない (foldkit/* の rule が守る)`,
    path: `web/src/mfa/foldkit/${file}Foldkit.ts`,
    source: [FOLDKIT_IMPORT, violating].join("\n"),
    expectedRules: alsoStoppedByFoldkit,
  },
];

const EFFECT_UI_ROW_SPECS: readonly EffectUiRowSpec[] = [
  {
    row: HARDCODED_ROUTE_IN_NAVIGATE,
    subject: "Router の navigate に path の文字列を + でつないで渡す",
    file: "NavigateConcatenated",
    violating: [
      "declare const router: { readonly navigate: (href: string) => unknown };",
      "declare const id: string;",
      'export const go = () => router.navigate("/auth/" + id);',
    ].join("\n"),
    passing: [
      "declare const router: { readonly navigate: (href: string) => unknown };",
      "declare const href: string;",
      "export const go = () => router.navigate(href);",
    ].join("\n"),
  },
  {
    row: TARGET_BLANK_WITHOUT_REL,
    subject: 'target="_BLANK" (大文字) の anchor に rel の noopener を付けない',
    file: "TargetBlankUpper",
    passingPath: "web/src/shared/ui/external-link-view.ts",
    violating: ["declare const h: any;", 'export const link = h.a.attr("target", "_BLANK");'].join(
      "\n",
    ),
    passing: [
      "declare const h: any;",
      'export const link = h.a.attrs({ rel: "noopener noreferrer", target: "_BLANK" });',
    ].join("\n"),
  },
  {
    row: EAGER_ACQUIRE_RELEASE,
    subject:
      "Effect.acquireRelease の acquire を block の本体で作り済みの handle を返す thunk にする",
    file: "EagerAcquireBlock",
    violating: [
      'import { Effect } from "effect";',
      "declare const handle: { readonly close: () => void };",
      "export const held = Effect.acquireRelease(Effect.sync(() => { return handle; }), (opened) => Effect.sync(() => opened.close()));",
    ].join("\n"),
    passing: [
      'import { Effect } from "effect";',
      "declare class Handle { close(): void }",
      "export const held = Effect.acquireRelease(Effect.sync(() => { return new Handle(); }), (opened) => Effect.sync(() => opened.close()));",
    ].join("\n"),
  },
  {
    row: EFFECT_UI_MAPPED_ROW_KEYED,
    subject: "map で作る row に key を付けない",
    file: "MappedRow",
    violating: [
      "declare const h: any;",
      "declare const items: readonly { readonly id: string }[];",
      "export const rows = items.map((item) => h.li.children(item.id));",
    ].join("\n"),
    passing: [
      "declare const h: any;",
      "declare const items: readonly { readonly id: string; readonly name: string }[];",
      "export const rows = items.map((item) => h.li.key(item.id).children(item.name));",
      "export const labels = items.map((item) => h.span.children(item.name));",
    ].join("\n"),
  },
  {
    row: EFFECT_UI_MAPPED_ROW_KEYED,
    subject: "map で作る row が item の id を読まず、key も付けない",
    file: "MappedRowWithoutId",
    violating: [
      "declare const h: any;",
      "declare const items: readonly { readonly name: string }[];",
      "export const rows = items.map((item) => h.li.children(item.name));",
    ].join("\n"),
    passing: [
      "declare const h: any;",
      "declare const items: readonly { readonly name: string }[];",
      "export const rows = items.map((item) => h.li.key(item.name).children(item.name));",
    ].join("\n"),
  },
  {
    row: EFFECT_UI_MAPPED_ROW_KEYED,
    subject: "map に名前で渡した関数が、key の無い row を返す",
    file: "ReferencedMappedRow",
    violating: [
      "declare const h: any;",
      "declare const items: readonly { readonly id: string; readonly name: string }[];",
      "type Item = (typeof items)[number];",
      "const rowView = (item: Item) => h.li.children(item.name);",
      "export const rows = items.map(rowView);",
    ].join("\n"),
    passing: [
      "declare const h: any;",
      "declare const items: readonly { readonly id: string; readonly name: string }[];",
      "type Item = (typeof items)[number];",
      "const rowView = (item: Item) => h.li.key(item.id).children(item.name);",
      "export const rows = items.map(rowView);",
    ].join("\n"),
  },
  {
    row: EFFECT_UI_MAPPED_ROW_KEYED,
    subject: "map が呼ぶ関数が、別の関数に key の無い row を任せる",
    file: "TwiceDelegatedMappedRow",
    violating: [
      "declare const h: any;",
      "declare const items: readonly { readonly id: string; readonly name: string }[];",
      "type Item = (typeof items)[number];",
      "const innerView = (item: Item) => h.li.children(item.name);",
      "const rowView = (item: Item) => innerView(item);",
      "export const rows = items.map((item) => rowView(item));",
    ].join("\n"),
    passing: [
      "declare const h: any;",
      "declare const items: readonly { readonly id: string; readonly name: string }[];",
      "type Item = (typeof items)[number];",
      "const innerView = (item: Item) => h.li.key(item.id).children(item.name);",
      "const rowView = (item: Item) => innerView(item);",
      'const nestedView = (item: Item): unknown => item.name === "" ? nestedView(item) : h.li.key(item.id);',
      "export const nested = items.map((item) => nestedView(item));",
      "export const rows = items.map((item) => rowView(item));",
    ].join("\n"),
  },
  {
    row: EFFECT_UI_MAPPED_ROW_KEYED,
    subject: "map の callback が、変数に入れた key の無い row を返す",
    file: "MappedRowInVariable",
    violating: [
      "declare const h: any;",
      "declare const items: readonly { readonly id: string; readonly name: string }[];",
      "type Item = (typeof items)[number];",
      "export const rows = items.map((item: Item) => { const row = h.li.children(item.name); return row; });",
    ].join("\n"),
    passing: [
      "declare const h: any;",
      "declare const items: readonly { readonly id: string; readonly name: string }[];",
      "type Item = (typeof items)[number];",
      "export const rows = items.map((item: Item) => { const row = h.li.key(item.id).children(item.name); return row; });",
    ].join("\n"),
  },
  {
    row: EFFECT_UI_MAPPED_ROW_KEYED,
    subject:
      "引数で受け取った関数に row を任せる view の、container の div は key が無くても通り、map が直に作る div は止める",
    file: "RowViewAsParameter",
    violating: [
      "declare const h: any;",
      "declare const items: readonly { readonly id: string; readonly name: string }[];",
      "type Item = (typeof items)[number];",
      "export const listView = () => h.div.children(items.map((item: Item) => h.div.children(item.name)));",
    ].join("\n"),
    passing: [
      "declare const h: any;",
      "declare const items: readonly { readonly id: string; readonly name: string }[];",
      "type Item = (typeof items)[number];",
      "type RowView = (item: Item) => unknown;",
      "export const listView = (rowView: RowView) => h.div.children(items.map((item) => rowView(item)));",
      "export const boxView = ({ rowView }: { rowView: RowView }) => h.div.children(items.map((item) => rowView(item)));",
    ].join("\n"),
  },
  {
    row: EFFECT_UI_MAPPED_ROW_KEYED,
    subject: "map が呼ぶ同じ file の関数が、key の無い row を返す",
    file: "DelegatedMappedRow",
    violating: [
      "declare const h: any;",
      "declare const items: readonly { readonly id: string; readonly name: string }[];",
      'const rowView = (name: string) => h.li.class("flex").children(name);',
      "export const rows = items.map((item) => rowView(item.name));",
    ].join("\n"),
    passing: [
      "declare const h: any;",
      "declare const items: readonly { readonly id: string; readonly name: string }[];",
      "type Item = (typeof items)[number];",
      'const rowView = (item: Item) => h.li.key(item.id).class("flex").children(item.name);',
      'const headingView = () => h.div.class("font-semibold");',
      "export const rows = [headingView(), items.map((item) => rowView(item))];",
    ].join("\n"),
  },
  {
    row: ARRAY_INDEX_KEY_IN_EFFECT_UI,
    subject: "key に map の index を使う",
    file: "IndexKey",
    violating: [
      "declare const h: any;",
      "declare const items: readonly { readonly id: string }[];",
      "export const rows = items.map((item, index) => h.li.key(String(index)).children(item.id));",
    ].join("\n"),
    passing: [
      "declare const h: any;",
      "declare const items: readonly { readonly id: string }[];",
      "export const rows = items.map((item, index) => h.li.key(item.id).children(String(index)));",
    ].join("\n"),
  },
  {
    row: MODULE_LEVEL_MUTABLE_STATE_IN_EFFECT_UI,
    subject: "最上位の let",
    file: "ModuleLet",
    violating: "export let attempts = 0;",
    passing: "export const LIMIT = 3;",
    alsoStoppedByFoldkit: ["foldkit(no-module-level-mutable-state)"],
  },
  {
    row: NOOP_MESSAGE_IN_EFFECT_UI,
    subject: "UiSchema.TaggedEnum に NoOp の message を宣言する",
    file: "NoopMessage",
    violating: [
      "declare const UiSchema: any;",
      "export const TodoMessage = UiSchema.TaggedEnum({ NoOp: {}, UpdatedQuery: {} });",
    ].join("\n"),
    passing: [
      "declare const UiSchema: any;",
      "export const TodoMessage = UiSchema.TaggedEnum({ UpdatedQuery: {} });",
    ].join("\n"),
  },
  {
    row: EFFECT_UI_MESSAGE_FROM_LITERAL,
    subject: "_tag を文字列で書いた object literal で message を作る",
    file: "MessageLiteral",
    violating: [
      'type TodoMessage = { readonly _tag: "Updated" };',
      'export const message: TodoMessage = { _tag: "Updated" };',
    ].join("\n"),
    passing: [
      "declare const TodoMessage: any;",
      "export const message = TodoMessage.Updated();",
      "export const plain = { name: 1 };",
    ].join("\n"),
  },
  {
    row: HARDCODED_ROUTE_IN_NAVIGATE,
    subject: "Router の navigate に path の文字列を渡す",
    file: "NavigateLiteral",
    violating: [
      "declare const router: { readonly navigate: (href: string) => unknown };",
      'export const go = () => router.navigate("/auth");',
    ].join("\n"),
    passing: [
      "declare const router: { readonly navigate: (href: string) => unknown };",
      "export const go = (href: string) => router.navigate(href);",
    ].join("\n"),
  },
  {
    row: CONSTRUCTOR_DEFAULT_IN_ROUTE_SEARCH,
    subject: "Route.make の search に constructor の既定値を書く",
    file: "SearchDefault",
    violating: [
      "declare const Route: any;",
      "declare const Schema: any;",
      "declare const Effect: any;",
      'export const List = Route.make("/list", { search: { page: Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed("1"))) } });',
    ].join("\n"),
    passing: [
      "declare const Route: any;",
      "declare const Schema: any;",
      "declare const Effect: any;",
      'export const List = Route.make("/list", { params: { checkedBy: Schema.Literal("redirect").pipe(Schema.withConstructorDefault(Effect.succeed("redirect"))) }, search: { page: Schema.String.pipe(Schema.withDecodingDefaultKey(Effect.succeed("1"))) } });',
    ].join("\n"),
  },
  {
    row: TARGET_BLANK_WITHOUT_REL,
    subject: 'target="_blank" の anchor に rel の noopener を付けない',
    file: "TargetBlank",
    violating: ["declare const h: any;", 'export const link = h.a.attr("target", "_blank");'].join(
      "\n",
    ),
    passing: [
      "declare const h: any;",
      'export const link = h.a.attrs({ href: "https://example.com", rel: "noopener noreferrer", target: "_blank" });',
      'export const self = h.a.attr("target", "_self");',
    ].join("\n"),
    passingPath: "web/src/shared/ui/external-link-view.ts",
  },
  {
    row: RAW_DOM_EVENT_ATTRIBUTE,
    subject: "onclick などの DOM の event の属性を attr で書く",
    file: "RawEvent",
    violating: [
      "declare const h: any;",
      'export const label = h.span.attr("onclick", "go()");',
      "export const span = h.span.attrs({ onInput: 1 });",
    ].join("\n"),
    passing: [
      "declare const h: any;",
      'export const label = h.span.on("click", "Pressed").attr("class", "x");',
    ].join("\n"),
  },
  {
    row: PREVENT_DEFAULT_IN_STREAM_OPERATOR,
    subject: "Stream.map の callback の中で preventDefault を呼ぶ",
    file: "StreamPreventDefault",
    violating: [
      'import { Stream } from "effect";',
      "export const keys = (source: Stream.Stream<KeyboardEvent>) =>",
      "  source.pipe(Stream.map((event) => { event.preventDefault(); return 1; }));",
    ].join("\n"),
    passing: [
      'import { Stream } from "effect";',
      "export const keys = (source: Stream.Stream<KeyboardEvent>) =>",
      "  source.pipe(Stream.map((event) => event.key));",
    ].join("\n"),
    alsoStoppedByFoldkit: [FOLDKIT_PREVENT_DEFAULT_IN_STREAM_OPERATOR],
  },
  {
    row: EAGER_ACQUIRE_RELEASE,
    subject: "Effect.acquireRelease の acquire に作り済みの handle を渡す",
    file: "EagerAcquire",
    violating: [
      'import { Effect } from "effect";',
      "declare const handle: { readonly close: () => void };",
      "export const held = Effect.acquireRelease(Effect.succeed(handle), (opened) => Effect.sync(() => opened.close()));",
    ].join("\n"),
    passing: [
      'import { Effect } from "effect";',
      "declare class Handle { close(): void }",
      "export const held = Effect.acquireRelease(Effect.sync(() => new Handle()), (opened) => Effect.sync(() => opened.close()));",
    ].join("\n"),
    alsoStoppedByFoldkit: [FOLDKIT_ACQUIRE_RELEASE],
  },
  {
    row: ALIASED_EFFECT_MODULE,
    subject: "effect の module を別名で import する",
    file: "AliasedModule",
    violating: ['import { Array as Arr } from "effect";', "export const first = Arr.head;"].join(
      "\n",
    ),
    passing: ['import { Array } from "effect";', "export const first = Array.head;"].join("\n"),
    alsoStoppedByFoldkit: [FOLDKIT_MODULE_NAMES],
  },
];

const CASES: readonly Case[] = [
  {
    name: "Flagship の binding の評価を src/feature-flags.ts の外から呼べない",
    path: "src/passkey/FlagshipProbe.ts",
    source:
      'export const on = (flags: { getBooleanDetails: (key: string, fallback: boolean) => Promise<unknown> }) => flags.getBooleanDetails("example", false);',
    expectedRules: ["taimei(flagship-binding-only-in-feature-flags)"],
  },
  {
    name: "フィーチャーフラグの port を機能ごとの判定の file の外で使えない",
    path: "src/passkey/FeatureFlagsProbe.ts",
    source: 'import { FeatureFlags } from "../feature-flags";\nexport const port = FeatureFlags;',
    expectedRules: [
      "taimei(no-flag-evaluation-outside-mechanism)",
      "taimei(feature-flags-port-only-in-flag-decisions)",
    ],
  },
  {
    name: "endpoint を守る middleware と annotation を gate の外で付けられない",
    path: "src/passkey/FeatureGateProbe.ts",
    source:
      'import { FeatureGate, GatedBy } from "../feature-flag-contract";\nexport const parts = [FeatureGate, GatedBy];',
    expectedRules: ["taimei(feature-gate-only-through-gate)"],
  },
  {
    name: "contract は gate に flag の名前を渡して endpoint を守れる",
    path: "src/passkey/passkey-contract-probe.ts",
    source: 'import { gate } from "../feature-flag-contract";\nexport const guard = gate;',
    expectedRules: [],
  },
  {
    name: "consumer の API の handler は公開中の機能と flag の宣言を import できない",
    path: "src/handlers/consumer-http-api.ts",
    source:
      'import { ReleasedFeaturesGroup } from "../feature-flag-contract";\nexport const group = ReleasedFeaturesGroup;',
    expectedRules: ["taimei(no-flag-contract-in-consumer-paths)"],
  },
  {
    name: "SDK は公開中の機能と flag の宣言を import できない",
    path: "packages/auth-client/src/FlagContractProbe.ts",
    source:
      'import { ReleasedFeaturesGroup } from "../../../src/feature-flag-contract";\nexport const group = ReleasedFeaturesGroup;',
    expectedRules: ["taimei(no-flag-contract-in-consumer-paths)"],
  },
  {
    name: "機能の use-case は flag の評価の module を import できない",
    path: "src/passkey/FlagEvaluationProbe.ts",
    source:
      'import { releasedFeatures } from "../feature-flags";\nexport const released = releasedFeatures;',
    expectedRules: ["taimei(no-flag-evaluation-outside-mechanism)"],
  },
  {
    name: "公開中の機能を返す handler だけが評価の module を import できる",
    path: "src/handlers/feature-flag-http-api.ts",
    source:
      'import { releasedFeatures } from "../feature-flags";\nexport const released = releasedFeatures;',
    expectedRules: [],
  },
  {
    name: "root は読んだ公開中の機能を model の field に持てる",
    path: "web/src/app/auth/ReleasedFeaturesFieldProbe.ts",
    source:
      "export const features = (model: { releasedFeatures: { readonly sample?: boolean } }) => model.releasedFeatures;",
    expectedRules: [],
  },
  {
    name: "画面は公開中の機能の API を shared/foldkit/released-features.ts の外から呼べない",
    path: "web/src/account/pages/ReleasedFeaturesProbe.ts",
    source:
      "export const load = (client: { releasedFeatures: { get: () => unknown } }) => client.releasedFeatures.get();",
    expectedRules: ["taimei(released-features-only-in-shared)"],
  },
  {
    name: "shared/foldkit/released-features.ts は公開中の機能の API を呼べる",
    path: "web/src/shared/foldkit/released-features.ts",
    source:
      "export const load = (client: { releasedFeatures: { get: () => unknown } }) => client.releasedFeatures.get();",
    expectedRules: [],
  },
  {
    name: "e2e の spec はフィーチャーフラグの試験 API を直接呼べない",
    path: "e2e/FlagSwitchProbe.e2e.ts",
    source: "export const path = `/testing/v1/feature-flags`;",
    expectedRules: ["taimei(feature-flag-switch-only-in-helpers)"],
  },
  {
    name: "handler は flag の評価と registry を import できない",
    path: "src/handlers/OtherFlagDecisionProbe.ts",
    source:
      'import { FEATURE_FLAG_REGISTRY } from "../feature-flag-registry";\nexport const decided = FEATURE_FLAG_REGISTRY;',
    expectedRules: ["taimei(no-flag-evaluation-outside-mechanism)"],
  },
  {
    name: "page は dialog を描くかどうかを dialog.isOpen で決められない",
    path: "web/src/account/pages/DialogVisibleProbe.ts",
    source:
      "export const shows = (model: { enrollment: { dialog: { isOpen: boolean } } }) => model.enrollment.dialog.isOpen;",
    expectedRules: [DIALOG_VISIBLE],
  },
  {
    name: "house の dialog の外は、dialog の animation の状態を直接比べられない",
    path: "web/src/company/dialog-transition-probe.ts",
    source:
      'export const isLeaving = (model: { dialog: { animation: { transitionState: string } } }) => model.dialog.animation.transitionState === "LeaveStart";',
    expectedRules: [DIALOG_TRANSITION_STATE],
  },
  {
    name: "house の dialog の外は、閉じた後に出す報告を直接読めない",
    path: "web/src/company/dialog-held-report-probe.ts",
    source:
      "export const held = (model: { dialog: { maybeOutMessageAfterClose: unknown } }) => model.dialog.maybeOutMessageAfterClose;",
    expectedRules: [DIALOG_HELD_REPORT],
  },
  {
    name: "house の dialog の file は、dialog の animation の状態を比べられる",
    path: "web/src/shared/foldkit/ui/dialog-view.ts",
    source:
      'export const isLeaving = (model: { dialog: { animation: { transitionState: string } } }) => model.dialog.animation.transitionState === "LeaveStart";',
    expectedRules: [],
  },
  {
    name: "house の dialog の file は、閉じた後に出す報告を読める",
    path: "web/src/shared/foldkit/ui/dialog-view.ts",
    source:
      "export const held = (model: { dialog: { maybeOutMessageAfterClose: unknown } }) => model.dialog.maybeOutMessageAfterClose;",
    expectedRules: [],
  },
  {
    name: "確認の dialog の外は、確認の dialog の状態を直接読めない",
    path: "web/src/company/confirmation-phase-probe.ts",
    source:
      "export const target = (model: { confirmation: { phase: unknown } }) => model.confirmation.phase;",
    expectedRules: [CONFIRMATION_PHASE],
  },
  {
    name: "確認の dialog の file は、確認の dialog の状態を読める",
    path: "web/src/shared/foldkit/ui/confirmation-dialog.ts",
    source:
      "export const target = (model: { confirmation: { phase: unknown } }) => model.confirmation.phase;",
    expectedRules: [],
  },
  {
    name: "確認の dialog の外は、effect/ui の確認の dialog の段階 (_tag) を直接読めない",
    path: "web/src/company/pages/ConfirmationTagProbe.ts",
    source:
      "export const tag = (model: { confirmation: { _tag: string } }) => model.confirmation._tag;",
    expectedRules: [CONFIRMATION_PHASE],
  },
  {
    name: "effect/ui の確認の dialog の file は、確認の dialog の段階 (_tag) を読める",
    path: "web/src/shared/ui/confirmation-dialog.ts",
    source:
      "export const tag = (model: { confirmation: { _tag: string } }) => model.confirmation._tag;",
    expectedRules: [],
  },
  {
    name: "shared/ui の確認の dialog の file も、旧い形の段階 (phase) を読める",
    path: "web/src/shared/ui/confirmation-dialog.ts",
    source:
      "export const target = (model: { confirmation: { phase: unknown } }) => model.confirmation.phase;",
    expectedRules: [],
  },
  {
    name: "確認の dialog は、報告を開いたまま置く低水準の fold を使えない",
    path: "web/src/company/foldkit/low-level-dialog-folds-probe.ts",
    source:
      'import { reportingDialogFoldsOf } from "../../shared/foldkit/ui/dialog-view";\nexport const folds = reportingDialogFoldsOf;',
    expectedRules: [LOW_LEVEL_DIALOG_FOLDS],
  },
  {
    name: "MFA の有効化は、報告を開いたまま置く低水準の fold を使える",
    path: "web/src/mfa/foldkit/mfa-enrollment.ts",
    source:
      'import { reportingDialogFoldsOf } from "../../shared/foldkit/ui/dialog-view";\nexport const folds = reportingDialogFoldsOf;',
    expectedRules: [],
  },
  {
    name: "house の dialog の file は、報告を開いたまま置く低水準の fold を書ける",
    path: "web/src/shared/foldkit/ui/dialog-view.ts",
    source: "export const reportingDialogFoldsOf = () => undefined;",
    expectedRules: [],
  },
  {
    name: "画面は h.form で form を書けない。novalidate と送信の時の誤りの表示が抜ける",
    path: "web/src/company/foldkit/form-probe.ts",
    source:
      'import type { HtmlBuilder } from "foldkit/html";\nexport const view = <M>(h: HtmlBuilder<M>) => h.form([], ["x"]);',
    expectedRules: [FORM_VIEW],
  },
  {
    name: "effect/ui の画面も h.form.on で form を書けない。h.form を呼ばない書き方でも止める",
    path: "web/src/company/form-probe.ts",
    source:
      'import type { Html } from "effect/ui/html";\nexport const view = <M>(h: Html.H<M>, m: M) => h.form.on("submit", m);',
    expectedRules: [FORM_VIEW],
  },
  {
    name: "effect/ui の form の部品の file は h.form を書ける",
    path: "web/src/shared/ui/form-view.ts",
    source:
      'import type { Html } from "effect/ui/html";\nexport const view = <M>(h: Html.H<M>, m: M) => h.form.on("submit", m);',
    expectedRules: [],
  },
  {
    name: "effect/ui の部品は Submission.is で送信中を調べず、shared/submission.ts の isSubmitting を使う",
    path: "web/src/shared/ui/probe-view.ts",
    source:
      'import { View } from "effect/ui";\nimport { Submission } from "../submission";\nexport const submitting = Submission.is("Submitting");\nexport { View };',
    expectedRules: [SUBMISSION_PREDICATES],
  },
  {
    name: "effect/ui の画面は Submission.guards でも送信中を調べられない",
    path: "web/src/company/pages/Probe.ts",
    source:
      'import { View } from "effect/ui";\nimport { Submission } from "../../shared/submission";\nexport const submitting = (s: Submission) => Submission.guards.Submitting(s);\nexport { View };',
    expectedRules: [SUBMISSION_PREDICATES],
  },
  {
    name: "shared/submission.ts は Submission.is で isSubmitting を定義できる",
    path: "web/src/shared/submission.ts",
    source:
      'import { UiSchema } from "effect/ui";\nconst Submission = UiSchema.TaggedEnum({ Idle: {}, Submitting: {} });\nexport const isSubmitting = Submission.is("Submitting");',
    expectedRules: [],
  },
  {
    name: "Foldkit の画面の旧い Submission は Submission.guards で調べられる",
    path: "web/src/company/pages/foldkit/Probe.ts",
    source:
      'import type { Html } from "foldkit/html";\nimport { Submission } from "../../../shared/foldkit/submission";\nexport const submitting = (s: Submission) => Submission.guards.Submitting(s);\nexport type H = Html;',
    expectedRules: [],
  },
  {
    name: "招待の受諾の URL は route の href で組み立てられない",
    path: "web/src/app/auth/probe.ts",
    source:
      'import { AuthRoute } from "./route";\nexport const href = AuthRoute.AcceptInvitation.href();',
    expectedRules: [ACCEPT_INVITATION_URL],
  },
  {
    name: "招待の受諾の URL は Router の push でも組み立てられない",
    path: "web/src/app/auth/probe.ts",
    source:
      'import { AuthRoute } from "./route";\nexport const href = AuthRoute.AcceptInvitation.push();',
    expectedRules: [ACCEPT_INVITATION_URL],
  },
  {
    name: "招待の受諾の URL は Router の replace でも組み立てられない",
    path: "web/src/app/auth/probe.ts",
    source:
      'import { AuthRoute } from "./route";\nexport const href = AuthRoute.AcceptInvitation.replace();',
    expectedRules: [ACCEPT_INVITATION_URL],
  },
  {
    name: "application の root は route を routeHref に渡せる",
    path: "web/src/app/auth/main.ts",
    source:
      'import { routeHref } from "../../shared/route-href";\nimport { AuthRoute } from "./route";\nexport const href = routeHref(AuthRoute.SignIn);',
    expectedRules: [],
  },
  {
    name: "page は HtmlCommand.Focus を Command の body で走らせて focus できない",
    path: "web/src/company/pages/FocusProbe.ts",
    source:
      'import { HtmlCommand } from "effect/ui/html";\nexport const focus = (ref: never) => HtmlCommand.Focus.make({ ref }).effect;',
    expectedRules: [FOCUS_OUTSIDE_FOCUS_FIELD],
  },
  {
    name: "page は HtmlCommand.focus を直に呼んで focus できない",
    path: "web/src/mfa/pages/FocusProbe.ts",
    source:
      'import { HtmlCommand } from "effect/ui/html";\nexport const focus = (ref: never, done: never) => HtmlCommand.focus(ref, done);',
    expectedRules: [FOCUS_OUTSIDE_FOCUS_FIELD],
  },
  {
    name: "page は shared/focus-field.ts の focusField で focus できる",
    path: "web/src/mfa/pages/FocusFieldProbe.ts",
    source:
      'import { focusField } from "../../shared/focus-field";\nexport const focus = focusField("code");',
    expectedRules: [],
  },
  {
    name: "page は確認の dialog の遷移の結果から confirmation だけを読めない (報告が落ちる)",
    path: "web/src/mfa/pages/ConfirmationProbe.ts",
    source:
      'import { ConfirmationDialog } from "../../shared/ui/confirmation-dialog";\nexport const next = (c: never, focus: never) => ConfirmationDialog.closeThen(c, "報告", focus).confirmation;',
    expectedRules: [CONFIRMATION_TRANSITION],
  },
  {
    name: "page は確認の dialog の遷移を変数に置いてから stepped に渡せない",
    path: "web/src/mfa/pages/ConfirmationProbe.ts",
    source:
      'import { ConfirmationDialog } from "../../shared/ui/confirmation-dialog";\nexport const next = (c: never, set: never) => { const t = ConfirmationDialog.cancel(c); return ConfirmationDialog.stepped(t, set); };',
    expectedRules: [CONFIRMATION_TRANSITION],
  },
  {
    name: "page は名前を変えて import した確認の dialog の遷移も、stepped の外で呼べない",
    path: "web/src/mfa/pages/ConfirmationTransitionProbe1.ts",
    source:
      'import { ConfirmationDialog as Dialog } from "../../shared/ui/confirmation-dialog";\nexport const next = (c: never) => Dialog.cancel(c).confirmation;',
    expectedRules: [CONFIRMATION_TRANSITION],
  },
  {
    name: "page は名前を変えて import した確認の dialog の遷移を、同じ名前の stepped の第 1 引数に直に渡せる",
    path: "web/src/mfa/pages/ConfirmationTransitionProbe2.ts",
    source:
      'import { ConfirmationDialog as Dialog } from "../../shared/ui/confirmation-dialog";\nexport const next = (c: never, set: never) => Dialog.stepped(Dialog.cancel(c), set);',
    expectedRules: [],
  },
  {
    name: "page は確認の dialog の module を namespace で読めない (遷移の呼び出しを追えない)",
    path: "web/src/mfa/pages/ConfirmationTransitionProbe3.ts",
    source:
      'import * as Confirmation from "../../shared/ui/confirmation-dialog";\nexport const dialog = Confirmation;',
    expectedRules: [CONFIRMATION_TRANSITION],
  },
  {
    name: "page は確認の dialog を re-export して、遷移を stepped の外へ渡せない",
    path: "web/src/mfa/pages/ConfirmationTransitionProbe4.ts",
    source: 'export { ConfirmationDialog } from "../../shared/ui/confirmation-dialog";',
    expectedRules: [CONFIRMATION_TRANSITION],
  },
  {
    name: "page は確認の dialog の遷移を分割代入で取り出せない",
    path: "web/src/mfa/pages/ConfirmationTransitionProbe5.ts",
    source:
      'import { ConfirmationDialog } from "../../shared/ui/confirmation-dialog";\nconst { cancel } = ConfirmationDialog;\nexport const next = (c: never) => cancel(c).confirmation;',
    expectedRules: [CONFIRMATION_TRANSITION],
  },
  {
    name: "page は確認の dialog の遷移を呼ばずに値として持ち出せない",
    path: "web/src/mfa/pages/ConfirmationTransitionProbe6.ts",
    source:
      'import { ConfirmationDialog } from "../../shared/ui/confirmation-dialog";\nexport const close = ConfirmationDialog.cancel;',
    expectedRules: [CONFIRMATION_TRANSITION],
  },
  {
    name: "page は確認の dialog の遷移を computed な key で読めない",
    path: "web/src/mfa/pages/ConfirmationTransitionProbe7.ts",
    source:
      'import { ConfirmationDialog } from "../../shared/ui/confirmation-dialog";\nexport const next = (c: never) => ConfirmationDialog["cancel"](c).confirmation;',
    expectedRules: [CONFIRMATION_TRANSITION],
  },
  {
    name: "page は確認の dialog の遷移以外 (isOpen・Model・init) を stepped の外で読める",
    path: "web/src/mfa/pages/ConfirmationTransitionProbe8.ts",
    source:
      'import { ConfirmationDialog } from "../../shared/ui/confirmation-dialog";\nexport const open = (c: never) => ConfirmationDialog.isOpen(c);\nexport const initial = ConfirmationDialog.init;',
    expectedRules: [],
  },
  {
    name: "page は確認の dialog の遷移を ConfirmationDialog.stepped の第 1 引数に直に渡せる",
    path: "web/src/mfa/pages/ConfirmationProbe.ts",
    source:
      'import { ConfirmationDialog } from "../../shared/ui/confirmation-dialog";\nexport const next = (c: never, focus: never, set: never, toEvent: never) => ConfirmationDialog.stepped(ConfirmationDialog.closeThen(c, "報告", focus), set, toEvent);',
    expectedRules: [],
  },
  {
    name: "dialog が閉じた後の見出しへの focus は shared/ui/focus-target.ts の HtmlCommand.focus が移せる",
    path: "web/src/shared/ui/focus-target.ts",
    source:
      'import { HtmlCommand } from "effect/ui/html";\nexport const focus = (ref: never, done: never) => HtmlCommand.focus(ref, done);',
    expectedRules: [],
  },
  {
    name: "shared/ui の focus-target.ts の隣の file は HtmlCommand.focus を直に呼べない",
    path: "web/src/shared/ui/dialog-view.ts",
    source:
      'import { HtmlCommand } from "effect/ui/html";\nexport const focus = (ref: never, done: never) => HtmlCommand.focus(ref, done);',
    expectedRules: [FOCUS_OUTSIDE_FOCUS_FIELD],
  },
  {
    name: "page は routeHref を import できない",
    path: "web/src/mfa/pages/RouteHrefProbe.ts",
    source:
      'import { routeHref } from "../../shared/route-href";\nexport const href = routeHref("/auth");',
    expectedRules: [ROUTE_HREF_OUTSIDE_APP_MAIN],
  },
  {
    name: "page は RouteHref の型の props を routeLinkView に渡せる",
    path: "web/src/mfa/pages/RouteLinkProbe.ts",
    source:
      'import type { RouteHref } from "../../shared/route-href";\nimport { routeLinkView } from "../../shared/ui/route-link-view";\nexport const view = (h: never, href: RouteHref) => routeLinkView(h, { label: "l", href, look: "text" });',
    expectedRules: [],
  },
  {
    name: "web の file は Schema.decodeUnknownSync(RouteHref) で文字列に印を付けられない",
    path: "web/src/mfa/pages/RouteHrefDecodeProbe.ts",
    source:
      'import { Schema } from "effect";\nimport { RouteHref } from "../../shared/route-href";\nexport const href = Schema.decodeUnknownSync(RouteHref)("/auth");',
    expectedRules: [ROUTE_HREF_BRAND],
  },
  {
    name: "web の file は RouteHref.makeUnsafe で文字列に印を付けられない",
    path: "web/src/mfa/pages/RouteHrefUnsafeProbe.ts",
    source:
      'import { RouteHref } from "../../shared/route-href";\nexport const href = RouteHref.makeUnsafe("/auth");',
    expectedRules: [ROUTE_HREF_BRAND],
  },
  {
    name: "web の file は RouteHref の分割代入で make を取り出せない",
    path: "web/src/mfa/pages/RouteHrefDestructureProbe.ts",
    source:
      'import { RouteHref } from "../../shared/route-href";\nconst { make } = RouteHref;\nexport const href = make("/auth");',
    expectedRules: [ROUTE_HREF_BRAND],
  },
  {
    name: "page は RouteHref を props の Schema の field に書ける",
    path: "web/src/mfa/pages/RouteHrefPropsProbe.ts",
    source:
      'import { Schema } from "effect";\nimport { RouteHref } from "../../shared/route-href";\nexport const Props = Schema.Struct({ signInHref: RouteHref });',
    expectedRules: [],
  },
  {
    name: "page は hiddenTrapLinkView を import できない",
    path: "web/src/mfa/pages/TrapLinkProbe.ts",
    source:
      'import { hiddenTrapLinkView } from "../../shared/ui/hidden-trap-link-view";\nexport { hiddenTrapLinkView };',
    expectedRules: [HIDDEN_TRAP_LINK_OUTSIDE_CANARY],
  },
  ...[
    "account.deleteAccount()",
    'company.delete({ params: "a" })',
    'membership.remove({ params: "a" })',
  ].flatMap((request) => {
    const declared =
      "declare const client: { account: { deleteAccount(): object }; company: { delete(options: object): object }; membership: { remove(options: object): object } };\ndeclare const signal: { raisedAfter(request: object, isOwnAccountDeleted: () => boolean): object; raisedIfPageLeft(request: object, isCompanyChanged: () => boolean): object };\ndeclare const PageOperations: object;\ntype Step = { reads: { operations: { isCompanyChanging: boolean } } };\n" +
      `${PAGE_OPERATIONS_READ}\nexport const update = { Clicked: ${guardedHandlerOf("Probe")} };`;
    return [
      {
        name: `本人のアカウントが消えうる要求を raisedAfter の外で呼ぶと、lint が止める: ${request}`,
        path: "web/src/company/deletion-probe.ts",
        source: `${declared}\n${companyOperationCommand("Probe", `signal.raisedIfPageLeft([signal, client.${request}], () => true)`)}`,
        expectedRules: [OWN_ACCOUNT_DELETED_SILENTLY],
      },
      {
        name: `本人のアカウントが消えうる要求は raisedAfter の引数の中で呼べる: ${request}`,
        path: "web/src/company/raised-deletion-probe.ts",
        source: `${declared}\n${companyOperationCommand("Probe", `signal.raisedIfPageLeft(signal.raisedAfter([client.${request}], () => true), () => true)`)}`,
        expectedRules: [],
      },
    ];
  }),
  ...[
    "client.mfa.enroll()",
    'client.mfa.activate({ payload: "a" })',
    'client.mfa.disable({ payload: "a" })',
    'client.passkey.delete({ params: "a" })',
    'client.passkey.register({ payload: "a" })',
    'mfa.disable({ payload: "a" })',
    'passkeyApi.delete({ params: "a" })',
  ].map((request) => ({
    name: `認証手段を変える要求を Effect.uninterruptible で包まないと、lint が止める: ${request}`,
    path: "web/src/mfa/interruptible-change-probe.ts",
    source: securityChangeSource(`${request}.pipe(Effect.asVoid)`),
    expectedRules: [CHANGE_REQUEST_INTERRUPTIBLE],
  })),
  {
    name: "認証手段を変える要求より前に Effect.uninterruptible を書いても包んだことにならず、lint が止める",
    path: "web/src/mfa/interruptible-change-probe.ts",
    source: securityChangeSource(
      "client.mfa.status().pipe(Effect.uninterruptible, Effect.andThen(client.mfa.disable()))",
    ),
    expectedRules: [CHANGE_REQUEST_INTERRUPTIBLE],
  },
  ...["membership.changeRole", "invitation.create", "invitation.revoke"].map((request) => ({
    name: `事業所を変える要求を Effect.uninterruptible で包まないと、lint が止める: ${request}`,
    path: "web/src/membership/interruptible-operation-probe.ts",
    source: companyOperationSource(
      companyOperationCommand("Probe", `client.${request}({}).pipe(Effect.asVoid)`),
      PAGE_OPERATIONS_READ,
      `export const update = { Clicked: ${guardedHandlerOf("Probe")} };`,
    ),
    expectedRules: [CHANGE_REQUEST_INTERRUPTIBLE],
  })),
  ...[
    { written: "toBeDisabled(false)", expectedRules: [ENABLED_CHECK_INCOMPLETE] },
    {
      written: 'toHaveAttribute("aria-disabled", false)',
      expectedRules: [ENABLED_CHECK_INCOMPLETE],
    },
    { written: "toBeDisabled()", expectedRules: [] },
    { written: 'toHaveAttribute("aria-disabled", "true")', expectedRules: [] },
  ].map(({ written, expectedRules }) => ({
    name: `押せることの確認は、無効にする 2 つの形の両方を見る: ${written}`,
    path: "web/src/company/__tests__/enabled-probe.scene.test.ts",
    source: `declare const found: { toBeDisabled(disabled?: boolean): object; toHaveAttribute(name: string, value: string | false): object };\nexport const checked = found.${written};`,
    expectedRules,
  })),
  ...[
    "company.add",
    "company.update",
    "company.delete",
    "membership.remove",
    "membership.transferOwnership",
  ].flatMap((request) =>
    [
      {
        written: "外で呼ぶと、lint が止める",
        expression: `signal.raisedAfter(client.${request}({}).pipe(Effect.uninterruptible), () => true)`,
        expectedRules: [COMPANY_CHANGED_SILENTLY],
      },
      {
        written: "引数の中で呼べば、Effect.uninterruptible を書かずに送れる",
        expression: `signal.raisedIfPageLeft(signal.raisedAfter(client.${request}({}), () => true), () => true)`,
        expectedRules: [],
      },
    ].map(({ written, expression, expectedRules }) => ({
      name: `事業所を変える要求は raisedIfPageLeft の${written}: ${request}`,
      path: "web/src/membership/company-change-probe.ts",
      source: companyOperationSource(
        companyOperationCommand("Probe", expression),
        PAGE_OPERATIONS_READ,
        `export const update = { Clicked: ${guardedHandlerOf("Probe")} };`,
      ),
      expectedRules,
    })),
  ),
  {
    name: "事業所を変える要求は、旧い形の foldkit/ の下では raisedIfPageLeft を通さずに呼べる",
    path: "web/src/membership/foldkit/company-change-probe.ts",
    source: companyOperationSource("export const sent = [client.membership.remove({})];"),
    expectedRules: [],
  },
  ...[
    "company.add",
    "company.update",
    "company.delete",
    "membership.changeRole",
    "membership.remove",
    "membership.transferOwnership",
    "invitation.create",
    "invitation.revoke",
  ].map((request) => ({
    name: `事業所の画面の操作の要求を送る component が PageOperations を読まないと、lint が止める: ${request}`,
    path: "web/src/membership/unexcluded-operation-probe.ts",
    source: companyOperationSource(
      companyOperationCommand(
        "Probe",
        `signal.raisedIfPageLeft(signal.raisedAfter(client.${request}({}).pipe(Effect.uninterruptible), () => true), () => true)`,
      ),
      "export const update = { Clicked: () => Probe.make() };",
    ),
    expectedRules: [COMPANY_OPERATION_OUTSIDE_EXCLUSION],
  })),
  ...[
    {
      omitted: "送信中かの report を欠く",
      lines: [
        "export const reads = { operations: { provider: PageOperations } };",
        `export const update = { Clicked: ${guardedHandlerOf("Transfer")} };`,
      ],
      expectedRules: [COMPANY_OPERATION_OUTSIDE_EXCLUSION],
    },
    {
      omitted: "isCompanyChanging を view でだけ読む",
      lines: [
        PAGE_OPERATIONS_READ,
        "export const view = (h: Step) => h.reads.operations.isCompanyChanging;",
        "export const update = { Clicked: ($: Step) => [$, Transfer.make()] };",
      ],
      expectedRules: [COMPANY_OPERATION_OUTSIDE_EXCLUSION],
    },
    {
      omitted: "Command を出す handler の 1 つが isCompanyChanging を読まない",
      lines: [
        PAGE_OPERATIONS_READ,
        `export const update = { Clicked: ${guardedHandlerOf("Transfer")}, Retried: ($: Step) => [$, Transfer.make()] };`,
      ],
      expectedRules: [COMPANY_OPERATION_OUTSIDE_EXCLUSION],
    },
    {
      omitted: "Command だけの file で、出す component が無い",
      lines: [PAGE_OPERATIONS_READ, "export { Transfer };"],
      expectedRules: [COMPANY_OPERATION_OUTSIDE_EXCLUSION],
    },
  ].map(({ omitted, lines, expectedRules }) => ({
    name: `事業所の画面の操作の要求は、排他を片方だけ書いても、lint が止める: ${omitted}`,
    path: "web/src/membership/half-excluded-operation-probe.ts",
    source: companyOperationSource(
      companyOperationCommand(
        "Transfer",
        "signal.raisedIfPageLeft(client.membership.transferOwnership({}), () => true)",
      ),
      ...lines,
    ),
    expectedRules,
  })),
  {
    name: "事業所の画面の操作の要求は、送信中かを report し、Command を出す handler で isCompanyChanging を読めば送れる",
    path: "web/src/membership/excluded-operation-probe.ts",
    source: companyOperationSource(
      companyOperationCommand(
        "Transfer",
        "signal.raisedIfPageLeft(client.membership.transferOwnership({}), () => true)",
      ),
      PAGE_OPERATIONS_READ,
      `export const update = { Clicked: ${guardedHandlerOf("Transfer")} };`,
    ),
    expectedRules: [],
  },
  {
    name: "最初の事業所の作成と招待の受諾は事業所の画面の操作ではないので、PageOperations を読まずに送れる",
    path: "web/src/membership/unrelated-request-probe.ts",
    source: companyOperationSource(
      "export const sent = [client.company.create({}), client.invitation.accept({})];",
    ),
    expectedRules: [],
  },
  ...[
    "client.mfa.enroll().pipe(Effect.uninterruptible, Effect.asVoid)",
    "Effect.uninterruptible(client.mfa.enroll())",
    "client.mfa.status().pipe(Effect.andThen(passkeyApi.register()), Effect.uninterruptible)",
  ].map((wrapped) => ({
    name: `認証手段を変える要求は、Effect.uninterruptible で包めば書ける: ${wrapped}`,
    path: "web/src/mfa/uninterruptible-change-probe.ts",
    source: securityChangeSource(wrapped),
    expectedRules: [],
  })),
  {
    name: "画面は dialogView で確認の dialog を自分で書けない",
    path: "web/src/passkey/passkey-settings.ts",
    source: 'import { dialogView } from "../shared/ui/dialog-view";\nexport { dialogView };',
    expectedRules: [LOW_LEVEL_DIALOG_VIEW],
  },
  {
    name: "段階を持つ MFA の有効化は dialogView を使える",
    path: "web/src/mfa/mfa-enrollment.ts",
    source: 'import { dialogView } from "../shared/ui/dialog-view";\nexport { dialogView };',
    expectedRules: [],
  },
  {
    name: "画面は dialogView と同じ file の dialogFooterView を使える",
    path: "web/src/passkey/passkey-settings.ts",
    source:
      'import { dialogFooterView } from "../shared/ui/dialog-view";\nexport { dialogFooterView };',
    expectedRules: [],
  },
  ...[
    ["web/src/mfa/mfa-enrollment.ts", "foldkit/html"],
    ["web/src/mfa/mfa-disabling.ts", "@foldkit/ui"],
    ["web/src/mfa/copy-result.ts", "./foldkit/copy-result"],
    ["web/src/passkey/passkey-settings.ts", "./foldkit/passkey-settings"],
    ["web/src/account/pages/Security.ts", "./foldkit/Security"],
  ].map(([path = "", source = ""]) => ({
    name: `effect/ui で書いた認証手段の画面は Foldkit も foldkit/ の dir も import できない: ${path} が ${source}`,
    path,
    source: `import { old } from "${source}";\nexport { old };`,
    expectedRules: [NO_FOLDKIT_OUTSIDE_FOLDKIT_DIRS],
  })),
  {
    name: "effect/ui で書いたパスキーの設定も、browser の WebAuthn の API を直に呼べない",
    path: "web/src/passkey/passkey-settings.ts",
    source: "export const created = () => navigator.credentials.create({});",
    expectedRules: ["taimei(webauthn-call-only-in-passkey-webauthn)"],
  },
  {
    name: "page が ShowNotice か NoticeToast を import すると、lint が止める",
    path: "web/src/account/pages/NoticeProbe.ts",
    source:
      'import { NoticeToast, ShowNotice } from "../../shared/ui/toast-view";\nexport { NoticeToast, ShowNotice };',
    expectedRules: [NOTICE_OUTSIDE_APP],
  },
  {
    name: "page が effect/ui/kit の Toaster で直に通知を出すと、lint が止める",
    path: "web/src/account/pages/ToasterProbe.ts",
    source: 'import { Toaster } from "effect/ui/kit";\nexport { Toaster };',
    expectedRules: [NOTICE_OUTSIDE_APP],
  },
  ...['{ key: "a" }', "options"].map((options) => ({
    name: `application は page の契約を onEmit 無しで描けない: ${options}`,
    path: "web/src/app/account/render-without-on-emit.ts",
    source: [
      "declare const SessionsPage: { readonly render: (h: object, options: object) => unknown };",
      "declare const options: object;",
      `export const view = [options, SessionsPage.render({}, ${options})];`,
    ].join("\n"),
    expectedRules: [PAGE_RENDERED_WITHOUT_ON_EMIT],
  })),
  {
    name: "application は page の契約を onEmit を付けて描ける",
    path: "web/src/app/account/render-with-on-emit.ts",
    source: [
      "declare const SessionsPage: { readonly render: (h: object, options: object) => unknown };",
      'export const view = SessionsPage.render({}, { key: "a", onEmit: {} });',
    ].join("\n"),
    expectedRules: [],
  },
  ...["{ props: {} }", "options"].map((options) => ({
    name: `子の component を onEmit 無しで置けない: ${options}`,
    path: "web/src/account/pages/ChildProbe.ts",
    source: [
      'import { MfaDisabling as Child } from "../../mfa/mfa-disabling";',
      "declare const options: object;",
      `export const view = [options, Child({}, ${options})];`,
    ].join("\n"),
    expectedRules: [CHILD_PLACED_WITHOUT_ON_EMIT],
  })),
  {
    name: "子の component は onEmit を付ければ置け、event を出さない子と package の component は onEmit 無しで置ける",
    path: "web/src/account/pages/ChildProbe.ts",
    source: [
      'import { Toaster } from "effect/ui";',
      'import { CopyResult } from "../../mfa/copy-result";',
      'import { MfaDisabling } from "../../mfa/mfa-disabling";',
      "export const view = [",
      "  MfaDisabling({}, { props: {}, onEmit: {} }),",
      "  CopyResult({}, { props: {} }),",
      "  Toaster({}, {}),",
      "];",
    ].join("\n"),
    expectedRules: [],
  },
  {
    name: "page は通知の種類の NoticeTone を import できる",
    path: "web/src/account/pages/NoticeToneProbe.ts",
    source: 'import { NoticeTone } from "../../shared/ui/toast-view";\nexport { NoticeTone };',
    expectedRules: [],
  },
  {
    name: "application は ShowNotice を import できる",
    path: "web/src/app/account/NoticeProbe.ts",
    source: 'import { ShowNotice } from "../../shared/ui/toast-view";\nexport { ShowNotice };',
    expectedRules: [],
  },
  {
    name: "web の file は RouteHref.make で文字列に印を付けられない",
    path: "web/src/app/auth/main.ts",
    source:
      'import { RouteHref } from "../../shared/route-href";\nexport const href = RouteHref.make("/auth");',
    expectedRules: [ROUTE_HREF_BRAND],
  },
  {
    name: "application は page の子に keyedByProps の spread と onEmit の object を渡せる",
    path: "web/src/app/auth/PageChildProbe.ts",
    source:
      'import { AcceptInvitationPage } from "../../invitation/pages/AcceptInvitation";\nimport { keyedByProps } from "../keyed-by-props";\nconst props = { invitationToken: "t", redirectUrl: "/a" };\nexport { keyedByProps, props };\nexport const view = (h: unknown) => AcceptInvitationPage(h, { ...keyedByProps(props), onEmit: { AcceptedInvitation: () => undefined, RequiredSignIn: () => undefined } });',
    expectedRules: [],
  },
  {
    name: "application は page の子の key を keyedByProps の外で書けない",
    path: "web/src/app/auth/PageChildKeyProbe.ts",
    source:
      'import { AcceptInvitationPage } from "../../invitation/pages/AcceptInvitation";\nimport { keyedByProps } from "../keyed-by-props";\nconst props = { invitationToken: "t", redirectUrl: "/a" };\nexport { keyedByProps, props };\nexport const view = (h: unknown) => AcceptInvitationPage(h, { key: "k", props, onEmit: { AcceptedInvitation: () => undefined, RequiredSignIn: () => undefined } });',
    expectedRules: [PAGE_CHILD_NOT_KEYED_BY_PROPS],
  },
  {
    name: "application は page の契約を別の名前の page で埋められない",
    path: "web/src/app/account/swapped-pages.ts",
    source: [
      "declare const SessionsPage: { readonly toLayer: (page: object) => unknown };",
      "declare const Connections: object;",
      "export const layer = SessionsPage.toLayer(Connections);",
    ].join("\n"),
    expectedRules: [PAGE_CONTRACT_FILLED_BY_OTHER_NAME],
  },
  {
    name: "application は namespace で import した page の契約も、別の名前の page で埋められない",
    path: "web/src/app/account/swapped-namespace-pages.ts",
    source: [
      "declare const Contracts: { readonly SessionsPage: { readonly toLayer: (page: object) => unknown } };",
      "declare const Connections: object;",
      "export const layer = Contracts.SessionsPage.toLayer(Connections);",
    ].join("\n"),
    expectedRules: [PAGE_CONTRACT_FILLED_BY_OTHER_NAME],
  },
  {
    name: "application は page の契約を同じ名前の page で埋められる",
    path: "web/src/app/account/paired-pages.ts",
    source: [
      "declare const SessionsPage: { readonly toLayer: (page: object) => unknown };",
      "declare const Sessions: object;",
      "export const layer = SessionsPage.toLayer(Sessions);",
    ].join("\n"),
    expectedRules: [],
  },
  {
    name: "web の試験は globalThis.fetch を自分で差し替えられない",
    path: "web/src/account/__tests__/hand-swapped-fetch.test.ts",
    source: "globalThis.fetch = fetch;",
    expectedRules: ["taimei(global-fetch-swap-only-in-shared-fake)"],
  },
  {
    name: "web の試験は globalThis.fetch を読める",
    path: "web/src/account/__tests__/reading-fetch.test.ts",
    source: "export const current = globalThis.fetch;",
    expectedRules: [],
  },
  {
    name: "application は keyedByProps に重ねて page の子の props を書けない",
    path: "web/src/app/auth/PageChildPropsProbe.ts",
    source:
      'import { AcceptInvitationPage } from "../../invitation/pages/AcceptInvitation";\nimport { keyedByProps } from "../keyed-by-props";\nconst props = { invitationToken: "t", redirectUrl: "/a" };\nexport { keyedByProps, props };\nexport const view = (h: unknown) => AcceptInvitationPage(h, { ...keyedByProps(props), props, onEmit: { AcceptedInvitation: () => undefined, RequiredSignIn: () => undefined } });',
    expectedRules: [PAGE_CHILD_NOT_KEYED_BY_PROPS],
  },
  {
    name: "application は page の子の onEmit を省けない",
    path: "web/src/app/auth/PageChildNoEmitProbe.ts",
    source:
      'import { AcceptInvitationPage } from "../../invitation/pages/AcceptInvitation";\nimport { keyedByProps } from "../keyed-by-props";\nconst props = { invitationToken: "t", redirectUrl: "/a" };\nexport { keyedByProps, props };\nexport const view = (h: unknown) => AcceptInvitationPage(h, { ...keyedByProps(props) });',
    expectedRules: [CHILD_PLACED_WITHOUT_ON_EMIT, PAGE_CHILD_NOT_KEYED_BY_PROPS],
  },
  {
    name: "application は page の子の onEmit を object の外の値で渡せない",
    path: "web/src/app/auth/PageChildEmitFunctionProbe.ts",
    source:
      'import { AcceptInvitationPage } from "../../invitation/pages/AcceptInvitation";\nimport { keyedByProps } from "../keyed-by-props";\nconst props = { invitationToken: "t", redirectUrl: "/a" };\nexport { keyedByProps, props };\nexport const view = (h: unknown) => AcceptInvitationPage(h, { ...keyedByProps(props), onEmit: () => undefined });',
    expectedRules: [PAGE_CHILD_NOT_KEYED_BY_PROPS],
  },
  {
    name: "application は keyedByProps の spread に重ねて page の子の key を書けない",
    path: "web/src/app/auth/PageChildSpreadKeyProbe.ts",
    source:
      'import { AcceptInvitationPage } from "../../invitation/pages/AcceptInvitation";\nimport { keyedByProps } from "../keyed-by-props";\nconst props = { invitationToken: "t", redirectUrl: "/a" };\nexport { keyedByProps, props };\nexport const view = (h: unknown) => AcceptInvitationPage(h, { ...keyedByProps(props), key: "k", onEmit: { AcceptedInvitation: () => undefined, RequiredSignIn: () => undefined } });',
    expectedRules: [PAGE_CHILD_NOT_KEYED_BY_PROPS],
  },
  {
    name: "application は keyedByProps の spread を欠いた page の子を置けない",
    path: "web/src/app/auth/PageChildNoSpreadProbe.ts",
    source:
      'import { AcceptInvitationPage } from "../../invitation/pages/AcceptInvitation";\nimport { keyedByProps } from "../keyed-by-props";\nconst props = { invitationToken: "t", redirectUrl: "/a" };\nexport { keyedByProps, props };\nexport const view = (h: unknown) => AcceptInvitationPage(h, { onEmit: { AcceptedInvitation: () => undefined, RequiredSignIn: () => undefined } });',
    expectedRules: [PAGE_CHILD_NOT_KEYED_BY_PROPS],
  },
  {
    name: "application は keyedByProps 以外の関数の spread で page の子の key と props を渡せない",
    path: "web/src/app/auth/PageChildOtherSpreadProbe.ts",
    source:
      'import { AcceptInvitationPage } from "../../invitation/pages/AcceptInvitation";\nimport { keyedByProps } from "../keyed-by-props";\nconst props = { invitationToken: "t", redirectUrl: "/a" };\nexport { keyedByProps, props };\nconst keyedByToken = (value: typeof props) => ({ key: String(value.invitationToken), props: value });\nexport const view = (h: unknown) => AcceptInvitationPage(h, { ...keyedByToken(props), onEmit: { AcceptedInvitation: () => undefined, RequiredSignIn: () => undefined } });',
    expectedRules: [PAGE_CHILD_NOT_KEYED_BY_PROPS],
  },
  {
    name: "application は keyedByProps の後に 2 つ目の spread で page の子の key を上書きできない",
    path: "web/src/app/auth/PageChildSecondSpreadProbe.ts",
    source:
      'import { AcceptInvitationPage } from "../../invitation/pages/AcceptInvitation";\nimport { keyedByProps } from "../keyed-by-props";\nconst props = { invitationToken: "t", redirectUrl: "/a" };\nexport { keyedByProps, props };\nexport const view = (h: unknown) => AcceptInvitationPage(h, { ...keyedByProps(props), ...{ key: "k" }, onEmit: { AcceptedInvitation: () => undefined, RequiredSignIn: () => undefined } });',
    expectedRules: [PAGE_CHILD_NOT_KEYED_BY_PROPS],
  },
  {
    name: "application は page の子の key を computed の key で書けない",
    path: "web/src/app/auth/PageChildComputedKeyProbe.ts",
    source:
      'import { AcceptInvitationPage } from "../../invitation/pages/AcceptInvitation";\nimport { keyedByProps } from "../keyed-by-props";\nconst props = { invitationToken: "t", redirectUrl: "/a" };\nexport { keyedByProps, props };\nexport const view = (h: unknown) => AcceptInvitationPage(h, { ...keyedByProps(props), ["key"]: "k", onEmit: { AcceptedInvitation: () => undefined, RequiredSignIn: () => undefined } });',
    expectedRules: [PAGE_CHILD_NOT_KEYED_BY_PROPS],
  },
  {
    name: "application は自分で定義した keyedByProps で page の子の key を作れない",
    path: "web/src/app/auth/PageChildLocalHelperProbe.ts",
    source:
      'import { AcceptInvitationPage } from "../../invitation/pages/AcceptInvitation";\nconst props = { invitationToken: "t", redirectUrl: "/a" };\nconst keyedByProps = (value: typeof props) => ({ key: "k", props: value });\nexport const view = (h: unknown) => AcceptInvitationPage(h, { ...keyedByProps(props), onEmit: { AcceptedInvitation: () => undefined, RequiredSignIn: () => undefined } });',
    expectedRules: [PAGE_CHILD_NOT_KEYED_BY_PROPS],
  },
  {
    name: "application は別名で import した page の子も keyedByProps で置く",
    path: "web/src/app/auth/PageChildAliasProbe.ts",
    source:
      'import { AcceptInvitationPage as Accept } from "../../invitation/pages/AcceptInvitation";\nimport { keyedByProps } from "../keyed-by-props";\nexport { keyedByProps };\nexport const view = (h: unknown) => Accept(h, { key: "k", onEmit: { AcceptedInvitation: () => undefined, RequiredSignIn: () => undefined } });',
    expectedRules: [PAGE_CHILD_NOT_KEYED_BY_PROPS],
  },
  {
    name: "application は page の module を namespace で import できない",
    path: "web/src/app/auth/PageNamespaceProbe.ts",
    source:
      'import * as Accept from "../../invitation/pages/AcceptInvitation";\nexport const page = Accept;',
    expectedRules: [PAGE_CHILD_NOT_KEYED_BY_PROPS],
  },
  {
    name: "application は keyedByProps と onEmit のほかに page の子へ property を足せない",
    path: "web/src/app/auth/PageChildExtraPropertyProbe.ts",
    source:
      'import { AcceptInvitationPage } from "../../invitation/pages/AcceptInvitation";\nimport { keyedByProps } from "../keyed-by-props";\nconst props = { invitationToken: "t", redirectUrl: "/a" };\nexport { keyedByProps, props };\nexport const view = (h: unknown) => AcceptInvitationPage(h, { ...keyedByProps(props), onEmit: { AcceptedInvitation: () => undefined, RequiredSignIn: () => undefined }, extra: true });',
    expectedRules: [PAGE_CHILD_NOT_KEYED_BY_PROPS],
  },
  {
    name: "application は app/keyed-by-props 以外の module の keyedByProps で page の子の key を作れない",
    path: "web/src/app/auth/PageChildOtherModuleProbe.ts",
    source:
      'import { AcceptInvitationPage } from "../../invitation/pages/AcceptInvitation";\nimport { keyedByProps } from "./keyed-by-props";\nconst props = { invitationToken: "t", redirectUrl: "/a" };\nexport const view = (h: unknown) => AcceptInvitationPage(h, { ...keyedByProps(props), onEmit: { AcceptedInvitation: () => undefined, RequiredSignIn: () => undefined } });',
    expectedRules: [PAGE_CHILD_NOT_KEYED_BY_PROPS],
  },
  {
    name: "pages の module の Page で終わらない関数 (view 関数) の呼び出しは対象にしない",
    path: "web/src/app/auth/PageViewFunctionProbe.ts",
    source:
      'import { authErrorView } from "../../auth/pages/AuthError";\nexport const view = (h: unknown) => authErrorView(h, undefined);',
    expectedRules: [],
  },
  {
    name: "page は anchor に rel を .attr で書けない",
    path: "web/src/auth/pages/RelAttrProbe.ts",
    source:
      'export const link = (h: { a: { attr: (name: string, value: string) => unknown } }) => h.a.attr("rel", "external");',
    expectedRules: [REL_OUTSIDE_EXTERNAL_LINK_VIEW],
  },
  {
    name: "page は anchor に rel を .attrs の object で書けない",
    path: "web/src/auth/pages/RelAttrsProbe.ts",
    source:
      'export const link = (h: { a: { attrs: (attributes: object) => unknown } }) => h.a.attrs({ rel: "external" });',
    expectedRules: [REL_OUTSIDE_EXTERNAL_LINK_VIEW],
  },
  {
    name: "page は anchor に rel を .attrs の省略形の property でも書けない",
    path: "web/src/auth/pages/RelShorthandProbe.ts",
    source:
      "export const link = (h: { a: { attrs: (attributes: object) => unknown } }, rel: string) => h.a.attrs({ rel });",
    expectedRules: [REL_OUTSIDE_EXTERNAL_LINK_VIEW],
  },
  {
    name: "page は class など rel 以外の attribute は書ける",
    path: "web/src/auth/pages/ClassAttrProbe.ts",
    source:
      'export const link = (h: { a: { attr: (name: string, value: string) => unknown } }) => h.a.attr("class", "link");',
    expectedRules: [],
  },
  {
    name: "externalLinkView は rel と、route の href でない href を書ける",
    path: "web/src/shared/ui/external-link-view.ts",
    source:
      'export const link = (h: { a: { attrs: (attributes: object) => unknown } }, href: string) => h.a.attrs({ href, rel: "external" });',
    expectedRules: [],
  },
  {
    name: "page は anchor の href に文字列を .attr で渡せない",
    path: "web/src/auth/pages/HrefLiteralProbe.ts",
    source:
      'export const link = (h: { a: { attr: (name: string, value: string) => unknown } }) => h.a.attr("href", "/account");',
    expectedRules: [HREF_NOT_FROM_ROUTE],
  },
  {
    name: "page は anchor の href に変数を .attrs の object で渡せない",
    path: "web/src/auth/pages/HrefVariableProbe.ts",
    source:
      "export const link = (h: { a: { attrs: (attributes: object) => unknown } }, redirectUrl: string) => h.a.attrs({ href: redirectUrl });",
    expectedRules: [HREF_NOT_FROM_ROUTE],
  },
  {
    name: "page は大文字の属性名でも、route で作らない href と rel を書けない",
    path: "web/src/auth/pages/UpperCaseAttributeProbe.ts",
    source:
      'export const link = (h: { a: { attr: (name: string, value: string) => { attr: (name: string, value: string) => unknown } } }) => h.a.attr("HREF", "/account").attr("Rel", "external");',
    expectedRules: [HREF_NOT_FROM_ROUTE, REL_OUTSIDE_EXTERNAL_LINK_VIEW],
  },
  {
    name: "page は anchor の href に route の href(...) の呼び出しを渡せる",
    path: "web/src/auth/pages/HrefFromRouteProbe.ts",
    source:
      'declare const AuthRoute: { readonly SignIn: { readonly href: (arguments_: object) => string } };\nexport const link = (h: { a: { attr: (name: string, value: string) => unknown } }) => h.a.attr("href", AuthRoute.SignIn.href({}));',
    expectedRules: [],
  },
  {
    name: "application の entry は、読み上げを切らない BrowserRouter.layer を渡せない",
    path: "web/src/app/auth/entry.ts",
    source:
      "declare const BrowserRouter: { layer: (options: object) => unknown };\ndeclare const AUTH_ROUTER: object;\nexport const router = BrowserRouter.layer({ ...AUTH_ROUTER });",
    expectedRules: [BROWSER_ROUTER_ANNOUNCING],
  },
  {
    name: "application の entry は、announce: false の BrowserRouter.layer を渡せる",
    path: "web/src/app/auth/entry.ts",
    source:
      "declare const BrowserRouter: { layer: (options: object) => unknown };\ndeclare const AUTH_ROUTER: object;\nexport const router = BrowserRouter.layer({ ...AUTH_ROUTER, announce: false });",
    expectedRules: [],
  },
  {
    name: "application の entry は、BrowserRouter.layer に routes を直に書けない",
    path: "web/src/app/auth/entry.ts",
    source:
      "declare const BrowserRouter: { layer: (options: object) => unknown };\ndeclare const AuthRoute: object;\nexport const router = BrowserRouter.layer({ routes: AuthRoute, announce: false });",
    expectedRules: [ROUTER_OWN_ROUTES],
  },
  {
    name: "application の entry は、BrowserRouter.layerHash に routes を直に書けない",
    path: "web/src/app/auth/entry.ts",
    source:
      "declare const BrowserRouter: { layerHash: (options: object) => unknown };\ndeclare const AuthRoute: object;\nexport const router = BrowserRouter.layerHash({ routes: AuthRoute, announce: false });",
    expectedRules: [ROUTER_OWN_ROUTES],
  },
  {
    name: "application の file は、Router.make に routes を直に書けない",
    path: "web/src/app/auth/RouterMakeProbe.ts",
    source:
      "declare const Router: { make: (options: object) => unknown };\ndeclare const AuthRoute: object;\ndeclare const history: object;\nexport const router = Router.make({ routes: AuthRoute, history });",
    expectedRules: [ROUTER_OWN_ROUTES],
  },
  {
    name: "application の試験は、Router.memory に routes を直に書けない",
    path: "web/src/app/__tests__/RouterMemoryProbe.ts",
    source:
      "declare const Router: { memory: (options: object) => unknown };\ndeclare const AuthRoute: object;\nexport const router = Router.memory({ routes: AuthRoute });",
    expectedRules: [ROUTER_OWN_ROUTES],
  },
  {
    name: "application の route.ts は、Router の option を routerKeepingTypedUrl を通さずに書けない",
    path: "web/src/app/account/route.ts",
    source:
      "declare const AccountRoute: object;\nexport const ACCOUNT_ROUTER = { routes: AccountRoute, restore: false, focus: false };",
    expectedRules: [ROUTER_OWN_ROUTES],
  },
  {
    name: "application の entry は、AUTH_ROUTER を spread した BrowserRouter.layer を渡せる",
    path: "web/src/app/auth/entry.ts",
    source:
      "declare const BrowserRouter: { layer: (options: object) => unknown };\ndeclare const AUTH_ROUTER: object;\nexport const router = BrowserRouter.layer({ ...AUTH_ROUTER, announce: false });",
    expectedRules: [],
  },
  {
    name: "web/non-production は、BrowserRouter.layer に routes を直に書ける",
    path: "web/non-production/main.ts",
    source:
      "declare const BrowserRouter: { layer: (options: object) => unknown };\ndeclare const routes: object;\nexport const router = BrowserRouter.layer({ routes, announce: false });",
    expectedRules: [],
  },
  {
    name: "page は公開中の機能を読む Command を出せない",
    path: "web/src/auth/pages/ReleasedFeaturesProbe.ts",
    source:
      'import { LoadReleasedFeatures } from "../../shared/released-features";\nexport const load = () => LoadReleasedFeatures.make();',
    expectedRules: [RELEASED_FEATURES_LOADED_OUTSIDE_ROOT],
  },
  {
    name: "application の root は公開中の機能を読む Command を出せる",
    path: "web/src/app/auth/main.ts",
    source:
      'import { LoadReleasedFeatures } from "../../shared/released-features";\nexport const load = () => LoadReleasedFeatures.make();',
    expectedRules: [],
  },
  {
    name: "foldkit/ に移した application の root も公開中の機能を読む Command を出せる",
    path: "web/src/app/account/foldkit/main.ts",
    source:
      'import { LoadReleasedFeatures } from "../../../shared/foldkit/released-features";\nexport const load = () => LoadReleasedFeatures();',
    expectedRules: [],
  },
  {
    name: "page は shared/ui の buttonLinkView を import できない",
    path: "web/src/auth/pages/ButtonLinkProbe.ts",
    source:
      'import { buttonLinkView } from "../../shared/ui/button-view";\nexport const link = buttonLinkView;',
    expectedRules: [HREF_NOT_FROM_ROUTE],
  },
  {
    name: "page は shared/ui の button-view から buttonView は import できる",
    path: "web/src/auth/pages/ButtonProbe.ts",
    source:
      'import { buttonView } from "../../shared/ui/button-view";\nexport const button = buttonView;',
    expectedRules: [],
  },
  {
    name: "shared/ui の部品は buttonLinkView を import できる",
    path: "web/src/shared/ui/ButtonLinkUserProbe.ts",
    source: 'import { buttonLinkView } from "./button-view";\nexport const link = buttonLinkView;',
    expectedRules: [],
  },
  {
    name: "本番以外の shell は buttonLinkView を import できる",
    path: "web/non-production/ButtonLinkProbe.ts",
    source:
      'import { buttonLinkView } from "../src/shared/ui/button-view";\nexport const link = buttonLinkView;',
    expectedRules: [],
  },
  {
    name: "effect/ui の Router.Load で document を離れる遷移は、leave-spa.ts の外に書けない",
    path: "web/src/app/auth/RouterLoadProbe.ts",
    source: 'import { Router } from "effect/ui";\nexport const leave = Router.Load;',
    expectedRules: [LEAVE_SPA_OUTSIDE_LEAVE_SPA],
  },
  {
    name: "/auth の application の直下の file は Foldkit を import できない",
    path: "web/src/app/auth/FoldkitProbe.ts",
    source: 'import { Command } from "foldkit"; export { Command };',
    expectedRules: [NO_FOLDKIT_IN_AUTH_SCREENS, NO_FOLDKIT_OUTSIDE_FOLDKIT_DIRS],
  },
  {
    name: "app の直下の file は Foldkit を import できない",
    path: "web/src/app/FoldkitProbe.ts",
    source: 'import { Command } from "foldkit"; export { Command };',
    expectedRules: [NO_FOLDKIT_OUTSIDE_FOLDKIT_DIRS],
  },
  {
    name: "auth の直下の file は Foldkit を import できない",
    path: "web/src/auth/FoldkitProbe.ts",
    source: 'import type { Html } from "foldkit/html"; export type H = Html;',
    expectedRules: [NO_FOLDKIT_IN_AUTH_SCREENS, NO_FOLDKIT_OUTSIDE_FOLDKIT_DIRS],
  },
  {
    name: "auth の page の直下の file は Foldkit を import できない",
    path: "web/src/auth/pages/FoldkitProbe.ts",
    source: 'import type { Html } from "foldkit/html"; export type H = Html;',
    expectedRules: [NO_FOLDKIT_IN_AUTH_SCREENS, NO_FOLDKIT_OUTSIDE_FOLDKIT_DIRS],
  },
  {
    name: "invitation の page の直下の file は Foldkit を import できない",
    path: "web/src/invitation/pages/FoldkitProbe.ts",
    source: 'import type { Html } from "foldkit/html"; export type H = Html;',
    expectedRules: [NO_FOLDKIT_IN_AUTH_SCREENS, NO_FOLDKIT_OUTSIDE_FOLDKIT_DIRS],
  },
  {
    name: "mfa の page の直下の file は Foldkit を import できない",
    path: "web/src/mfa/pages/FoldkitProbe.ts",
    source: 'import type { Html } from "foldkit/html"; export type H = Html;',
    expectedRules: [NO_FOLDKIT_IN_AUTH_SCREENS, NO_FOLDKIT_OUTSIDE_FOLDKIT_DIRS],
  },
  {
    name: "事業所の登録の page は foldkit/ の dir を import できない",
    path: "web/src/company/pages/SignUpCompany.ts",
    source: 'import { focusField } from "../../shared/foldkit/focus-field"; export { focusField };',
    expectedRules: [NO_FOLDKIT_IN_AUTH_SCREENS, NO_FOLDKIT_OUTSIDE_FOLDKIT_DIRS],
  },
  {
    name: "パスキーのログインの module は Foldkit を import できない",
    path: "web/src/passkey/passkey-sign-in.ts",
    source: 'import { defineTaggedUnion } from "foldkit/schema"; export { defineTaggedUnion };',
    expectedRules: [NO_FOLDKIT_IN_AUTH_SCREENS, NO_FOLDKIT_OUTSIDE_FOLDKIT_DIRS],
  },
  {
    name: "company の page の foldkit/ の下のうち、事業所の登録の外の file は、/account の旧い形として Foldkit を import できる",
    path: "web/src/company/pages/foldkit/FoldkitProbe.ts",
    source: 'import type { Html } from "foldkit/html"; export type H = Html;',
    expectedRules: [],
  },
  {
    name: "passkey の foldkit/ の下のうち、パスキーのログインの外の file は、/account の旧い形として Foldkit を import できる",
    path: "web/src/passkey/foldkit/passkey-settings.ts",
    source: 'import type { Html } from "foldkit/html"; export type H = Html;',
    expectedRules: [],
  },
  {
    name: "main.ts は Foldkit を import できない",
    path: "web/src/main.ts",
    source: 'import { Runtime } from "foldkit"; export { Runtime };',
    expectedRules: [NO_FOLDKIT_OUTSIDE_FOLDKIT_DIRS],
  },
  {
    name: "/account の domain の foldkit/ の外の file は Foldkit を import できない",
    path: "web/src/account/pages/Profile.ts",
    source: 'import type { Html } from "foldkit/html"; export type H = Html;',
    expectedRules: [NO_FOLDKIT_OUTSIDE_FOLDKIT_DIRS],
  },
  {
    name: "Foldkit の Story を import する試験は、__tests__/foldkit/ の外に置けない",
    path: "web/src/account/__tests__/Probe.story.test.ts",
    source: 'import * as Story from "foldkit/story"; export { Story };',
    expectedRules: ["taimei(foldkit-story-scene-tests-in-foldkit-dirs)"],
  },
  {
    name: "Foldkit の Scene を import する試験は、__tests__/foldkit/ の外に置けない",
    path: "web/src/app/__tests__/Probe.scene.test.ts",
    source: 'import * as Scene from "foldkit/scene"; export { Scene };',
    expectedRules: ["taimei(foldkit-story-scene-tests-in-foldkit-dirs)"],
  },
  {
    name: "foldkit の Story と Scene を名前で import する試験も、__tests__/foldkit/ の外に置けない",
    path: "web/src/account/__tests__/Probe.story.test.ts",
    source: 'import { Scene, Story } from "foldkit"; export { Scene, Story };',
    expectedRules: ["taimei(foldkit-story-scene-tests-in-foldkit-dirs)"],
  },
  {
    name: "foldkit/test を import する試験も、__tests__/foldkit/ の外に置けない",
    path: "web/src/account/__tests__/Probe.test.ts",
    source: 'import * as FoldkitTest from "foldkit/test"; export { FoldkitTest };',
    expectedRules: ["taimei(foldkit-story-scene-tests-in-foldkit-dirs)"],
  },
  {
    name: "Foldkit の Story・Scene を import する試験は、__tests__/foldkit/ の下に置ける",
    path: "web/src/account/__tests__/foldkit/Probe.story.test.ts",
    source:
      'import * as Story from "foldkit/story"; import * as Scene from "foldkit/scene"; export { Scene, Story };',
    expectedRules: [],
  },
  {
    name: "main.ts は foldkit/ に移した /account の旧い entry を import() でも読めない",
    path: "web/src/main.ts",
    source: 'export const start = () => import("./app/account/foldkit/entry");',
    expectedRules: [NO_FOLDKIT_OUTSIDE_FOLDKIT_DIRS],
  },
  {
    name: "invitation の page の直下の file は @foldkit の package を import できない",
    path: "web/src/invitation/pages/FoldkitProbe.ts",
    source: 'import { Button } from "@foldkit/ui"; export { Button };',
    expectedRules: [NO_FOLDKIT_IN_AUTH_SCREENS, NO_FOLDKIT_OUTSIDE_FOLDKIT_DIRS],
  },
  {
    name: "invitation の page の直下の file は foldkit/ の dir の旧い page を import できない",
    path: "web/src/invitation/pages/FoldkitProbe.ts",
    source: 'import { init } from "./foldkit/AcceptInvitation"; export { init };',
    expectedRules: [NO_FOLDKIT_IN_AUTH_SCREENS, NO_FOLDKIT_OUTSIDE_FOLDKIT_DIRS],
  },
  {
    name: "invitation の page の直下の file は、別の domain の foldkit/ の dir の file も import できない",
    path: "web/src/invitation/pages/FoldkitProbe.ts",
    source:
      'import { fullScreenStatusView } from "../../shared/foldkit/ui/icon-view"; export { fullScreenStatusView };',
    expectedRules: [NO_FOLDKIT_IN_AUTH_SCREENS, NO_FOLDKIT_OUTSIDE_FOLDKIT_DIRS],
  },
  {
    name: "invitation の foldkit/ の下にも、Foldkit を import する旧い page を戻せない",
    path: "web/src/invitation/pages/foldkit/FoldkitProbe.ts",
    source: 'import type { Html } from "foldkit/html"; export type H = Html;',
    expectedRules: [NO_FOLDKIT_IN_AUTH_SCREENS],
  },
  {
    name: "auth の foldkit/ の下にも、Foldkit を import する旧い file を戻せない",
    path: "web/src/auth/foldkit/FoldkitProbe.ts",
    source: 'import type { Html } from "foldkit/html"; export type H = Html;',
    expectedRules: [NO_FOLDKIT_IN_AUTH_SCREENS],
  },
  {
    name: "company の page の foldkit/ の下にも、Foldkit を import する旧い page を戻せない",
    path: "web/src/company/pages/foldkit/SignUpCompany.ts",
    source: 'import type { Html } from "foldkit/html"; export type H = Html;',
    expectedRules: [NO_FOLDKIT_IN_AUTH_SCREENS],
  },
  {
    name: "mfa の page の foldkit/ の下にも、Foldkit を import する旧い page を戻せない",
    path: "web/src/mfa/pages/foldkit/MfaChallenge.ts",
    source: 'import type { Html } from "foldkit/html"; export type H = Html;',
    expectedRules: [NO_FOLDKIT_IN_AUTH_SCREENS],
  },
  {
    name: "/auth の application の foldkit/ の下にも、Foldkit を import する旧い application を戻せない",
    path: "web/src/app/auth/foldkit/main.ts",
    source: 'import type { Html } from "foldkit/html"; export type H = Html;',
    expectedRules: [NO_FOLDKIT_IN_AUTH_SCREENS],
  },
  {
    name: "passkey の foldkit/ の下にも、Foldkit を import する旧い module を戻せない",
    path: "web/src/passkey/foldkit/passkey-sign-in.ts",
    source: 'import type { Html } from "foldkit/html"; export type H = Html;',
    expectedRules: [NO_FOLDKIT_IN_AUTH_SCREENS],
  },
  {
    name: "/account が使う auth/pages/foldkit/AuthError.ts は Foldkit を import できる",
    path: "web/src/auth/pages/foldkit/AuthError.ts",
    source: 'import type { Html } from "foldkit/html"; export type H = Html;',
    expectedRules: [],
  },
  {
    name: "/auth の画面の試験も Foldkit を import できない",
    path: "web/src/auth/__tests__/foldkit/Probe.scene.test.ts",
    source: 'import { scene } from "foldkit/scene"; export { scene };',
    expectedRules: [NO_FOLDKIT_IN_AUTH_SCREENS],
  },
  {
    name: "/auth の application の entry は Effect.runFork で Layer を launch できる",
    path: "web/src/app/auth/entry.ts",
    source:
      'import { Effect, Layer } from "effect"; Layer.launch(Layer.empty).pipe(Effect.runFork);',
    expectedRules: [],
  },
  {
    name: "/auth の application の entry の外では Effect.runFork を書けない",
    path: "web/src/app/auth/EffectRunProbe.ts",
    source:
      'import { Effect, Layer } from "effect"; Layer.launch(Layer.empty).pipe(Effect.runFork);',
    expectedRules: [EFFECT_RUN_IN_WEB],
  },
  {
    name: "shared/released-features.ts は公開中の機能の API を呼べる",
    path: "web/src/shared/released-features.ts",
    source:
      "export const load = (client: { releasedFeatures: { get: () => unknown } }) => client.releasedFeatures.get();",
    expectedRules: [],
  },
  {
    name: "shared の新しい部品は Foldkit を import できない",
    path: "web/src/shared/ui/form-view.ts",
    source: 'import type { Html } from "foldkit/html"; export type H = Html;',
    expectedRules: [NO_FOLDKIT_OUTSIDE_FOLDKIT_DIRS],
  },
  ...[
    "toast-view",
    "select-view",
    "file-input-view",
    "setting-row-view",
    "icon-view",
    "button-view",
  ].flatMap((file): Case[] => [
    {
      name: `shared/ui/${file}.ts は Foldkit を import できない`,
      path: `web/src/shared/ui/${file}.ts`,
      source: 'import type { Html } from "foldkit/html"; export type H = Html;',
      expectedRules: [NO_FOLDKIT_OUTSIDE_FOLDKIT_DIRS],
    },
    {
      name: `shared/ui/${file}.ts は @foldkit/ui を import できない`,
      path: `web/src/shared/ui/${file}.ts`,
      source: 'import { Toast } from "@foldkit/ui"; export { Toast };',
      expectedRules: [NO_FOLDKIT_OUTSIDE_FOLDKIT_DIRS],
    },
    {
      name: `shared/ui/${file}.ts は ../foldkit/ui/ の旧い形を import できない`,
      path: `web/src/shared/ui/${file}.ts`,
      source: `import { x } from "../foldkit/ui/${file}"; export { x };`,
      expectedRules: [NO_FOLDKIT_OUTSIDE_FOLDKIT_DIRS],
    },
  ]),
  {
    name: "shared/submission.ts は ./foldkit/submission の旧い形を import できない",
    path: "web/src/shared/submission.ts",
    source: 'import { Submission } from "./foldkit/submission"; export { Submission };',
    expectedRules: [NO_FOLDKIT_OUTSIDE_FOLDKIT_DIRS],
  },
  {
    name: "shared の試験は、旧い形と比べるために ../foldkit/ の旧い形を import できる",
    path: "web/src/shared/__tests__/toast-view.scene.test.ts",
    source: 'import { x } from "../foldkit/ui/toast-view"; export { x };',
    expectedRules: [],
  },
  {
    name: "shared の直下の新しい file も Foldkit を import できない",
    path: "web/src/shared/focus-field.ts",
    source: 'import { Dom } from "foldkit"; export { Dom };',
    expectedRules: [NO_FOLDKIT_OUTSIDE_FOLDKIT_DIRS],
  },
  {
    name: "/auth の route は Foldkit を import できない",
    path: "web/src/app/auth/route.ts",
    source: 'import { literal } from "foldkit/route"; export { literal };',
    expectedRules: [NO_FOLDKIT_IN_AUTH_SCREENS, NO_FOLDKIT_OUTSIDE_FOLDKIT_DIRS],
  },
  {
    name: "まだ書き直していない /account の route は Foldkit を import できる",
    path: "web/src/app/account/foldkit/route.ts",
    source: 'import { literal } from "foldkit/route"; export { literal };',
    expectedRules: [],
  },
  {
    name: "form の部品の file は h.form を書ける",
    path: "web/src/shared/foldkit/ui/form-view.ts",
    source:
      'import type { HtmlBuilder } from "foldkit/html";\nexport const view = <M>(h: HtmlBuilder<M>) => h.form([], ["x"]);',
    expectedRules: [],
  },
  {
    name: "メールの template は Google Fonts を @import できない",
    path: "src/email/font-probe.ts",
    source:
      "export const style = `@import url('https://fonts.googleapis.com/css2?family=Noto+Sans+JP');`;",
    expectedRules: [EXTERNAL_FONT],
  },
  {
    name: "infra の定義は stage の名前と比べて分岐できない",
    path: "infra/stage-branch-probe.ts",
    source: 'export const isStaging = (stage: string) => stage === "staging";',
    expectedRules: [STAGE_NAME_BRANCH],
  },
  {
    name: "infra の stage の表は stage の名前を持てる",
    path: "infra/stages.ts",
    source: 'export const STAGES = { production: { APP_ENV: "production" } } as const;',
    expectedRules: [],
  },
  {
    name: "web の build 設定は content の glob を CWD からの相対の文字列で書けない",
    path: "web/tailwind.config.ts",
    source: 'export default { content: ["./index.html", "src/**/*.ts"] };',
    expectedRules: [WEB_BUILD_CONFIG_PATH],
  },
  {
    name: "web の build 設定は import.meta.url から求めた dir に path.join した path と alias の名前を書ける",
    path: "web/non-production/vite.config.ts",
    source:
      'import path from "node:path";\nimport { fileURLToPath } from "node:url";\nconst dir = path.dirname(fileURLToPath(import.meta.url));\nexport default { content: [path.join(dir, "src/**/*.ts")], alias: [{ find: "@core/redirect-hosts", replacement: path.join(dir, "x.ts") }] };',
    expectedRules: [],
  },
  {
    name: "画面の code は Google Fonts の font を読めない",
    path: "web/src/shared/font-probe.ts",
    source: 'export const href = "https://fonts.googleapis.com/css2?family=Inter";',
    expectedRules: [EXTERNAL_FONT],
  },
  {
    name: "本番以外の shell は Google Fonts の stylesheet を読めない",
    path: "testing/font-probe.ts",
    source:
      'export const link = "<link rel=\\"preconnect\\" href=\\"https://fonts.gstatic.com\\" />";',
    expectedRules: [EXTERNAL_FONT],
  },
  {
    name: "要求の番号を来訪番号と組にせず Schema に書けない。page を作り直した後に前の page の応答を受ける",
    path: "web/src/company/request-number-probe.ts",
    source:
      'import { Schema } from "effect";\nexport const Fields = { requestNumber: Schema.Int };',
    expectedRules: [PAGE_REQUEST],
  },
  {
    name: "要求の番号を直接読んで応答を照合できない",
    path: "web/src/company/request-number-read-probe.ts",
    source:
      "export const isCurrent = (model: { requestNumber: number }, requestNumber: number) => model.requestNumber === requestNumber;",
    expectedRules: [PAGE_REQUEST],
  },
  {
    name: "応答の要求の番号を分割代入で取り出して照合できない",
    path: "web/src/company/request-number-destructure-probe.ts",
    source:
      "export const isCurrent = (current: number, { requestNumber }: { requestNumber: number }) => requestNumber === current;",
    expectedRules: [PAGE_REQUEST],
  },
  {
    name: "要求の番号の初期値と進め方を手で書けない。進めずに次の要求を送ると、前の要求の応答を受ける",
    path: "web/src/company/request-number-init-probe.ts",
    source: "export const init = (visit: number) => ({ visit, requestNumber: 0 });",
    expectedRules: [PAGE_REQUEST],
  },
  {
    name: "読み直し中の件数を直接読んで、読み直し中かどうかを別の式で決められない",
    path: "web/src/company/pages/refresh-pending-probe.ts",
    source:
      "export const isRefreshing = (model: { pendingRefreshCount: number }) => model.pendingRefreshCount > 0;",
    expectedRules: [REFRESH_PENDING_COUNT],
  },
  {
    name: "読み直し中の件数は account/foldkit/current-company.ts で読める",
    path: "web/src/account/foldkit/current-company.ts",
    source:
      "export const isRefreshing = (model: { pendingRefreshCount: number }) => model.pendingRefreshCount > 0;",
    expectedRules: [],
  },
  {
    name: "読み直し中の件数は account/current-company.ts で読める",
    path: "web/src/account/current-company.ts",
    source:
      "export const isRefreshing = (model: { pendingRefreshCount: number }) => model.pendingRefreshCount > 0;",
    expectedRules: [],
  },
  {
    name: "application は現在の事業所の変換の結果から company だけを読めない (Command と結果が落ちる)",
    path: "web/src/app/account/current-company-transition-probe-1.ts",
    source:
      'import { switchTo } from "../../account/current-company";\nexport const next = (c: never) => switchTo(c, "company-a").company;',
    expectedRules: [CURRENT_COMPANY_TRANSITION],
  },
  {
    name: "application は現在の事業所の変換を変数に置いてから stepped に渡せない",
    path: "web/src/app/account/current-company-transition-probe-2.ts",
    source:
      'import { refresh, stepped } from "../../account/current-company";\nexport const next = (c: never, texts: never, config: never) => { const t = refresh(c, texts); return stepped(t, config); };',
    expectedRules: [CURRENT_COMPANY_TRANSITION],
  },
  {
    name: "application は名前を変えて import した現在の事業所の変換も、stepped の外で呼べない",
    path: "web/src/app/account/current-company-transition-probe-3.ts",
    source:
      'import { update as updateCompany } from "../../account/current-company";\nexport const next = (c: never, m: never) => updateCompany(c, m).maybeOutcome;',
    expectedRules: [CURRENT_COMPANY_TRANSITION],
  },
  {
    name: "application は現在の事業所の module を namespace で読めない (変換の呼び出しを追えない)",
    path: "web/src/app/account/current-company-transition-probe-4.ts",
    source:
      'import * as CurrentCompany from "../../account/current-company";\nexport const company = CurrentCompany;',
    expectedRules: [CURRENT_COMPANY_TRANSITION],
  },
  {
    name: "application は現在の事業所の変換を stepped の第 1 引数の外に置けない",
    path: "web/src/app/account/current-company-transition-probe-5.ts",
    source:
      'import { stepped, switchTo } from "../../account/current-company";\nexport const next = (c: never, t: never) => stepped(t, switchTo(c, "company-a"));',
    expectedRules: [CURRENT_COMPANY_TRANSITION],
  },
  {
    name: "現在の事業所の module を re-export して、変換を stepped の外へ渡せない",
    path: "web/src/app/account/current-company-transition-probe-6.ts",
    source: 'export { switchTo, stepped } from "../../account/current-company";',
    expectedRules: [CURRENT_COMPANY_TRANSITION],
  },
  {
    name: "現在の事業所の module を export * で渡せない",
    path: "web/src/app/account/current-company-transition-probe-7.ts",
    source: 'export * from "../../account/current-company";',
    expectedRules: [CURRENT_COMPANY_TRANSITION],
  },
  {
    name: "現在の事業所の module を型だけの namespace で読める (変換を呼べない)",
    path: "web/src/app/account/current-company-transition-probe-8.ts",
    source:
      'import type * as CurrentCompany from "../../account/current-company";\nexport type Company = CurrentCompany.CurrentCompanyModel;',
    expectedRules: [],
  },
  {
    name: "application は現在の事業所の変換を呼ばずに値として持ち出せない",
    path: "web/src/app/account/current-company-transition-probe-9.ts",
    source:
      'import { switchTo } from "../../account/current-company";\nconst move = switchTo;\nexport const next = (c: never) => move(c, "company-a").company;',
    expectedRules: [CURRENT_COMPANY_TRANSITION],
  },
  {
    name: "application は現在の事業所の変換を stepped の第 1 引数に直に渡せる",
    path: "web/src/app/account/current-company-transition-probe-10.ts",
    source:
      'import { stepped, switchTo } from "../../account/current-company";\nexport const next = (c: never, config: never) => stepped(switchTo(c, "company-a"), config);',
    expectedRules: [],
  },
  {
    name: "旧い形の switchTo は、現在の事業所の変換の行では止めない (Foldkit の行だけが止める)",
    path: "web/src/app/account/current-company-transition-probe-11.ts",
    source:
      'import { switchTo } from "../../account/foldkit/current-company";\nexport const next = (c: never) => switchTo(c, "company-a");',
    expectedRules: [NO_FOLDKIT_OUTSIDE_FOLDKIT_DIRS],
  },
  ...["current-company", "account-page-header-view"].flatMap((file): Case[] => [
    {
      name: `account/${file}.ts は Foldkit を import できない`,
      path: `web/src/account/${file}.ts`,
      source: 'import type { Html } from "foldkit/html"; export type H = Html;',
      expectedRules: [NO_FOLDKIT_OUTSIDE_FOLDKIT_DIRS],
    },
    {
      name: `account/${file}.ts は ./foldkit/${file} の旧い形を import できない`,
      path: `web/src/account/${file}.ts`,
      source: `import { x } from "./foldkit/${file}"; export { x };`,
      expectedRules: [NO_FOLDKIT_OUTSIDE_FOLDKIT_DIRS],
    },
  ]),
  {
    name: "要求の番号を文字列の key で読めない",
    path: "web/src/company/request-number-computed-probe.ts",
    source: 'export const read = (model: { requestNumber: number }) => model["requestNumber"];',
    expectedRules: [PAGE_REQUEST],
  },
  {
    name: "要求の field の組と照合は shared/page-request.ts に置ける",
    path: "web/src/shared/page-request.ts",
    source:
      'import { Schema } from "effect";\nexport const Fields = { visit: Schema.Int, requestNumber: Schema.Int };\nexport const same = (a: { requestNumber: number }, b: { requestNumber: number }) => a.requestNumber === b.requestNumber;',
    expectedRules: [],
  },
  {
    name: "dialog を持つ Submodel は、開いている間の再操作を dialog.isOpen で止められる",
    path: "web/src/company/dialog-open-probe.ts",
    source:
      "export const isOpen = (model: { dialog: { isOpen: boolean } }) => model.dialog.isOpen;",
    expectedRules: [],
  },
  {
    name: "dialog の開閉の resolver の file は、試験のために子の Message を組める",
    path: "web/src/shared/__tests__/foldkit/dialog-resolvers.ts",
    source:
      'import { Animation } from "@foldkit/ui";\nexport const settled = Animation.Message.EndedAnimation({ generation: 1 });',
    expectedRules: [],
  },
  {
    name: "ほかの試験用の file は、production と同じく子の Message を組めない",
    path: "web/src/shared/__tests__/other-support.ts",
    source:
      'import { Animation } from "@foldkit/ui";\nexport const settled = Animation.Message.EndedAnimation({ generation: 1 });',
    expectedRules: [CHILD_MESSAGE_IN_ROOT],
  },
  {
    name: "web の画面は @foldkit/ui の Dialog を直接 import できない",
    path: "web/src/account/pages/foldkit/DialogProbe.ts",
    source: 'import { Dialog } from "@foldkit/ui";\nexport { Dialog };',
    expectedRules: [FOLDKIT_DIALOG],
  },
  {
    name: "house の dialog の file は @foldkit/ui の Dialog を import できる",
    path: "web/src/shared/foldkit/ui/dialog-view.ts",
    source: 'import { Dialog } from "@foldkit/ui";\nexport { Dialog };',
    expectedRules: [],
  },
  {
    name: "web の画面は effect/ui/kit の Dialog を直接 import できない",
    path: "web/src/account/pages/KitDialogProbe.ts",
    source: 'import { Dialog } from "effect/ui/kit";\nexport { Dialog };',
    expectedRules: [KIT_DIALOG],
  },
  {
    name: "web の画面は effect/ui/kit の AlertDialog を直接 import できない",
    path: "web/src/account/pages/KitAlertDialogProbe.ts",
    source: 'import { AlertDialog } from "effect/ui/kit";\nexport { AlertDialog };',
    expectedRules: [KIT_DIALOG],
  },
  {
    name: "shared/ui の dialog の file は effect/ui/kit の Dialog と AlertDialog を import できる",
    path: "web/src/shared/ui/dialog-view.ts",
    source: 'import { AlertDialog, Dialog } from "effect/ui/kit";\nexport { AlertDialog, Dialog };',
    expectedRules: [],
  },
  {
    name: "shared/ui の dialog の file の隣の部品は effect/ui/kit の Dialog を import できない",
    path: "web/src/shared/ui/confirmation-dialog.ts",
    source: 'import { Dialog } from "effect/ui/kit";\nexport { Dialog };',
    expectedRules: [KIT_DIALOG],
  },
  {
    name: "旧い形の dialog の file は effect/ui/kit の Dialog を import できない",
    path: "web/src/shared/foldkit/ui/dialog-view.ts",
    source: 'import { Dialog } from "effect/ui/kit";\nexport { Dialog };',
    expectedRules: [KIT_DIALOG],
  },
  {
    name: "shared/ui の dialog の file は @foldkit/ui の Dialog を import できない",
    path: "web/src/shared/ui/dialog-view.ts",
    source: 'import { Dialog } from "@foldkit/ui";\nexport { Dialog };',
    expectedRules: [FOLDKIT_DIALOG, NO_FOLDKIT_OUTSIDE_FOLDKIT_DIRS],
  },
  {
    name: "house の dialog の file も react は import できない",
    path: "web/src/shared/foldkit/ui/dialog-view.ts",
    source: 'import "react";',
    expectedRules: ["taimei(no-react-in-web)"],
  },
  {
    name: "scripts は依存を install する前に走るので、package を import できない",
    path: "scripts/package-import.ts",
    source: 'import "effect";',
    expectedRules: [SCRIPTS_IMPORT],
  },
  {
    name: "scripts は依存を install する前に走るので、package を import() で読めない",
    path: "scripts/package-dynamic-import.ts",
    source: 'export const loaded = await import("effect");',
    expectedRules: [SCRIPTS_IMPORT],
  },
  {
    name: "scripts は createRequire で package を読めない",
    path: "scripts/package-create-require.ts",
    source:
      'import { createRequire } from "node:module";\nexport const loaded = createRequire(import.meta.url)("effect");',
    expectedRules: [SCRIPTS_IMPORT],
  },
  {
    name: "scripts は import.meta.require で package を読めない",
    path: "scripts/package-meta-require.ts",
    source: 'export const loaded = import.meta.require("effect");',
    expectedRules: [SCRIPTS_IMPORT],
  },
  {
    name: "scripts は node: の組み込みの module を import できる",
    path: "scripts/node-import.ts",
    source: 'import { join } from "node:path";\nexport const joined = join("a", "b");',
    expectedRules: [],
  },
  {
    name: "server は web 専用の依存を import できない",
    path: "src/handlers/web-only.ts",
    source: 'import "foldkit";',
    expectedRules: ["taimei(no-web-only-dependency-in-server)"],
  },
  {
    name: "db は web 専用の依存を import できない",
    path: "db/web-only.ts",
    source: 'import "@foldkit/ui";',
    expectedRules: ["taimei(no-web-only-dependency-in-server)"],
  },
  {
    name: "image の smoke の probe は、consumer と同じく effect/http と effect/http-api を import できる (例外は表の行が持つ)",
    path: "testing/smoke/consumer-api.ts",
    source:
      'import { FetchHttpClient } from "effect/http"; import { HttpApiClient } from "effect/http-api"; export { FetchHttpClient, HttpApiClient };',
    expectedRules: [],
  },
  {
    name: "image の smoke の probe も、effect/http と effect/http-api のほかの subpath は import できない",
    path: "testing/smoke/relay.ts",
    source: 'import "effect/sql";',
    expectedRules: ["taimei(effect-subpath-in-image-smoke-probes-only-http)"],
  },
  {
    name: "testing は effect の subpath を import できない",
    path: "testing/effect-subpath.ts",
    source: 'import "effect/Schema";',
    expectedRules: ["taimei(no-effect-subpath-in-server)"],
  },
  {
    name: "src は drizzle-orm を直接 import できない",
    path: "src/drizzle.ts",
    source: 'import "drizzle-orm";',
    expectedRules: [DB_IMPORT],
  },
  {
    name: "src は @/db/client を直接 import できない",
    path: "src/db-client.ts",
    source: 'import "@/db/client";',
    expectedRules: [DB_IMPORT],
  },
  {
    name: "src は @/db/schema を直接 import できない",
    path: "src/db-schema.ts",
    source: 'import "@/db/schema";',
    expectedRules: [DB_IMPORT],
  },
  {
    name: "src は getSessionCookie を import できない",
    path: "src/cookie.ts",
    source: 'import { getSessionCookie } from "better-auth/cookies"; export { getSessionCookie };',
    expectedRules: ["taimei(get-session-cookie-only-in-auth)"],
  },
  {
    name: "src は better-auth/cookies の getSessionCookie 以外を import できる",
    path: "src/cookie-other.ts",
    source:
      'import { createAuthCookieGetter } from "better-auth/cookies"; export { createAuthCookieGetter };',
    expectedRules: [],
  },
  {
    name: "src/auth.ts は db/client と db/schema を import できる",
    path: "src/auth.ts",
    source: 'import "@/db/client";\nimport "@/db/schema";',
    expectedRules: [],
  },
  {
    name: "src/auth.ts も drizzle-orm は import できない",
    path: "src/auth.ts",
    source: 'import "drizzle-orm";',
    expectedRules: [DB_IMPORT],
  },
  {
    name: "src は db/client を相対 path でも import できない",
    path: "src/handlers/relative-db-client.ts",
    source: 'import "../../db/client";',
    expectedRules: [DB_IMPORT],
  },
  {
    name: "src は drizzle-orm を型でも import できない",
    path: "src/drizzle-type.ts",
    source: 'import type { SQL } from "drizzle-orm";\nexport type S = SQL;',
    expectedRules: [DB_IMPORT],
  },
  {
    name: "src の test は drizzle-orm を値で import できない",
    path: "src/__tests__/drizzle.test.ts",
    source: 'import "drizzle-orm";',
    expectedRules: [DB_VALUE_IMPORT_IN_TEST],
  },
  {
    name: "testing の test は drizzle-orm を値で import できない",
    path: "testing/__tests__/drizzle.test.ts",
    source: 'import "drizzle-orm";',
    expectedRules: [DB_VALUE_IMPORT_IN_TEST],
  },
  {
    name: "src の test も web 専用の依存は import できない",
    path: "src/__tests__/web-only.test.ts",
    source: 'import "lucide";',
    expectedRules: ["taimei(no-web-only-dependency-in-server)"],
  },
  {
    name: "契約は HttpApiBuilder を import できない",
    path: "src/account-contract.ts",
    source: 'import { HttpApiBuilder } from "effect/http-api"; export { HttpApiBuilder };',
    expectedRules: ["taimei(no-server-implementation-in-contract)"],
  },
  {
    name: "契約は effect/http-api の HttpApi を import できる",
    path: "src/company-contract.ts",
    source: 'import { HttpApi } from "effect/http-api"; export { HttpApi };',
    expectedRules: [],
  },
  {
    name: "契約は effect/http を import できない",
    path: "src/session-contract.ts",
    source: 'import "effect/http";',
    expectedRules: ["taimei(effect-subpath-in-contract-only-http-api)"],
  },
  {
    name: "契約の表も web 専用の依存を import できない",
    path: "src/spa-contract-table.ts",
    source: 'import "clsx";',
    expectedRules: ["taimei(no-web-only-dependency-in-server)"],
  },
  {
    name: "Hono に載せる実装は effect/http を import できる",
    path: "src/handlers/account-http-api.ts",
    source: 'import "effect/http";',
    expectedRules: [],
  },
  {
    name: "Hono に載せる実装は effect/sql を import できない",
    path: "src/handlers/company-http-api.ts",
    source: 'import "effect/sql";',
    expectedRules: ["taimei(effect-subpath-in-http-api-handlers-only-http)"],
  },
  {
    name: "Hono に載せる実装は drizzle-orm を import できない",
    path: "src/handlers/session-http-api.ts",
    source: 'import "drizzle-orm";',
    expectedRules: [DB_IMPORT],
  },
  {
    name: "e2e の spec は pg を import できない",
    path: "e2e/pg.spec.ts",
    source: 'import "pg";',
    expectedRules: [DB_IMPORT],
  },
  {
    name: "e2e の spec は db を相対 path で import できない",
    path: "e2e/db.spec.ts",
    source: 'import "../db/schema";',
    expectedRules: [DB_IMPORT, "taimei(db-import-in-e2e-only-db-testing)"],
  },
  {
    name: "staging の入口は、本番以外の DB の印を付ける関数を import できない",
    path: "testing/staging-worker.ts",
    source:
      'import { markNonProductionDatabase } from "../db/testing/non-production-database-mark";\nexport { markNonProductionDatabase };',
    expectedRules: ["taimei(non-production-database-mark-only-in-tests)"],
  },
  {
    name: "試験の file は、本番以外の DB の印を付け外せる",
    path: "testing/__tests__/marked.test.ts",
    source:
      'import { markNonProductionDatabase } from "../../db/testing/non-production-database-mark";\nexport { markNonProductionDatabase };',
    expectedRules: [],
  },
  {
    name: "公開の route を組む file は、consumer の API を Hono の route に載せられない",
    path: "src/app.ts",
    source:
      'import { mountConsumerApi } from "./handlers/consumer-http-api";\nexport { mountConsumerApi };',
    expectedRules: ["taimei(consumer-api-mount-only-for-http-entries)"],
  },
  {
    name: "公開の route を組む file は、consumer の API の handler を要求に当てられない",
    path: "src/app.ts",
    source:
      'import { consumerApiResponder } from "./handlers/consumer-http-api";\nexport const respond = consumerApiResponder();',
    expectedRules: ["taimei(consumer-api-responder-only-in-named-entrypoint)"],
  },
  {
    name: "staging の入口は、consumer の API の handler を要求に当てられない",
    path: "testing/staging-worker.ts",
    source:
      'import { consumerApiResponder } from "../src/handlers/consumer-http-api";\nexport const respond = consumerApiResponder();',
    expectedRules: [
      "taimei(consumer-api-over-http-only-in-consumer-entries)",
      "taimei(consumer-api-responder-only-in-named-entrypoint)",
    ],
  },
  {
    name: "名前付き entrypoint を作る file は、consumer の API の handler を要求に当てられる",
    path: "src/worker.ts",
    source:
      'import { consumerApiResponder } from "./handlers/consumer-http-api";\nexport const respond = consumerApiResponder();',
    expectedRules: [],
  },
  {
    name: "本番の入口は、ctx.props で呼び出し元を確かめられない",
    path: "src/worker.ts",
    source: "export const callerOf = (ctx: { props: unknown }) => ctx.props;",
    expectedRules: ["taimei(worker-entry-checks-no-caller)"],
  },
  {
    name: "本番の入口は、ctx から props を分割代入で取り出せない",
    path: "src/worker.ts",
    source: "export const callerOf = ({ props }: { props: unknown }) => props;",
    expectedRules: ["taimei(worker-entry-checks-no-caller)"],
  },
  {
    name: "本番の入口は、ctx の props を文字列の key で読めない",
    path: "src/worker.ts",
    source: 'export const callerOf = (ctx: Record<string, unknown>) => Reflect.get(ctx, "props");',
    expectedRules: ["taimei(worker-entry-checks-no-caller)"],
  },
  {
    name: "本番以外の入口を作る共通の file は、ctx.props で呼び出し元を確かめられない",
    path: "testing/non-production-worker.ts",
    source: "export const callerOf = (ctx: { props: unknown }) => ctx.props;",
    expectedRules: ["taimei(worker-entry-checks-no-caller)"],
  },
  {
    name: "e2e と試験用の image の入口は、開発環境の入口を re-export できない",
    path: "testing/worker.ts",
    source: 'export { default, KvStore } from "./dev-worker";',
    expectedRules: ["taimei(local-flag-store-entry-only-from-compose)"],
  },
  {
    name: "開発環境の入口は、Flagship の偽物を import できない",
    path: "testing/dev-worker.ts",
    source: 'import { fakeFlagship } from "./feature-flags";\nexport { fakeFlagship };',
    expectedRules: ["taimei(entry-passes-no-fake-flagship)"],
  },
  {
    name: "試験用の image の入口は、Flagship の偽物を import できない",
    path: "testing/server.ts",
    source: 'import { fakeFlagship } from "./feature-flags";\nexport { fakeFlagship };',
    expectedRules: ["taimei(entry-passes-no-fake-flagship)"],
  },
  {
    name: "staging の入口は、consumer の API の HTTP の route を import できない",
    path: "testing/staging-worker.ts",
    source:
      'import { consumerApiOverHttp } from "./consumer-api-over-http";\nexport const app = consumerApiOverHttp();',
    expectedRules: ["taimei(consumer-api-over-http-only-in-consumer-entries)"],
  },
  {
    name: "taimei-auth 自身の e2e の入口は、consumer の API の HTTP の route を import できない",
    path: "testing/worker.ts",
    source:
      'import { consumerApiOverHttp } from "./consumer-api-over-http";\nexport const app = consumerApiOverHttp();',
    expectedRules: ["taimei(consumer-api-over-http-only-in-consumer-entries)"],
  },
  {
    name: "本番以外の入口を作る共通の file は、consumer の API の HTTP の route を import できない",
    path: "testing/non-production-worker.ts",
    source:
      'import { consumerApiOverHttp } from "./consumer-api-over-http";\nexport const app = consumerApiOverHttp();',
    expectedRules: ["taimei(consumer-api-over-http-only-in-consumer-entries)"],
  },
  {
    name: "staging の入口は、consumer の API の handler を直に Hono に載せられない",
    path: "testing/staging-worker.ts",
    source:
      'import { mountConsumerApi } from "../src/handlers/consumer-http-api";\nexport { mountConsumerApi };',
    expectedRules: ["taimei(consumer-api-over-http-only-in-consumer-entries)"],
  },
  {
    name: "本番以外の route の一覧は、consumer の API の handler を直に載せられない",
    path: "testing/non-production-routes.ts",
    source:
      'import { mountConsumerApi } from "../src/handlers/consumer-http-api";\nexport { mountConsumerApi };',
    expectedRules: ["taimei(consumer-api-over-http-only-in-consumer-entries)"],
  },
  {
    name: "consumer の API の HTTP の route を作る file は、handler を import できる",
    path: "testing/consumer-api-over-http.ts",
    source:
      'import { mountConsumerApi } from "../src/handlers/consumer-http-api";\nexport { mountConsumerApi };',
    expectedRules: [],
  },
  {
    name: "試験の環境の入口 server.ts は、consumer の API の HTTP の route を import できる",
    path: "testing/server.ts",
    source:
      'import { consumerApiOverHttp } from "./consumer-api-over-http";\nexport const app = consumerApiOverHttp();',
    expectedRules: [],
  },
  {
    name: "開発環境の入口 dev-worker.ts は、consumer の API の HTTP の route を import できる",
    path: "testing/dev-worker.ts",
    source:
      'import { consumerApiOverHttp } from "./consumer-api-over-http";\nexport const app = consumerApiOverHttp();',
    expectedRules: [],
  },
  {
    name: "e2e の入口は、Flagship の偽物を import できる",
    path: "testing/worker.ts",
    source: 'import { fakeFlagship } from "./feature-flags";\nexport { fakeFlagship };',
    expectedRules: [],
  },
  {
    name: "e2e の spec は db/repositories を値で import できない",
    path: "e2e/repository.spec.ts",
    source: 'import { findUser } from "@/db/repositories/user";\nexport { findUser };',
    expectedRules: ["taimei(db-import-in-e2e-only-db-testing)"],
  },
  {
    name: "退会の成功の message を、持ち主の page の外で直接比べられない",
    path: "web/src/app/account/foldkit/zz-deleted.ts",
    source:
      'import * as Companies from "../../../company/pages/foldkit/Companies";\nexport const deleted = Companies.Message.SucceededLeaveLastCompany;',
    expectedRules: ["taimei(account-deleted-message-only-in-owning-page)"],
  },
  {
    name: "effect/ui の退会は、成功を message で表せない",
    path: "web/src/account/account-deletion.ts",
    source:
      "declare const Message: { SucceededDeleteAccount: () => unknown };\nexport const deleted = Message.SucceededDeleteAccount();",
    expectedRules: ["taimei(account-deleted-message-only-in-owning-page)"],
  },
  {
    name: "effect/ui の事業所の削除は、最後の所属が消えた成功を message で表せない",
    path: "web/src/company/company-deletion.ts",
    source:
      "declare const Message: { SucceededDeleteLastCompany: () => unknown };\nexport const deleted = Message.SucceededDeleteLastCompany();",
    expectedRules: ["taimei(account-deleted-message-only-in-owning-page)"],
  },
  {
    name: "effect/ui の事業所の削除の成功の message を、親の page で直接比べられない",
    path: "web/src/company/pages/zz-company-deletion.ts",
    source:
      'import { CompanyDeletionMessage } from "../company-deletion";\nexport const deleted = CompanyDeletionMessage.SucceededDeleteCompany;',
    expectedRules: ["taimei(company-change-message-only-in-owning-module)"],
  },
  {
    name: "事業所を変えた成功の message を、持ち主の module の外で直接比べられない",
    path: "web/src/app/account/foldkit/zz-company-change.ts",
    source:
      'import * as AddCompany from "../../../company/foldkit/add-company";\nexport const added = AddCompany.Message.SucceededAddCompany;',
    expectedRules: ["taimei(company-change-message-only-in-owning-module)"],
  },
  {
    name: "effect/ui の事業所の追加の成功の message を、親の page で直接比べられない",
    path: "web/src/company/pages/zz-company-change.ts",
    source:
      'import { CompanyAdditionMessage } from "../add-company";\nexport const added = CompanyAdditionMessage.SucceededAddCompany;',
    expectedRules: ["taimei(company-change-message-only-in-owning-module)"],
  },
  {
    name: "退会の成功の message は、持ち主の page の file では直接比べられる: web/src/account/pages/foldkit/Profile.ts では lint が止めない",
    path: "web/src/account/pages/foldkit/Profile.ts",
    source:
      "declare const message: { _tag: string };\ndeclare const Message: { SucceededDeleteAccount: unknown };\nexport const deleted = message === Message.SucceededDeleteAccount;",
    expectedRules: [],
  },
  {
    name: "事業所を変えた成功の message は、持ち主の module の file では直接比べられる: web/src/membership/foldkit/ownership-transfer.ts では lint が止めない",
    path: "web/src/membership/foldkit/ownership-transfer.ts",
    source:
      "declare const message: { _tag: string };\ndeclare const Message: { SucceededTransferOwnership: unknown };\nexport const transferred = message === Message.SucceededTransferOwnership;",
    expectedRules: [],
  },
  {
    name: "失敗の class を作る failure() と同じ名前の method (Exit.failure など) は呼べる",
    path: "src/exit-failure.ts",
    source:
      "declare const Exit: { failure(value: number): unknown };\nexport const failed = Exit.failure(1);",
    expectedRules: [],
  },
  {
    name: "e2e の spec は effect を import できない",
    path: "e2e/effect.spec.ts",
    source: 'import "effect";',
    expectedRules: ["taimei(no-effect-in-e2e)"],
  },
  {
    name: "e2e/fixtures.ts も pg は import できない",
    path: "e2e/fixtures.ts",
    source: 'import "pg";',
    expectedRules: [DB_IMPORT],
  },
  {
    name: "web は react を import できない",
    path: "web/src/account/react.ts",
    source: 'import "react";',
    expectedRules: ["taimei(no-react-in-web)"],
  },
  {
    name: "web は react-dom の subpath を import できない",
    path: "web/non-production/react-dom.ts",
    source: 'import "react-dom/client";',
    expectedRules: ["taimei(no-react-in-web)"],
  },
  {
    name: "web は effect/reactivity を import できない",
    path: "web/src/account/reactivity.ts",
    source: 'import "effect/reactivity";',
    expectedRules: ["taimei(effect-subpath-in-web-only-listed)"],
  },
  {
    name: "web は effect/http を import できる",
    path: "web/src/account/http.ts",
    source: 'import type { HttpClient } from "effect/http"; export type C = HttpClient.HttpClient;',
    expectedRules: [],
  },
  {
    name: "web はほかの effect の subpath を import できない",
    path: "web/src/account/schema.ts",
    source: 'import "effect/Schema";',
    expectedRules: ["taimei(effect-subpath-in-web-only-listed)"],
  },
  {
    name: "web は drizzle-orm の subpath を import できない",
    path: "web/src/account/pg-core.ts",
    source: 'import "drizzle-orm/pg-core";',
    expectedRules: [DB_IMPORT],
  },
  {
    name: "web は pg を import できない",
    path: "web/non-production/pg.ts",
    source: 'import "pg";',
    expectedRules: [DB_IMPORT],
  },
  {
    name: "web の page は URLSearchParams を使えない",
    path: "web/src/auth/search.ts",
    source: 'export const params = new URLSearchParams("");',
    expectedRules: [RESTRICTED_GLOBAL],
  },
  {
    name: "web の test は URLSearchParams を使える",
    path: "web/src/auth/__tests__/search.test.ts",
    source: 'export const params = new URLSearchParams("");',
    expectedRules: [],
  },
  {
    name: "SDK は react を import できない",
    path: "packages/auth-client/src/react.ts",
    source: 'import "react";',
    expectedRules: [SDK_IMPORT],
  },
  {
    name: "SDK は next/headers を import できない",
    path: "packages/auth-client/src/next.ts",
    source: 'import "next/headers";',
    expectedRules: [SDK_IMPORT],
  },
  {
    name: "本番以外の package は SDK を値で import できない",
    path: "packages/auth-client-non-production/src/index.ts",
    source:
      'import { buildMembersUrl } from "@taimei-code/auth-client"; export const f = buildMembersUrl;',
    expectedRules: [NON_PRODUCTION_PACKAGE_IMPORT],
  },
  {
    name: "本番以外の package は SDK を動的な import() で読めない",
    path: "packages/auth-client-non-production/src/index.ts",
    source: 'export const load = () => import("@taimei-code/auth-client");',
    expectedRules: [NON_PRODUCTION_PACKAGE_IMPORT],
  },
  {
    name: "本番以外の package は SDK から型を import できる",
    path: "packages/auth-client-non-production/src/index.ts",
    source: 'import type { Role } from "@taimei-code/auth-client"; export type R = Role;',
    expectedRules: [],
  },
  {
    name: "本番以外の package は自分の file を相対 import できる",
    path: "packages/auth-client-non-production/src/index.ts",
    source: 'export { X } from "./x.js";',
    expectedRules: [],
  },
  {
    name: "通常の文字列に template の置換を書けない",
    path: "src/curly.ts",
    source: `export const text = "$${"{"}value}";`,
    expectedRules: [TEMPLATE_PLACEHOLDER_IN_STRING],
  },
  {
    name: "Foldkit の画面の view は Command の外で window を読めない",
    path: "web/src/mfa/foldkit/window-in-view.ts",
    source:
      'import { Command } from "foldkit"; export const view = () => [window.location.href, Command];',
    expectedRules: [BROWSER_GLOBAL_OUTSIDE_COMMAND],
  },
  {
    name: "Foldkit の Command の execute は、Effect.sync の中で window を使える",
    path: "web/src/mfa/foldkit/window-in-command.ts",
    source:
      'import { Effect } from "effect"; import { Command } from "foldkit"; export const ScrollToTop = Command.define("ScrollToTop", { messages: [], execute: Effect.sync(() => window.scrollTo(0, 0)) });',
    expectedRules: [],
  },
  {
    name: "Foldkit の file は timer を使えない",
    path: "web/src/mfa/foldkit/timer.ts",
    source:
      'import { Command } from "foldkit"; export const later = () => [setTimeout(() => undefined, 1), Command];',
    expectedRules: [TIMER_CLOCK_RANDOM_IN_FOLDKIT],
  },
  {
    name: "Foldkit の file は Date.now を使えない",
    path: "web/src/mfa/foldkit/date-now.ts",
    source: 'import { Command } from "foldkit"; export const read = () => [Date.now(), Command];',
    expectedRules: ["foldkit(no-impure-call-at-decision-time)", TIMER_CLOCK_RANDOM_IN_FOLDKIT],
  },
  {
    name: "Foldkit の file は *-atom.ts を import できない",
    path: "web/src/mfa/foldkit/atom-import.ts",
    source:
      'import { Command } from "foldkit"; import { mfaStatusAtom } from "./mfa-atom"; export { Command, mfaStatusAtom };',
    expectedRules: [ATOM_IMPORT_IN_FOLDKIT],
  },
  {
    name: "web の画面は Effect を自分で走らせない",
    path: "web/src/mfa/run-effect.ts",
    source:
      'import { Effect } from "effect"; export const run = () => Effect.runPromise(Effect.void);',
    expectedRules: [EFFECT_RUN_IN_WEB],
  },
  {
    name: "画面は shared/ui か shared/foldkit/ui の部品を使い、h.button を直に書けない",
    path: "web/src/mfa/raw-button.ts",
    source:
      "type Builder = { readonly button: (attributes: unknown[], children: unknown[]) => unknown }; export const view = (h: Builder) => h.button([], []);",
    expectedRules: [RAW_FORM_ELEMENT],
  },
  {
    name: "画面は shared/ui の部品を使い、effect/ui/kit の Button を直に import して h.button の禁止を迂回できない",
    path: "web/non-production/KitButton.ts",
    source: 'import { Button } from "effect/ui/kit"; export const button = Button;',
    expectedRules: [KIT_FORM_PARTS],
  },
  ...["Select", "Checkbox", "Switch"].flatMap((name): Case[] => [
    {
      name: `画面は shared/ui の部品を使い、effect/ui/kit の ${name} を直に import できない`,
      path: `web/src/account/pages/Kit${name}Probe.ts`,
      source: `import { ${name} } from "effect/ui/kit"; export const part = ${name};`,
      expectedRules: [KIT_FORM_PARTS],
    },
    {
      name: `shared/ui の部品は effect/ui/kit の ${name} を import できる`,
      path: `web/src/shared/ui/kit-${name.toLowerCase()}-probe.ts`,
      source: `import { ${name} } from "effect/ui/kit"; export const part = ${name};`,
      expectedRules: [],
    },
  ]),
  {
    name: "shared/ui の部品は h.button を書ける",
    path: "web/src/shared/ui/form-button.ts",
    source:
      "type Builder = { readonly button: (attributes: unknown[], children: unknown[]) => unknown }; export const view = (h: Builder) => h.button([], []);",
    expectedRules: [],
  },
  {
    name: "application は起動の関数の外で起動できない",
    path: "web/src/app/account/foldkit/entry.ts",
    source:
      'import { Runtime } from "foldkit"; export const start = (program: Parameters<typeof Runtime.run>[0]) => Runtime.run(program);',
    expectedRules: [DIRECT_APPLICATION_START],
  },
  {
    name: "起動の関数だけが makeApplication と run を呼べる",
    path: "web/src/app/start-application.ts",
    source:
      'import { Runtime } from "foldkit"; export const start = (config: Parameters<typeof Runtime.makeApplication>[0]) => Runtime.run(Runtime.makeApplication(config));',
    expectedRules: [],
  },
  {
    name: "web/src の Foldkit の file は、Effect の実行・browser の global・timer・*-atom の import・h.button・application の起動を 1 つの file に書いても、6 つとも止まる",
    path: "web/src/mfa/foldkit/EveryScreenForm.ts",
    source: EVERY_SCREEN_FORM_SOURCE,
    expectedRules: EVERY_SCREEN_FORM_RULES,
  },
  {
    name: "本番以外の shell の Foldkit の file も、Effect の実行・browser の global・timer・*-atom の import・h.button・application の起動を 1 つの file に書くと、6 つとも止まる",
    path: "web/non-production/EveryScreenForm.ts",
    source: EVERY_SCREEN_FORM_SOURCE,
    expectedRules: EVERY_SCREEN_FORM_RULES,
  },
  {
    name: "web/src の test の file (__tests__ の下) は、6 つの止める形を 1 つの file に書ける",
    path: "web/src/mfa/__tests__/EveryScreenForm.test.ts",
    source: EVERY_SCREEN_FORM_SOURCE,
    expectedRules: [],
  },
  {
    name: "web/src の __tests__ 直下の file も、6 つの止める形を 1 つの file に書ける",
    path: "web/src/__tests__/EveryScreenForm.ts",
    source: EVERY_SCREEN_FORM_SOURCE,
    expectedRules: [],
  },
  {
    name: "本番以外の shell の test の file (__tests__ の下) は、6 つの止める形を 1 つの file に書ける",
    path: "web/non-production/__tests__/EveryScreenForm.test.ts",
    source: EVERY_SCREEN_FORM_SOURCE,
    expectedRules: [],
  },
  {
    name: "web/src では、__tests__ の外に置いた *.test.ts の file に 6 つの止める形を書くと止まる",
    path: "web/src/mfa/foldkit/EveryScreenForm.test.ts",
    source: EVERY_SCREEN_FORM_SOURCE,
    expectedRules: EVERY_SCREEN_FORM_RULES,
  },
  {
    name: "本番以外の shell では、__tests__ の外に置いた *.test.ts の file に 6 つの止める形を書くと止まる",
    path: "web/non-production/EveryScreenForm.test.ts",
    source: EVERY_SCREEN_FORM_SOURCE,
    expectedRules: EVERY_SCREEN_FORM_RULES,
  },
  {
    name: "web/src と web/non-production の外の web の file は、6 つの止める形を 1 つの file に書ける",
    path: "web/EveryScreenForm.ts",
    source: EVERY_SCREEN_FORM_SOURCE,
    expectedRules: [],
  },
  ...[
    {
      exemption: "shared/foldkit/ui の部品は h.button を書けるが",
      path: "web/src/shared/foldkit/ui/EveryScreenForm.ts",
      allowed: [RAW_FORM_ELEMENT],
    },
    {
      exemption: "起動の関数の file は application を起動できるが",
      path: "web/src/app/start-application.ts",
      allowed: [DIRECT_APPLICATION_START],
    },
    {
      exemption: "foldkit/ に移した application の entry は Foldkit の view で window を読めるが",
      path: "web/src/app/account/foldkit/entry.ts",
      allowed: [BROWSER_GLOBAL_OUTSIDE_COMMAND],
    },
    {
      exemption: "本番以外の shell の main.ts は window を読み、Effect を走らせて mount できるが",
      path: "web/non-production/main.ts",
      allowed: [BROWSER_GLOBAL_OUTSIDE_COMMAND, EFFECT_RUN_IN_WEB],
    },
  ].map(({ exemption, path, allowed }) => {
    const expectedRules = EVERY_SCREEN_FORM_RULES.filter((rule) => !allowed.includes(rule));
    return {
      name: `${exemption}、6 つの止める形のうち残りの ${expectedRules.length} つは止まる`,
      path,
      source: EVERY_SCREEN_FORM_SOURCE,
      expectedRules,
    };
  }),
  {
    name: "Foldkit を import しない file は、window・setTimeout・*-atom の import を書ける",
    path: "web/src/mfa/PlainBrowserUse.ts",
    source:
      'import { mfaStatusAtom } from "./mfa-atom";\nexport const all = () => [window.location.href, setTimeout(() => undefined, 1), mfaStatusAtom];',
    expectedRules: [],
  },
  {
    name: "Foldkit を import しない file の Date.now と Math.random を止めるのは Foldkit の rule だけで、taimei の rule は止めない",
    path: "web/src/mfa/PlainClockUse.ts",
    source: "export const all = () => [Date.now(), Math.random()];",
    expectedRules: [FOLDKIT_IMPURE_CALL],
  },
  {
    name: "web/src の effect/ui の file は、Effect の実行・browser の global・timer・*-atom の import を 1 つの file に書いても、4 つとも止まる",
    path: "web/src/mfa/EveryEffectUiForm.ts",
    source:
      'import { Effect } from "effect";\nimport { Html } from "effect/ui/html";\nimport { mfaStatusAtom } from "./mfa-atom";\nexport const all = () => [Effect.runPromise(Effect.void), window.location.href, setTimeout(() => undefined, 1), mfaStatusAtom, Html];',
    expectedRules: [
      ATOM_IMPORT_IN_FOLDKIT,
      BROWSER_GLOBAL_OUTSIDE_COMMAND,
      EFFECT_RUN_IN_WEB,
      TIMER_CLOCK_RANDOM_IN_FOLDKIT,
    ],
  },
  {
    name: "effect/ui を import する file は SpaHttpClient を import できる",
    path: "web/src/shared/EffectUiSpaHttpClient.ts",
    source:
      'import { Command } from "effect/ui";\nimport { SpaHttpClient } from "./spa-http-client";\nexport const c = [SpaHttpClient, Command];',
    expectedRules: [],
  },
  {
    name: "effect/ui に名前が似ているだけの import (effect/uix・effect/UI・./effect/ui) では、effect/ui の file にならず timer を止めない",
    path: "web/src/mfa/EffectUiLookAlike.ts",
    source:
      'import "effect/uix";\nimport "effect/UI";\nimport "./effect/ui";\nexport const later = () => setTimeout(() => undefined, 1);',
    expectedRules: [WEB_EFFECT_SUBPATH_UNLISTED],
  },
  {
    name: "@foldkit/ui だけを import する file も Foldkit の file で、timer を使えない",
    path: "web/src/mfa/foldkit/FoldkitUiOnlyTimer.ts",
    source:
      'import { Button } from "@foldkit/ui";\nexport const later = () => [setTimeout(() => undefined, 1), Button];',
    expectedRules: [TIMER_CLOCK_RANDOM_IN_FOLDKIT],
  },
  {
    name: "foldkit-extra・@foldkit-extra/x のような名前が似ているだけの import では、Foldkit の file にならず timer を止めない",
    path: "web/src/mfa/FoldkitExtraLookAlike.ts",
    source:
      'import { extra } from "foldkit-extra";\nimport { scoped } from "@foldkit-extra/x";\nexport const later = () => [setTimeout(() => undefined, 1), extra, scoped];',
    expectedRules: [],
  },
  {
    name: "effect/ui/html からの再 export だけが framework への参照の file も、effect/ui の file で、timer を止める",
    path: "web/src/mfa/EffectUiReExportOnlyTimer.ts",
    source:
      'export { Html } from "effect/ui/html";\nexport const later = () => setTimeout(() => undefined, 1);',
    expectedRules: [TIMER_CLOCK_RANDOM_IN_FOLDKIT],
  },
  {
    name: "effect/ui/html の export * だけが framework への参照の file も、effect/ui の file で、timer を止める",
    path: "web/src/mfa/EffectUiExportAllTimer.ts",
    source:
      'export * from "effect/ui/html";\nexport const later = () => setTimeout(() => undefined, 1);',
    expectedRules: [BROWSER_MOUNT_OUTSIDE_ENTRY, TIMER_CLOCK_RANDOM_IN_FOLDKIT],
  },
  {
    name: "effect/ui の file でも、Effect.gen・Effect.fn・Effect.fnUntraced の中なら window を読める",
    path: "web/src/mfa/EffectUiWindowInEffectGen.ts",
    source: [
      'import { Command } from "effect/ui";',
      'import { Effect } from "effect";',
      "export const read = Effect.gen(function* () {",
      "  yield* Effect.void;",
      "  return window.location.href;",
      "});",
      'export const readNamed = Effect.fn("read")(function* () {',
      "  yield* Effect.void;",
      "  return window.location.href;",
      "});",
      "export const readUntraced = Effect.fnUntraced(function* () {",
      "  yield* Effect.void;",
      "  return window.location.href;",
      "});",
      "export { Command };",
    ].join("\n"),
    expectedRules: [],
  },
  {
    name: "effect/ui の file でも、Effect.map・Effect.tryPromise などに渡す関数の中なら window を読める",
    path: "web/src/mfa/EffectUiWindowInEffectFunction.ts",
    source: [
      'import { Effect } from "effect";',
      'import { Command } from "effect/ui";',
      "export const href = (effect: Effect.Effect<number>) =>",
      "  Effect.map(effect, () => window.location.href);",
      "export const create = Effect.tryPromise({",
      '  try: () => Promise.resolve(localStorage.getItem("key")),',
      "  catch: (cause) => cause,",
      "});",
      "export { Command };",
    ].join("\n"),
    expectedRules: [],
  },
  {
    name: "effect/ui の file で、Effect.succeed の引数 (関数ではない値) で window を読むと止まる",
    path: "web/src/mfa/EffectUiWindowInEffectSucceed.ts",
    source:
      'import { Effect } from "effect";\nimport { Command } from "effect/ui";\nexport const href = [Effect.succeed(window.location.href), Command];',
    expectedRules: [BROWSER_GLOBAL_OUTSIDE_COMMAND],
  },
  {
    name: "effect/ui の file で、Effect の値の method (Effect.void.pipe) に渡す関数は作る時に走るので、中で window を読むと止まる",
    path: "web/src/mfa/EffectUiWindowInEffectValuePipe.ts",
    source:
      'import { Effect } from "effect";\nimport { Command } from "effect/ui";\nexport const piped = [Effect.void.pipe((self) => [window.location.href, self]), Command];',
    expectedRules: [BROWSER_GLOBAL_OUTSIDE_COMMAND],
  },
  {
    name: "effect/ui の file で、eager な Effect の関数 (Effect.mapEager) に渡す関数は済んだ値にすぐ走るので、中で window を読むと止まる",
    path: "web/src/mfa/EffectUiWindowInEagerMap.ts",
    source:
      'import { Effect } from "effect";\nimport { Command } from "effect/ui";\nexport const mapped = [Effect.mapEager(Effect.void, () => window.location.href), Command];',
    expectedRules: [BROWSER_GLOBAL_OUTSIDE_COMMAND],
  },
  {
    name: "effect/ui の file で、Effect.fnUntracedEager が作った関数に渡す関数は呼んだ時に走るので、中で window を読むと止まる",
    path: "web/src/mfa/EffectUiWindowInEagerCurried.ts",
    source:
      'import { Effect } from "effect";\nimport { Command } from "effect/ui";\nexport const run = [Effect.fnUntracedEager(function* (read: () => unknown) { yield* Effect.succeed(read()); })(() => window.location.href), Command];',
    expectedRules: [BROWSER_GLOBAL_OUTSIDE_COMMAND],
  },
  {
    name: "effect/ui の file で、Command.make に似た名前 (Command.makeX) に渡す関数で window を読むと止まる",
    path: "web/src/mfa/EffectUiWindowInCommandMakeLookAlike.ts",
    source:
      'import { Html } from "effect/ui/html";\ndeclare const Command: { readonly makeX: (name: string, args: object, body: () => unknown) => unknown };\nexport const made = [Command.makeX("Read", {}, () => window.location.href), Html];',
    expectedRules: [BROWSER_GLOBAL_OUTSIDE_COMMAND],
  },
  {
    name: "Foldkit の Command の execute は、Effect.sync で包まなくても中で window を読める",
    path: "web/src/mfa/foldkit/FoldkitExecuteWithoutSync.ts",
    source:
      'import { Command } from "foldkit";\nexport const command = [{ execute: () => window.location.href }, Command];',
    expectedRules: [],
  },
  {
    name: "effect/ui の file で、Effect.fnUntraced が作った関数に渡す関数は Effect を走らせた時に走るので、中で window を読める",
    path: "web/src/mfa/EffectUiWindowInUntracedCurried.ts",
    source:
      'import { Effect } from "effect";\nimport { Command } from "effect/ui";\nexport const run = [Effect.fnUntraced(function* (read: () => unknown) { yield* Effect.succeed(read()); })(() => window.location.href), Command];',
    expectedRules: [],
  },
  {
    name: "effect/ui の file で、toLayer に似た名前 (toLayerX) に渡す関数で window を読むと止まる",
    path: "web/src/mfa/EffectUiWindowInToLayerLookAlike.ts",
    source:
      'import { Html } from "effect/ui/html";\ndeclare const Svc: { readonly toLayerX: (body: () => unknown) => unknown };\nexport const layer = [Svc.toLayerX(() => window.location.href), Html];',
    expectedRules: [BROWSER_GLOBAL_OUTSIDE_COMMAND],
  },
  {
    name: "effect/ui の file の view (普通の関数) で window を読むと止まる",
    path: "web/src/mfa/EffectUiWindowInView.ts",
    source:
      'import { Html } from "effect/ui/html";\nexport const view = () => [window.location.href, Html];',
    expectedRules: [BROWSER_GLOBAL_OUTSIDE_COMMAND],
  },
  {
    name: "effect/ui の file の view で、generator 式をその場で呼んで window を読んでも止まる",
    path: "web/src/mfa/EffectUiWindowInBareGenerator.ts",
    source:
      'import { Html } from "effect/ui/html";\nexport const view = () => [...(function* () { yield window.location.href; })(), Html];',
    expectedRules: [BROWSER_GLOBAL_OUTSIDE_COMMAND],
  },
  {
    name: "effect/ui の file で、Effect.succeed に渡す object の関数 (read: () => window.location.href) で window を読むと止まる",
    path: "web/src/mfa/EffectUiWindowInEffectSucceedObjectFunction.ts",
    source:
      'import { Effect } from "effect";\nimport { Command } from "effect/ui";\nexport const reader = [Effect.succeed({ read: () => window.location.href }), Command];',
    expectedRules: [BROWSER_GLOBAL_OUTSIDE_COMMAND],
  },
  {
    name: "effect/ui の file でも、Command.make の body と X.toLayer・this.toLayer に渡す関数の中なら window を読める",
    path: "web/src/mfa/EffectUiWindowInCommandBody.ts",
    source: [
      'import { Effect } from "effect";',
      'import { Command } from "effect/ui";',
      'export const read = Command.make("Read", {}, () => Effect.succeed(window.location.href));',
      "declare const Svc: { readonly toLayer: (body: () => unknown) => unknown };",
      "export const layer = Svc.toLayer(() => Effect.succeed(window.location.href));",
      "export class Holder {",
      "  readonly toLayer = (body: () => unknown) => body;",
      "  readonly layer = this.toLayer(() => Effect.succeed(window.location.href));",
      "}",
    ].join("\n"),
    expectedRules: [],
  },
  {
    name: "web/src の file が import type { View } from effect/ui だけを framework への参照にしても、effect/ui の file で、timer を止める",
    path: "web/src/mfa/EffectUiTypeOnlyTimer.ts",
    source:
      'import type { View } from "effect/ui";\nexport const later = (view: View) => [setTimeout(() => undefined, 1), view];',
    expectedRules: [TIMER_CLOCK_RANDOM_IN_FOLDKIT],
  },
  {
    name: "web の本番の file が effect/ui/testing/extra を import すると、止めるのは listed 以外の subpath の rule だけで、effect/ui/testing の rule は止めない",
    path: "web/src/mfa/EffectUiTestingExtra.ts",
    source: 'import { Story } from "effect/ui/testing/extra";\nexport { Story };',
    expectedRules: [WEB_EFFECT_SUBPATH_UNLISTED],
  },
  {
    name: "web の試験の file が effect/ui/testing/extra を import しても、止めるのは listed 以外の subpath の rule だけ",
    path: "web/src/mfa/__tests__/EffectUiTestingExtra.test.ts",
    source: 'import { Story } from "effect/ui/testing/extra";\nexport { Story };',
    expectedRules: [WEB_EFFECT_SUBPATH_UNLISTED],
  },
  {
    name: "web の本番の file が x/effect/ui/testing のような前に path が付いた import を書いても、effect/ui/testing の rule は止めない",
    path: "web/src/mfa/EffectUiTestingPrefixed.ts",
    source: 'import { Story } from "x/effect/ui/testing";\nexport { Story };',
    expectedRules: [],
  },
  {
    name: "web は effect/ui の Query を import できない",
    path: "web/src/mfa/EffectUiQueryProbe.ts",
    source: 'import { Query } from "effect/ui";\nexport { Query };',
    expectedRules: [QUERY_OR_ATOM_IN_WEB],
  },
  {
    name: "effect/ui の component の update に 1 つの関数を渡すと止まる",
    path: "web/src/mfa/EffectUiUpdateFunction.ts",
    source: [
      'import { Html } from "effect/ui/html";',
      'export const Todo = Html.component("Todo").make({',
      "  init: () => ({ count: 0 }),",
      "  update: ($) => $.model,",
      "  view: () => [],",
      "});",
    ].join("\n"),
    expectedRules: [EFFECT_UI_UPDATE_NOT_RECORD],
  },
  {
    name: "effect/ui の component の update に変数を渡すと止まる",
    path: "web/src/mfa/EffectUiUpdateVariable.ts",
    source: [
      'import { Html } from "effect/ui/html";',
      "declare const handlers: Record<string, unknown>;",
      'export const Todo = Html.component("Todo").make({',
      "  init: () => ({ count: 0 }),",
      "  update: handlers,",
      "  view: () => [],",
      "});",
    ].join("\n"),
    expectedRules: [EFFECT_UI_UPDATE_NOT_RECORD],
  },
  {
    name: "effect/ui の component の update を shorthand で渡すと止まる",
    path: "web/src/mfa/EffectUiUpdateShorthand.ts",
    source: [
      'import { Html } from "effect/ui/html";',
      "declare const update: unknown;",
      'export const Todo = Html.component("Todo").make({',
      "  init: () => ({ count: 0 }),",
      "  update,",
      "  view: () => [],",
      "});",
    ].join("\n"),
    expectedRules: [EFFECT_UI_UPDATE_NOT_RECORD],
  },
  {
    name: "effect/ui の component の update に Def.update(...) を渡すと止まる",
    path: "web/src/mfa/EffectUiUpdateDefUpdate.ts",
    source: [
      "declare const Def: { readonly update: (handlers: unknown) => unknown };",
      'export const Todo = Html.component("Todo").make({',
      "  init: () => ({ count: 0 }),",
      "  update: Def.update({ Increment: ($) => $.model }),",
      "  view: () => [],",
      "});",
    ].join("\n"),
    expectedRules: [EFFECT_UI_UPDATE_NOT_RECORD],
  },
  {
    name: "共有する component の定義 (.logic) の update に関数を渡しても止まる",
    path: "web/src/mfa/EffectUiLogicUpdateFunction.ts",
    source: [
      "declare const Def: { readonly logic: (options: unknown) => unknown };",
      "export const Shared = Def.logic({",
      "  init: () => ({ count: 0 }),",
      "  update: ($) => $.model,",
      "});",
    ].join("\n"),
    expectedRules: [EFFECT_UI_UPDATE_NOT_RECORD],
  },
  {
    name: "effect/ui の component の update を tag ごとの handler を並べた object literal で書くと通る",
    path: "web/src/mfa/EffectUiUpdateRecord.ts",
    source: [
      'export const Todo = Html.component("Todo").make({',
      "  init: () => ({ count: 0 }),",
      "  update: {",
      "    Increment: ($) => $.evolve({ count: (count: number) => count + 1 }),",
      "  },",
      "  view: () => [],",
      "});",
    ].join("\n"),
    expectedRules: [],
  },
  {
    name: "共有する component の定義 (.logic) の update も object literal で書くと通る",
    path: "web/src/mfa/EffectUiLogicUpdateRecord.ts",
    source: [
      "declare const Def: { readonly logic: (options: unknown) => unknown };",
      "export const Shared = Def.logic({",
      "  init: () => ({ count: 0 }),",
      "  update: { Reset: ($) => $.set({ count: 0 }) },",
      "});",
    ].join("\n"),
    expectedRules: [],
  },
  {
    name: "Command の発行 (init の無い .make({ ... })) に update という名前の値を渡しても止まらない",
    path: "web/src/mfa/EffectUiCommandIssueWithUpdate.ts",
    source: [
      "declare const SaveTodo: { readonly make: (args: unknown) => unknown };",
      "declare const update: unknown;",
      "export const issued = SaveTodo.make({ update });",
    ].join("\n"),
    expectedRules: [],
  },
  {
    name: "Foldkit の Update.foldChild に update: X.update を渡しても止まらない",
    path: "web/src/mfa/FoldkitFoldChildUpdate.ts",
    source: [
      "declare const Update: { readonly foldChild: (options: unknown) => unknown };",
      "declare const Child: { readonly update: unknown };",
      "export const fold = Update.foldChild({ update: Child.update, read: () => 0, write: () => 0 });",
    ].join("\n"),
    expectedRules: [],
  },
  {
    name: "effect/ui の Command.Service に error を書くと止まる",
    path: "web/src/mfa/EffectUiCommandServiceWithError.ts",
    source: [
      'import { Command } from "effect/ui";',
      "declare const SaveFailed: unknown;",
      'export class SaveTodo extends Command.Service<SaveTodo>()("SaveTodo", {',
      "  args: {},",
      "  success: {},",
      "  error: SaveFailed,",
      "}) {}",
    ].join("\n"),
    expectedRules: [ERROR_IN_COMMAND_SERVICE],
  },
  {
    name: "Ui.Command.Service のように前に path が付いた呼び出しでも、error を書くと止まる",
    path: "web/src/mfa/EffectUiNamespaceCommandServiceWithError.ts",
    source: [
      "declare const Ui: { readonly Command: { readonly Service: <Self>() => (key: string, options: unknown) => new () => Self } };",
      "declare const SaveFailed: unknown;",
      'export class SaveTodo extends Ui.Command.Service<SaveTodo>()("SaveTodo", {',
      "  args: {},",
      "  success: {},",
      "  error: SaveFailed,",
      "}) {}",
    ].join("\n"),
    expectedRules: [ERROR_IN_COMMAND_SERVICE],
  },
  {
    name: "effect/ui の Command.Service の options や component の options を as const で包んでも、error や関数の update は止まる",
    path: "web/src/mfa/EffectUiAssertedOptions.ts",
    source: [
      'import { Command } from "effect/ui";',
      'import { Html } from "effect/ui/html";',
      "declare const SaveFailed: unknown;",
      'export class Save extends Command.Service<Save>()("Save", { args: {}, success: {}, error: SaveFailed } as const) {}',
      'export const Todo = Html.component("Todo").make({',
      "  init: () => ({ count: 0 }),",
      "  update: ($) => $.model,",
      "  view: () => [],",
      "} as const);",
    ].join("\n"),
    expectedRules: [ERROR_IN_COMMAND_SERVICE, EFFECT_UI_UPDATE_NOT_RECORD],
  },
  {
    name: "effect/ui の Command.Service が success だけなら通る",
    path: "web/src/mfa/EffectUiCommandServiceSuccessOnly.ts",
    source: [
      'import { Effect } from "effect";',
      'import { Command } from "effect/ui";',
      'export class SaveTodo extends Command.Service<SaveTodo>()("SaveTodo", {',
      "  args: {},",
      "  success: {},",
      "}) {}",
      "export const layer = SaveTodo.toLayer(() => Effect.succeed({}));",
    ].join("\n"),
    expectedRules: [],
  },
  {
    name: "Command.make の呼び出しに error という key があっても止まらない",
    path: "web/src/mfa/EffectUiCommandMakeWithErrorKey.ts",
    source: [
      'import { Effect } from "effect";',
      'import { Command } from "effect/ui";',
      'export const read = Command.make("Read", { error: 1 }, () => Effect.succeed(1));',
    ].join("\n"),
    expectedRules: [],
  },
  {
    name: "effect/ui の handler が式の body で object literal の Model を返すと止まる",
    path: "web/src/mfa/EffectUiHandlerReturnsObjectExpression.ts",
    source: [
      'import { Html } from "effect/ui/html";',
      'export const Todo = Html.component("Todo").make({',
      "  init: () => ({ count: 0 }),",
      "  update: {",
      "    Reset: () => ({ count: 0 }),",
      "  },",
      "  view: () => [],",
      "});",
    ].join("\n"),
    expectedRules: [EFFECT_UI_HANDLER_RETURNS_NON_STEP],
  },
  {
    name: "effect/ui の handler が block の return で object literal の Model を返すと止まる",
    path: "web/src/mfa/EffectUiHandlerReturnsObjectInBlock.ts",
    source: [
      'import { Html } from "effect/ui/html";',
      'export const Todo = Html.component("Todo").make({',
      "  init: () => ({ count: 0 }),",
      "  update: {",
      "    Reset: ($) => {",
      "      if ($.model.count === 0) {",
      "        return $.model;",
      "      }",
      "      return { ...$.model, count: 0 };",
      "    },",
      "  },",
      "  view: () => [],",
      "});",
    ].join("\n"),
    expectedRules: [EFFECT_UI_HANDLER_RETURNS_NON_STEP],
  },
  {
    name: "effect/ui の handler が三項の片側で object literal の Model を返すと止まる",
    path: "web/src/mfa/EffectUiHandlerReturnsObjectInTernary.ts",
    source: [
      'import { Html } from "effect/ui/html";',
      'export const Todo = Html.component("Todo").make({',
      "  init: () => ({ count: 0 }),",
      "  update: {",
      "    Reset: ($) => ($.model.count === 0 ? $.model : { count: 0 }),",
      "  },",
      "  view: () => [],",
      "});",
    ].join("\n"),
    expectedRules: [EFFECT_UI_HANDLER_RETURNS_NON_STEP],
  },
  {
    name: "effect/ui の handler が method の形で object literal の Model を返すと止まる",
    path: "web/src/mfa/EffectUiHandlerMethodReturnsObject.ts",
    source: [
      'import { Html } from "effect/ui/html";',
      'export const Todo = Html.component("Todo").make({',
      "  init: () => ({ count: 0 }),",
      "  update: {",
      "    Reset() {",
      "      return { count: 0 };",
      "    },",
      "  },",
      "  view: () => [],",
      "});",
    ].join("\n"),
    expectedRules: [EFFECT_UI_HANDLER_RETURNS_NON_STEP],
  },
  {
    name: "effect/ui の handler が satisfies の中で object literal の Model を返しても止まる",
    path: "web/src/mfa/EffectUiHandlerReturnsWrappedObject.ts",
    source: [
      'import { Html } from "effect/ui/html";',
      'export const Todo = Html.component("Todo").make({',
      "  init: () => ({ count: 0 }),",
      "  update: {",
      "    Reset: () => ({ count: 0 }) satisfies { readonly count: number },",
      "  },",
      "  view: () => [],",
      "});",
    ].join("\n"),
    expectedRules: [EFFECT_UI_HANDLER_RETURNS_NON_STEP],
  },
  {
    name: "effect/ui の handler が || の右側で object literal の Model を返しても止まる",
    path: "web/src/mfa/EffectUiHandlerReturnsObjectInLogical.ts",
    source: [
      'import { Html } from "effect/ui/html";',
      "declare const cached: { readonly count: number } | undefined;",
      'export const Todo = Html.component("Todo").make({',
      "  init: () => ({ count: 0 }),",
      "  update: {",
      "    Restore: () => cached || { count: 0 },",
      "  },",
      "  view: () => [],",
      "});",
    ].join("\n"),
    expectedRules: [EFFECT_UI_HANDLER_RETURNS_NON_STEP],
  },
  {
    name: "effect/ui の handler が , と ?? と && と ! と as を重ねた奥で object literal の Model を返しても止まる",
    path: "web/src/mfa/EffectUiHandlerReturnsObjectInWrappers.ts",
    source: [
      "type Model = { readonly count: number };",
      "declare const cached: Model | undefined;",
      "declare const ready: boolean;",
      'export const Todo = Html.component("Todo").make({',
      "  init: () => ({ count: 0 }),",
      "  update: {",
      "    Restore: () => (ready, cached ?? (ready && ({ count: 1 } as Model)!)),",
      "  },",
      "  view: () => [],",
      "});",
    ].join("\n"),
    expectedRules: [EFFECT_UI_HANDLER_RETURNS_NON_STEP, TYPE_ASSERTION],
  },
  {
    name: "effect/ui の handler が UiStruct.evolve($.model, ...) を返すと止まる",
    path: "web/src/mfa/EffectUiHandlerReturnsUiStructEvolve.ts",
    source: [
      'import { UiStruct } from "effect/ui";',
      'export const Todo = Html.component("Todo").make({',
      "  init: () => ({ count: 0 }),",
      "  update: {",
      "    Increment: ($) => UiStruct.evolve($.model, { count: (count: number) => count + 1 }),",
      "  },",
      "  view: () => [],",
      "});",
    ].join("\n"),
    expectedRules: [EFFECT_UI_HANDLER_RETURNS_NON_STEP],
  },
  {
    name: "共有する component の定義 (.logic) の handler が object literal の Model を返しても止まる",
    path: "web/src/mfa/EffectUiLogicHandlerReturnsObject.ts",
    source: [
      "declare const Def: { readonly logic: (options: unknown) => unknown };",
      "export const Shared = Def.logic({",
      "  init: () => ({ count: 0 }),",
      "  update: {",
      "    Reset: () => ({ count: 0 }),",
      "  },",
      "});",
    ].join("\n"),
    expectedRules: [EFFECT_UI_HANDLER_RETURNS_NON_STEP],
  },
  {
    name: "effect/ui の handler が $.evolve・$.set・$.model を返すと通る",
    path: "web/src/mfa/EffectUiHandlerReturnsSteps.ts",
    source: [
      'import { Html } from "effect/ui/html";',
      'export const Todo = Html.component("Todo").make({',
      "  init: () => ({ count: 0 }),",
      "  update: {",
      "    Increment: ($) => $.evolve({ count: (count: number) => count + 1 }),",
      "    Reset: ($) => $.set({ count: 0 }),",
      "    Noop: ($) => $.model,",
      "    Maybe: ($) => {",
      "      return $.model.count === 0 ? $.model : $.set({ count: 0 });",
      "    },",
      "  },",
      "  view: () => [],",
      "});",
    ].join("\n"),
    expectedRules: [],
  },
  {
    name: "effect/ui の handler が $.evolve の中で入れ子の struct に UiStruct.evolve を使っても通る",
    path: "web/src/mfa/EffectUiHandlerNestedUiStructEvolve.ts",
    source: [
      'import { UiStruct } from "effect/ui";',
      'import { Html } from "effect/ui/html";',
      'export const Todo = Html.component("Todo").make({',
      "  init: () => ({ rows: [] }),",
      "  update: {",
      "    Touch: ($) =>",
      "      $.evolve({",
      "        rows: (row: { readonly done: boolean }) => UiStruct.evolve(row, { done: () => true }),",
      "      }),",
      "  },",
      "  view: () => [],",
      "});",
    ].join("\n"),
    expectedRules: [],
  },
  {
    name: "effect/ui の handler が $.evolve の中の関数で object literal を返しても通る",
    path: "web/src/mfa/EffectUiHandlerNestedObjectInEvolve.ts",
    source: [
      'import { Html } from "effect/ui/html";',
      'export const Todo = Html.component("Todo").make({',
      "  init: () => ({ x: 0 }),",
      "  update: {",
      "    Reset: ($) => $.evolve({ x: () => ({}) }),",
      "  },",
      "  view: () => [],",
      "});",
    ].join("\n"),
    expectedRules: [],
  },
  {
    name: "effect/ui の init が object literal の Model を返しても通る",
    path: "web/src/mfa/EffectUiInitReturnsObject.ts",
    source: [
      'import { Html } from "effect/ui/html";',
      'export const Todo = Html.component("Todo").make({',
      "  init: () => ({ count: 0 }),",
      "  update: {",
      "    Reset: ($) => $.set({ count: 0 }),",
      "  },",
      "  view: () => [],",
      "});",
    ].join("\n"),
    expectedRules: [],
  },
  {
    name: "init の無い host の component (Html.component(logic).make({ update, view })) でも、update に関数を渡すと止まる",
    path: "web/src/mfa/EffectUiHostUpdateFunction.ts",
    source: [
      'import { Html } from "effect/ui/html";',
      "declare const QuickNoteLogic: unknown;",
      "export const QuickNote = Html.component(QuickNoteLogic).make({",
      "  update: ($) => $.model,",
      "  view: () => [],",
      "});",
    ].join("\n"),
    expectedRules: [EFFECT_UI_UPDATE_NOT_RECORD],
  },
  {
    name: "init の無い host の component でも、handler が object literal の Model を返すと止まる",
    path: "web/src/mfa/EffectUiHostHandlerReturnsObject.ts",
    source: [
      'import { Html } from "effect/ui/html";',
      "declare const QuickNoteLogic: unknown;",
      "export const QuickNote = Html.component(QuickNoteLogic).make({",
      "  update: {",
      '    Reset: () => ({ title: "" }),',
      "  },",
      "  view: () => [],",
      "});",
    ].join("\n"),
    expectedRules: [EFFECT_UI_HANDLER_RETURNS_NON_STEP],
  },
  {
    name: "key を文字列で書いた init と update も component の定義とみなし、update に関数を渡すと止まる",
    path: "web/src/mfa/EffectUiStringKeys.ts",
    source: [
      'import { Html } from "effect/ui/html";',
      'export const Todo = Html.component("Todo").make({',
      '  "init": () => ({ count: 0 }),',
      '  "update": ($) => $.model,',
      "  view: () => [],",
      "});",
    ].join("\n"),
    expectedRules: [EFFECT_UI_UPDATE_NOT_RECORD],
  },
  {
    name: "effect/ui の handler が 2 つ目の handler で object literal の Model を返しても止まる",
    path: "web/src/mfa/EffectUiSecondHandlerReturnsObject.ts",
    source: [
      'import { Schema } from "effect";',
      'import { Html } from "effect/ui/html";',
      'export const Todo = Html.component({ name: "Todo", model: Schema.Struct({ count: Schema.Number }) }).make({',
      "  init: () => ({ count: 0 }),",
      "  update: {",
      "    Keep: ($) => $.model,",
      "    Reset: () => ({ count: 0 }),",
      "  },",
      "  view: () => [],",
      "});",
    ].join("\n"),
    expectedRules: [EFFECT_UI_HANDLER_RETURNS_NON_STEP],
  },
  {
    name: "effect/ui の handler が block の中の if の後の return の三項の then 側で object literal の Model を返しても止まる",
    path: "web/src/mfa/EffectUiHandlerReturnsObjectInBlockTernary.ts",
    source: [
      'import { Schema } from "effect";',
      'import { Html } from "effect/ui/html";',
      'export const Todo = Html.component({ name: "Todo", model: Schema.Struct({ count: Schema.Number }) }).make({',
      "  init: () => ({ count: 0 }),",
      "  update: {",
      "    Reset: ($) => {",
      "      if ($.model.count < 0) {",
      "        return $.model;",
      "      }",
      "      return $.model.count > 9 ? { count: 0 } : $.model;",
      "    },",
      "  },",
      "  view: () => [],",
      "});",
    ].join("\n"),
    expectedRules: [EFFECT_UI_HANDLER_RETURNS_NON_STEP],
  },
  {
    name: "effect/ui の handler が || の左側で object literal の Model を返しても止まる",
    path: "web/src/mfa/EffectUiHandlerReturnsObjectOnLogicalLeft.ts",
    source: [
      'import { Schema } from "effect";',
      'import { Html } from "effect/ui/html";',
      'export const Todo = Html.component({ name: "Todo", model: Schema.Struct({ count: Schema.Number }) }).make({',
      "  init: () => ({ count: 0 }),",
      "  update: {",
      "    Reset: ($) => ($.model.count > 9 && { count: 0 }) || $.model,",
      "  },",
      "  view: () => [],",
      "});",
    ].join("\n"),
    expectedRules: [EFFECT_UI_HANDLER_RETURNS_NON_STEP],
  },
  {
    name: "effect/ui の handler 自体を satisfies で包んでも、object literal の Model を返すと止まる",
    path: "web/src/mfa/EffectUiSatisfiedHandlerReturnsObject.ts",
    source: [
      'import { Html } from "effect/ui/html";',
      "type Handler = () => { readonly count: number };",
      'export const Todo = Html.component("Todo").make({',
      "  init: () => ({ count: 0 }),",
      "  update: {",
      "    Reset: (() => ({ count: 0 })) satisfies Handler,",
      "  },",
      "  view: () => [],",
      "});",
    ].join("\n"),
    expectedRules: [EFFECT_UI_HANDLER_RETURNS_NON_STEP],
  },
  {
    name: "effect/ui の update の record を satisfies や as const で包んでも、record として通る",
    path: "web/src/mfa/EffectUiSatisfiedRecord.ts",
    source: [
      'import { Html } from "effect/ui/html";',
      "type Handlers = Record<string, unknown>;",
      'export const Todo = Html.component("Todo").make({',
      "  init: () => ({ count: 0 }),",
      "  update: { Keep: ($) => $.model } satisfies Handlers,",
      "  view: () => [],",
      "});",
      'export const Other = Html.component("Other").make({',
      "  init: () => ({ count: 0 }),",
      "  update: { Keep: ($) => $.model } as const,",
      "  view: () => [],",
      "});",
    ].join("\n"),
    expectedRules: [],
  },
  {
    name: "effect/ui の handler の中の入れ子の関数・空の return・, の前の値・make と logic 以外の呼び出し・Effect.Service の error は止めない",
    path: "web/src/mfa/EffectUiHandlerNonViolations.ts",
    source: [
      'import { Effect } from "effect";',
      'import { Html } from "effect/ui/html";',
      "declare const configure: (options: unknown) => unknown;",
      "export const configured = configure({ init: 1, update: () => 2 });",
      'export class Store extends Effect.Service<Store>()("Store", { succeed: {}, error: Error }) {}',
      'export const Todo = Html.component("Todo").make({',
      "  init: () => ({ count: 0 }),",
      "  update: {",
      "    Reset: ($) => {",
      "      function initial() {",
      "        return { count: 0 };",
      "      }",
      "      const next = () => ({ count: 1 });",
      "      if ($.model.count < 0) {",
      "        return $.set(initial());",
      "      }",
      "      return $.set(next());",
      "    },",
      "    Sequenced: ($) => (({ count: 2 }), $.model),",
      "    Stop: ($) => {",
      "      if ($.model.count === 0) {",
      "        return;",
      "      }",
      "      return $.model;",
      "    },",
      "  },",
      "  view: () => [],",
      "});",
    ].join("\n"),
    expectedRules: [],
  },
  {
    name: "effect/ui の handler が <Model> の型表明で包んだ object literal の Model を返しても止まる",
    path: "web/src/mfa/EffectUiHandlerReturnsAngleAsserted.ts",
    source: [
      'import { Html } from "effect/ui/html";',
      "type Model = { readonly count: number };",
      'export const Todo = Html.component("Todo").make({',
      "  init: () => ({ count: 0 }),",
      "  update: {",
      "    Reset: () => <Model>{ count: 0 },",
      "  },",
      "  view: () => [],",
      "});",
    ].join("\n"),
    expectedRules: [EFFECT_UI_HANDLER_RETURNS_NON_STEP, TYPE_ASSERTION],
  },
  {
    name: "effect/ui の 3 つの形の行は web の試験 (__tests__ の下) にも効く",
    path: "web/src/mfa/__tests__/EffectUiShapes.test.ts",
    source: [
      'import { Html } from "effect/ui/html";',
      "declare const Command: { readonly Service: () => (key: string, options: unknown) => unknown };",
      'export const Fake = Command.Service()("Fake", { success: {}, error: {} });',
      'export const Todo = Html.component("Todo").make({',
      "  init: () => ({ count: 0 }),",
      "  update: ($) => $.model,",
      "  view: () => [],",
      "});",
      'export const Other = Html.component("Other").make({',
      "  init: () => ({ count: 0 }),",
      "  update: { Reset: () => ({ count: 0 }) },",
      "  view: () => [],",
      "});",
    ].join("\n"),
    expectedRules: [
      ERROR_IN_COMMAND_SERVICE,
      EFFECT_UI_UPDATE_NOT_RECORD,
      EFFECT_UI_HANDLER_RETURNS_NON_STEP,
    ],
  },
  {
    name: "effect/ui の 3 つの形の行は web の外 (infra) には効かない",
    path: "infra/EffectUiShapes.ts",
    source: [
      "declare const Command: { readonly Service: () => (key: string, options: unknown) => unknown };",
      "declare const Html: { readonly component: (name: string) => { readonly make: (options: unknown) => unknown } };",
      'export const Fake = Command.Service()("Fake", { success: {}, error: {} });',
      'export const Todo = Html.component("Todo").make({',
      "  init: () => ({ count: 0 }),",
      "  update: ($: { readonly model: unknown }) => $.model,",
      "  view: () => [],",
      "});",
      'export const Other = Html.component("Other").make({',
      "  init: () => ({ count: 0 }),",
      "  update: { Reset: () => ({ count: 0 }) },",
      "  view: () => [],",
      "});",
    ].join("\n"),
    expectedRules: [],
  },
  {
    name: "web の本番の file は effect/ui/testing を import できない",
    path: "web/src/mfa/EffectUiTestingProbe.ts",
    source: 'import { Story } from "effect/ui/testing";\nexport { Story };',
    expectedRules: [EFFECT_UI_TESTING_OUTSIDE_WEB_TESTS],
  },
  ...[
    { cursor: "Story", module: "effect/ui/testing" },
    { cursor: "Scene", module: "effect/ui/testing" },
    { cursor: "HtmlScene", module: "effect/ui/html/testing" },
  ].map(
    ({ cursor, module }): Case => ({
      name: `${module} を import する試験は、${cursor}.start で end check の無い cursor を作れない`,
      path: `web/src/mfa/__tests__/${cursor}StartProbe.test.ts`,
      source: [
        `import { ${cursor} } from "${module}";`,
        `declare const Todo: Parameters<typeof ${cursor}.start>[0];`,
        `export const s = ${cursor}.start(Todo, {});`,
      ].join("\n"),
      expectedRules: [EFFECT_UI_TEST_BYPASSES_RUNNERS],
    }),
  ),
  {
    name: "effect/ui/testing を namespace で import する試験も、T.Story.start で end check の無い cursor を作れない",
    path: "web/src/mfa/__tests__/NamespaceStoryStartProbe.test.ts",
    source: [
      'import * as T from "effect/ui/testing";',
      "declare const Todo: Parameters<typeof T.Story.start>[0];",
      "export const s = T.Story.start(Todo, {});",
    ].join("\n"),
    expectedRules: [EFFECT_UI_TEST_BYPASSES_RUNNERS],
  },
  {
    name: "effect/ui/testing を export from で読む試験も、Effect.runPromise を直接書けない",
    path: "web/src/mfa/__tests__/ReexportRunPromiseProbe.test.ts",
    source: [
      'import { Effect } from "effect";',
      'export { Story } from "effect/ui/testing";',
      "export const run = () => Effect.runPromise(Effect.void);",
    ].join("\n"),
    expectedRules: [EFFECT_UI_TEST_BYPASSES_RUNNERS],
  },
  {
    name: "effect/ui/html/testing を import する試験は、Effect.runPromise で Scene を直接走らせられない",
    path: "web/src/mfa/__tests__/SceneRunPromiseProbe.test.ts",
    source: [
      'import { Effect } from "effect";',
      'import { HtmlScene } from "effect/ui/html/testing";',
      "export const run = () => [Effect.runPromise(Effect.void), HtmlScene];",
    ].join("\n"),
    expectedRules: [EFFECT_UI_TEST_BYPASSES_RUNNERS],
  },
  {
    name: "effect/ui/testing を型だけ import する試験も、Effect.runSync で Story を直接走らせられない",
    path: "web/src/mfa/__tests__/StoryRunSyncProbe.test.ts",
    source: [
      'import { Effect } from "effect";',
      'import type { Story } from "effect/ui/testing";',
      "export const run = (s: Story.Steps<never>) => [Effect.runSync(Effect.void), s];",
    ].join("\n"),
    expectedRules: [EFFECT_UI_TEST_BYPASSES_RUNNERS],
  },
  ...["effect/ui/testing", "effect/ui/html/testing"].map(
    (module, index): Case => ({
      name: `${module} を import() で読む試験は、helper に通す行が見分けられないので落ちる`,
      path: `web/src/mfa/__tests__/DynamicImportProbe${index}.test.ts`,
      source: `export const load = () => import("${module}");`,
      expectedRules: [SCREEN_FRAMEWORK_DYNAMIC_IMPORT],
    }),
  ),
  {
    name: "web の画面は Foldkit を import() で読めない (画面の行が見分けられない)",
    path: "web/src/company/foldkit/DynamicFoldkitProbe.ts",
    source:
      'export const load = async () => { const { Command } = await import("foldkit"); return [Command, window.location.href]; };',
    expectedRules: [SCREEN_FRAMEWORK_DYNAMIC_IMPORT],
  },
  {
    name: "web の画面は Foldkit・effect/ui 以外の module を import() で読める",
    path: "web/src/company/DynamicOtherProbe.ts",
    source: 'export const load = () => import("./company-view");',
    expectedRules: [],
  },
  {
    name: "effect-ui-runners の試験は、TestClock.adjust のために effect/testing を import できる",
    path: "web/src/shared/__tests__/effect-ui-runners.test.ts",
    source: 'import { TestClock } from "effect/testing";\nexport { TestClock };',
    expectedRules: [],
  },
  {
    name: "effect/ui/testing を import する試験でも、名前が Story で終わるだけの別の object の start は止めない",
    path: "web/src/mfa/__tests__/OtherStartProbe.test.ts",
    source: [
      'import { Story } from "effect/ui/testing";',
      "const MyStory = { start: () => 1 };",
      "export const s = [MyStory.start(), Story];",
    ].join("\n"),
    expectedRules: [],
  },
  {
    name: "effect/ui/testing を import する試験は、Scope を持たない Story.explore と Story.fromLog を書ける",
    path: "web/src/mfa/__tests__/StoryExploreProbe.test.ts",
    source: [
      'import { Story } from "effect/ui/testing";',
      "export const tools = [Story.explore, Story.fromLog];",
    ].join("\n"),
    expectedRules: [],
  },
  {
    name: "effect/ui の testing を import する試験は、runScoped と runOnTestHost を通せば通る",
    path: "web/src/mfa/__tests__/ThroughRunnersProbe.test.ts",
    source: [
      'import { Effect } from "effect";',
      'import { Story } from "effect/ui/testing";',
      'import { runOnTestHost, runScoped } from "../../shared/__tests__/effect-ui-runners";',
      "declare const Todo: Parameters<typeof Story.make>[0];",
      "export const story = () => runScoped(Story.make(Todo, {}));",
      "export const play = () => runOnTestHost(Effect.void);",
    ].join("\n"),
    expectedRules: [],
  },
  {
    name: "effect/ui の testing を import しない試験 (Foldkit の試験・画面を通さない Layer の試験) は Effect.runPromise を直接書ける",
    path: "web/src/mfa/__tests__/FoldkitRunPromiseProbe.test.ts",
    source: [
      'import { Effect } from "effect";',
      'import { Command } from "foldkit";',
      "export const run = () => [Effect.runPromise(Effect.void), Command];",
    ].join("\n"),
    expectedRules: [],
  },
  {
    name: "effect-ui-runners.ts は effect/ui/testing と effect/testing を import して Effect.runPromise を書ける",
    path: "web/src/shared/__tests__/effect-ui-runners.ts",
    source: [
      'import { Effect } from "effect";',
      'import { TestClock } from "effect/testing";',
      'import { TestHost } from "effect/ui/testing";',
      "export const run = () => [Effect.runPromise(Effect.void), TestHost, TestClock];",
    ].join("\n"),
    expectedRules: [],
  },
  {
    name: "shared/ui の下の深い階層の部品も h.button を書ける",
    path: "web/src/shared/ui/inner/deep/DeepRawButton.ts",
    source: RAW_BUTTON_SOURCE,
    expectedRules: [],
  },
  {
    name: "shared/ui に名前が似ているだけの shared/ui-kit の下では h.button を書けない",
    path: "web/src/shared/ui-kit/SimilarDirRawButton.ts",
    source: RAW_BUTTON_SOURCE,
    expectedRules: [RAW_FORM_ELEMENT],
  },
  {
    name: "起動の関数の file は foldkit/runtime から makeApplication を import できる",
    path: "web/src/app/start-application.ts",
    source: MAKE_APPLICATION_IMPORT_SOURCE,
    expectedRules: [],
  },
  {
    name: "起動の関数と同じ名前の file でも、app の下の別の dir に置くと makeApplication を import できない",
    path: "web/src/app/other/foldkit/start-application.ts",
    source: MAKE_APPLICATION_IMPORT_SOURCE,
    expectedRules: [DIRECT_APPLICATION_START],
  },
  {
    name: "app 直下の entry.ts は Foldkit の view で window を読めない",
    path: "web/src/app/entry.ts",
    source: WINDOW_IN_VIEW_SOURCE,
    expectedRules: [BROWSER_GLOBAL_OUTSIDE_COMMAND, NO_FOLDKIT_OUTSIDE_FOLDKIT_DIRS],
  },
  {
    name: "app の 2 階層下の entry.ts は Foldkit の view で window を読めない",
    path: "web/src/app/account/deep/foldkit/entry.ts",
    source: WINDOW_IN_VIEW_SOURCE,
    expectedRules: [BROWSER_GLOBAL_OUTSIDE_COMMAND],
  },
  {
    name: "application の entry の dir にある entry.ts 以外の file は Foldkit の view で window を読めない",
    path: "web/src/app/auth/other.ts",
    source: WINDOW_IN_VIEW_SOURCE,
    expectedRules: [
      BROWSER_GLOBAL_OUTSIDE_COMMAND,
      NO_FOLDKIT_IN_AUTH_SCREENS,
      NO_FOLDKIT_OUTSIDE_FOLDKIT_DIRS,
    ],
  },
  {
    name: "本番以外の shell の別の dir の main.ts は Foldkit の view で window を読めない",
    path: "web/non-production/sub/main.ts",
    source: WINDOW_IN_VIEW_SOURCE,
    expectedRules: [BROWSER_GLOBAL_OUTSIDE_COMMAND],
  },
  {
    name: "本番以外の shell の main.ts 以外の file は Foldkit の view で window を読めない",
    path: "web/non-production/other.ts",
    source: WINDOW_IN_VIEW_SOURCE,
    expectedRules: [BROWSER_GLOBAL_OUTSIDE_COMMAND],
  },
  {
    name: "application の entry の Date.now を止めるのは taimei の rule だけで、Foldkit の rule は止めない",
    path: "web/src/app/account/foldkit/entry.ts",
    source: DATE_NOW_SOURCE,
    expectedRules: [TIMER_CLOCK_RANDOM_IN_FOLDKIT],
  },
  {
    name: "本番以外の shell の main.ts の Date.now を止めるのは taimei の rule だけで、Foldkit の rule は止めない",
    path: "web/non-production/main.ts",
    source: DATE_NOW_SOURCE,
    expectedRules: [TIMER_CLOCK_RANDOM_IN_FOLDKIT],
  },
  {
    name: "本番以外の shell は型の cast を書けない",
    path: "web/non-production/CastProbe.ts",
    source: "export const asText = (value: unknown) => value as string;",
    expectedRules: [TYPE_ASSERTION],
  },
  {
    name: "web は @/ で import できない",
    path: "web/src/shared/at-alias.ts",
    source: 'import { cn } from "@/shared/utils"; export { cn };',
    expectedRules: ["taimei(no-root-alias-in-web)"],
  },
  {
    name: "route は app/*/route.ts の外で import できない",
    path: "web/src/mfa/foldkit/route-in-domain.ts",
    source: 'import { literal } from "foldkit/route"; export { literal };',
    expectedRules: ["taimei(route-only-in-route-files)"],
  },
  {
    name: "app/*/foldkit/route.ts は route を import できる",
    path: "web/src/app/account/foldkit/route.ts",
    source:
      'import { Route } from "foldkit"; import { literal } from "foldkit/route"; export { literal, Route };',
    expectedRules: [],
  },
  {
    name: "app/*/foldkit/route.ts も web の import の禁止を失わない",
    path: "web/src/app/account/foldkit/route.ts",
    source: 'import { useState } from "react"; export { useState };',
    expectedRules: ["taimei(no-react-in-web)"],
  },
  {
    name: "Foldkit の画面の file も、web の import の禁止を失わない",
    path: "web/src/mfa/foldkit/react-program.ts",
    source:
      'import { Command } from "foldkit"; import { useState } from "react"; export { Command, useState };',
    expectedRules: ["taimei(no-react-in-web)"],
  },
  {
    name: "両方の application が使う通信の client は、directive 無しで effect/http-api を import できる (例外は表の行が持つ)",
    path: "web/src/shared/spa-http-client.ts",
    source: 'import { HttpApiClient } from "effect/http-api"; export { HttpApiClient };',
    expectedRules: [],
  },
  {
    name: "コピーの結果を隠す待ちを仮想の時計で進める scene test は、directive 無しで effect/testing を import できる (例外は表の行が持つ)",
    path: "web/src/account/__tests__/foldkit/Security.scene.test.ts",
    source: 'import { TestClock } from "effect/testing"; export { TestClock };',
    expectedRules: [],
  },
  {
    name: "ほかの画面の test は effect/testing を import できない",
    path: "web/src/company/__tests__/Clock.scene.test.ts",
    source: 'import { TestClock } from "effect/testing"; export { TestClock };',
    expectedRules: ["taimei(effect-subpath-in-web-only-listed)"],
  },
  {
    name: "両方の application が使う通信の client は、Foldkit を import できない",
    path: "web/src/shared/spa-http-client.ts",
    source: 'import { Http } from "foldkit"; export { Http };',
    expectedRules: [NO_FOLDKIT_OUTSIDE_FOLDKIT_DIRS],
  },
  {
    name: "両方の application が使う必須の欄の検査は、Foldkit の subpath を型だけでも import できない",
    path: "web/src/shared/required-field.ts",
    source: 'import type { Dom } from "foldkit/dom"; export type D = Dom;',
    expectedRules: [NO_FOLDKIT_OUTSIDE_FOLDKIT_DIRS],
  },
  {
    name: "両方の application が使う必須の欄の検査は、@foldkit の package を import できない",
    path: "web/src/shared/required-field.ts",
    source: 'import { Button } from "@foldkit/ui"; export { Button };',
    expectedRules: [NO_FOLDKIT_OUTSIDE_FOLDKIT_DIRS],
  },
  {
    name: "shared/foldkit の focusField は、Foldkit を import できる",
    path: "web/src/shared/foldkit/focus-field.ts",
    source: 'import { Dom } from "foldkit"; export { Dom };',
    expectedRules: [],
  },
  {
    name: "両方の application が使う通信の client も、web の import の禁止を失わない",
    path: "web/src/shared/spa-http-client.ts",
    source: 'import { useState } from "react"; export { useState };',
    expectedRules: ["taimei(no-react-in-web)"],
  },
  {
    name: "ほかの web の file は effect/http-api を import できない",
    path: "web/src/mfa/http-api-client.ts",
    source: 'import { HttpApiClient } from "effect/http-api"; export { HttpApiClient };',
    expectedRules: ["taimei(effect-subpath-in-web-only-listed)"],
  },
  {
    name: "web は effect/crypto と effect/persistence を import できる",
    path: "web/src/shared/secure-random.ts",
    source:
      'import { SecureRandom } from "effect/crypto"; import { KeyValueStore } from "effect/persistence"; export { KeyValueStore, SecureRandom };',
    expectedRules: [],
  },
  {
    name: "Foldkit の file は module の階層に let を置けない (Foldkit の recommended)",
    path: "web/src/mfa/foldkit/module-let.ts",
    source: 'import { Command } from "foldkit"; export let counter = 0; export { Command };',
    expectedRules: [MODULE_LEVEL_MUTABLE_STATE],
  },
  {
    name: "web の if は braces を省けない",
    path: "web/src/shared/if-without-braces.ts",
    source: "export const sign = (value: number) => { if (value > 0) return 1; return -1; };",
    expectedRules: [BRACES_REQUIRED],
  },
  {
    name: "web の test 以外は型の cast を書けない",
    path: "web/src/shared/cast.ts",
    source: "export const asText = (value: unknown) => value as string;",
    expectedRules: [TYPE_ASSERTION],
  },
  {
    name: "== で比べられない",
    path: "src/loose-equality.ts",
    source: "export const same = (a: number, b: number) => a == b;",
    expectedRules: [LOOSE_EQUALITY],
  },
  {
    name: "switch の case から次の case へ break なしに進めない",
    path: "src/fallthrough.ts",
    source:
      "export const label = (n: number) => { let text = ''; switch (n) { case 1: text = 'one'; case 2: text += 'two'; break; } return text; };",
    expectedRules: [SWITCH_FALLTHROUGH],
  },
  {
    name: "parseInt に基数を渡さずに呼べない",
    path: "src/parse-int.ts",
    source: "export const parse = (text: string) => parseInt(text);",
    expectedRules: [PARSE_INT_WITHOUT_RADIX],
  },
  {
    name: "require で module を読めない",
    path: "src/commonjs.ts",
    source: 'export const orm = require("drizzle-orm");',
    expectedRules: [COMMONJS],
  },
  {
    name: "eval を書けない",
    path: "src/eval.ts",
    source: "export const run = (code: string) => eval(code);",
    expectedRules: [EVAL],
  },
  {
    name: "e2e の fixture は @/db/testing の外の @/db を値で import できない",
    path: "e2e/fixtures.ts",
    source: 'import { db } from "@/db/client";\nexport { db };',
    expectedRules: ["taimei(db-import-in-e2e-only-db-testing)", DB_IMPORT],
  },
  {
    name: "e2e の fixture は @/db/testing を import できる",
    path: "e2e/fixtures.ts",
    source: 'import { createSeed } from "@/db/testing/seed";\nexport { createSeed };',
    expectedRules: [],
  },
  {
    name: "shebang はコメントとして止めない",
    path: "management/shebang-probe.ts",
    source: "#!/usr/bin/env bun\nexport const a = 1;",
    expectedRules: [],
  },
  {
    name: "each を使わない test file の入れ子の配列は、test 名の行として読まない",
    path: "src/__tests__/rows-probe.test.ts",
    source: 'export const rows = [["AC-001 x", 1]];',
    expectedRules: [],
  },
  {
    name: "each に渡す行の名前に設計書の番号を書けない",
    path: "src/__tests__/each-probe.test.ts",
    source: 'const rows = [["AC-001 x", 1]];\ntest.each(rows)("%s", () => {});',
    expectedRules: ["taimei(no-design-number-in-test-name)"],
  },
  {
    name: "HttpApi の handler が共に使う file は、runtime の context を Layer にできる",
    path: "src/handlers/request-http-api.ts",
    source: "export const l = Layer.effectContext(getRuntime().contextEffect);",
    expectedRules: [],
  },
  {
    name: "SPA の API の file は、runtime の context を自分で Layer にしない (request-http-api.ts の runtimeServices を使う)",
    path: "src/handlers/spa-http-api.ts",
    source: "export const l = Layer.effectContext(getRuntime().contextEffect);",
    expectedRules: ["taimei(no-failing-layer-constructor-in-src)"],
  },
  {
    name: "SPA の API の file でも、決めた service の外の Layer.effect は書けない",
    path: "src/handlers/spa-http-api.ts",
    source: "export const l = Layer.effect(Other, make);",
    expectedRules: ["taimei(no-failing-layer-constructor-in-src)"],
  },
  {
    name: "SPA の API の file は、認証の service の Layer.effect を書ける",
    path: "src/handlers/spa-http-api.ts",
    source: "export const l = Layer.effect(Authenticated, make);",
    expectedRules: [],
  },
  {
    name: "better-auth の失敗の code を key の名前でも読めない",
    path: "src/membership/unauthorized-probe.ts",
    source: "export const codes = { UNAUTHORIZED: 1 };",
    expectedRules: ["taimei(api-error-shape-only-in-auth-wiring)"],
  },
  {
    name: "src/mfa の file で AuthApi.issueSession を呼べない",
    path: "src/mfa/IssueSessionProbe.ts",
    source: "export const r = (api: { issueSession(): void }) => api.issueSession();",
    expectedRules: ["taimei(issue-session-only-in-establish-sign-in)"],
  },
  {
    name: "src/mfa/totp の file で AuthApi.issueSession を呼べない",
    path: "src/mfa/totp/IssueSessionProbe.ts",
    source: "export const r = (api: { issueSession(): void }) => api.issueSession();",
    expectedRules: ["taimei(issue-session-only-in-establish-sign-in)"],
  },
  {
    name: "src/handlers の file で AuthApi.issueSession を呼べない",
    path: "src/handlers/IssueSessionProbe.ts",
    source: "export const r = (api: { issueSession(): void }) => api.issueSession();",
    expectedRules: ["taimei(issue-session-only-in-establish-sign-in)"],
  },
  {
    name: "src/passkey の file で AuthApi.issueSession を呼べない",
    path: "src/passkey/IssueSessionProbe.ts",
    source: "export const r = (api: { issueSession(): void }) => api.issueSession();",
    expectedRules: ["taimei(issue-session-only-in-establish-sign-in)"],
  },
  {
    name: "src 直下 の file で AuthApi.issueSession を呼べない",
    path: "src/IssueSessionProbe.ts",
    source: "export const r = (api: { issueSession(): void }) => api.issueSession();",
    expectedRules: ["taimei(issue-session-only-in-establish-sign-in)"],
  },
  {
    name: "MFA チャレンジの通過の file で AuthApi.issueSession を呼べない",
    path: "src/mfa/totp/complete-login-challenge.ts",
    source: "export const r = (api: { issueSession(): void }) => api.issueSession();",
    expectedRules: ["taimei(issue-session-only-in-establish-sign-in)"],
  },
  {
    name: "ログインの成立の手順の file は AuthApi.issueSession を呼べる",
    path: "src/establish-sign-in.ts",
    source: "export const r = (api: { issueSession(): void }) => api.issueSession();",
    expectedRules: [],
  },
  {
    name: "src/passkey の file は @simplewebauthn/server の値の import を書けない",
    path: "src/passkey/SimpleWebauthnValueProbe.ts",
    source:
      'import { verifyRegistrationResponse } from "@simplewebauthn/server";\nexport const probe = verifyRegistrationResponse;',
    expectedRules: ["taimei(simplewebauthn-import-only-in-webauthn)"],
  },
  {
    name: "src/passkey の file は @simplewebauthn/server の型の import を書けない",
    path: "src/passkey/SimpleWebauthnTypeProbe.ts",
    source:
      'import type { RegistrationResponseJSON } from "@simplewebauthn/server";\nexport type Probe = RegistrationResponseJSON;',
    expectedRules: ["taimei(simplewebauthn-import-only-in-webauthn)"],
  },
  {
    name: "src/passkey の file は @simplewebauthn/server の subpath の値の import を書けない",
    path: "src/passkey/SimpleWebauthnSubpathProbe.ts",
    source:
      'import { isoBase64URL } from "@simplewebauthn/server/helpers";\nexport const probe = isoBase64URL;',
    expectedRules: ["taimei(simplewebauthn-import-only-in-webauthn)"],
  },
  {
    name: "src/handlers の file は @simplewebauthn/server の値の import を書けない",
    path: "src/handlers/SimpleWebauthnValueProbe.ts",
    source:
      'import { verifyRegistrationResponse } from "@simplewebauthn/server";\nexport const probe = verifyRegistrationResponse;',
    expectedRules: ["taimei(simplewebauthn-import-only-in-webauthn)"],
  },
  {
    name: "src/handlers の file は @simplewebauthn/server の型の import を書けない",
    path: "src/handlers/SimpleWebauthnTypeProbe.ts",
    source:
      'import type { RegistrationResponseJSON } from "@simplewebauthn/server";\nexport type Probe = RegistrationResponseJSON;',
    expectedRules: ["taimei(simplewebauthn-import-only-in-webauthn)"],
  },
  {
    name: "web/src の file は @simplewebauthn/server の値の import を書けない",
    path: "web/src/SimpleWebauthnValueProbe.ts",
    source:
      'import { verifyRegistrationResponse } from "@simplewebauthn/server";\nexport const probe = verifyRegistrationResponse;',
    expectedRules: [
      "taimei(no-webauthn-package-in-web)",
      "taimei(simplewebauthn-import-only-in-webauthn)",
    ],
  },
  {
    name: "src/passkey/__tests__ の file は @simplewebauthn/server の値の import を書けない",
    path: "src/passkey/__tests__/SimpleWebauthnValueProbe.test.ts",
    source:
      'import { verifyRegistrationResponse } from "@simplewebauthn/server";\nexport const probe = verifyRegistrationResponse;',
    expectedRules: ["taimei(simplewebauthn-import-only-in-webauthn)"],
  },
  {
    name: "src/passkey/__tests__ の file は @simplewebauthn/server の型の import を書けない",
    path: "src/passkey/__tests__/SimpleWebauthnTypeProbe.test.ts",
    source:
      'import type { RegistrationResponseJSON } from "@simplewebauthn/server";\nexport type Probe = RegistrationResponseJSON;',
    expectedRules: ["taimei(simplewebauthn-import-only-in-webauthn)"],
  },
  {
    name: "検証の入口 src/passkey/webauthn.ts は @simplewebauthn/server を import できる",
    path: "src/passkey/webauthn.ts",
    source:
      'import { verifyRegistrationResponse } from "@simplewebauthn/server";\nexport const probe = verifyRegistrationResponse;',
    expectedRules: [],
  },
  {
    name: "web/src の別の file で PublicKeyCredential.parseCreationOptionsFromJSON を呼べない",
    path: "web/src/account/ParseCreationOptionsProbe.ts",
    source:
      'import { Effect } from "effect";\nexport const probe = (json: PublicKeyCredentialCreationOptionsJSON) => Effect.sync(() => PublicKeyCredential.parseCreationOptionsFromJSON(json));',
    expectedRules: ["taimei(webauthn-call-only-in-passkey-webauthn)"],
  },
  {
    name: "web/src の別の file は、PublicKeyCredential.parseCreationOptionsFromJSON の呼び出しを除いた同じ形なら書ける",
    path: "web/src/account/ParseCreationOptionsWithoutCallProbe.ts",
    source:
      'import { Effect } from "effect";\nexport const probe = (json: unknown) => Effect.sync(() => json);',
    expectedRules: [],
  },
  {
    name: "web/src の別の file で navigator.credentials.create を呼べない",
    path: "web/src/account/CreateCredentialProbe.ts",
    source:
      'import { Effect } from "effect";\nexport const probe = (publicKey: PublicKeyCredentialCreationOptions) => Effect.tryPromise(() => navigator.credentials.create({ publicKey }));',
    expectedRules: ["taimei(webauthn-call-only-in-passkey-webauthn)"],
  },
  {
    name: "web/src の別の file は、navigator.credentials.create の呼び出しを除いた同じ形なら書ける",
    path: "web/src/account/CreateCredentialWithoutCallProbe.ts",
    source:
      'import { Effect } from "effect";\nexport const probe = (publicKey: unknown) => Effect.tryPromise(() => Promise.resolve(publicKey));',
    expectedRules: [],
  },
  {
    name: "fetch を書かない: web/src/company に書くと lint が止める",
    path: "web/src/company/Probe001.ts",
    source: 'export const load = () => fetch("/x");',
    expectedRules: ["taimei(no-fetch-in-web)"],
  },
  {
    name: "SpaHttpClient は Foldkit の file と application の entry だけ: web/src/shared に書くと lint が止める",
    path: "web/src/shared/Probe002.ts",
    source: 'import { SpaHttpClient } from "./spa-http-client"; export const c = SpaHttpClient;',
    expectedRules: ["taimei(spa-http-client-only-in-foldkit-files)"],
  },
  {
    name: "SpaHttpClient は Foldkit の file と application の entry だけ: web/src/shared/foldkit では lint が止めない",
    path: "web/src/shared/foldkit/Probe003.ts",
    source:
      'import { SpaHttpClient } from "../spa-http-client"; import { Command } from "foldkit"; export const c = [SpaHttpClient, Command];',
    expectedRules: [],
  },
  {
    name: "SpaHttpClient は Foldkit の file と application の entry だけ: web/src/app/probe では lint が止めない",
    path: "web/src/app/probe/entry.ts",
    source:
      'import { SpaHttpClient } from "../../shared/spa-http-client"; export const c = SpaHttpClient;',
    expectedRules: [],
  },
  {
    name: "SpaHttpClient は Foldkit の file と application の entry だけ: web/src/company では lint が止めない",
    path: "web/src/company/Probe004.ts",
    source:
      'import type { SpaHttpClient } from "../shared/spa-http-client"; export type C = SpaHttpClient;',
    expectedRules: [],
  },
  {
    name: "effect/http の値の import は書かない: web/src/shared に書くと lint が止める",
    path: "web/src/shared/Probe005.ts",
    source: 'import { HttpClient } from "effect/http"; export const c = HttpClient;',
    expectedRules: ["taimei(no-effect-http-value-import-in-web)"],
  },
  {
    name: "effect/http の値の import は書かない: web/src/shared では lint が止めない",
    path: "web/src/shared/Probe006.ts",
    source:
      'import type { HttpClientError } from "effect/http"; export type E = HttpClientError.HttpClientError;',
    expectedRules: [],
  },
  {
    name: "better-auth の一覧の読み出しは auth-client-read.ts だけ: web/src/account に書くと lint が止める",
    path: "web/src/account/Probe007.ts",
    source: "export const f = (client: { listSessions(): void }) => client.listSessions();",
    expectedRules: ["taimei(auth-client-list-only-in-auth-client-read)"],
  },
  {
    name: "パスキーのログインの API は passkey-sign-in.ts だけ: web/src/auth に書くと lint が止める",
    path: "web/src/auth/PasskeySignInProbe.ts",
    source:
      "export const f = (client: { passkeySignIn: { verify(): void } }) => client.passkeySignIn.verify();",
    expectedRules: ["taimei(passkey-sign-in-only-in-passkey-sign-in)"],
  },
  {
    name: "パスキーのログインの options と verify は passkey-sign-in.ts だけ: web/src/auth に書くと lint が止める",
    path: "web/src/auth/PasskeySignInOptionsProbe.ts",
    source:
      "export const f = (client: { passkeySignIn: { options(): void } }) => client.passkeySignIn.options();",
    expectedRules: ["taimei(passkey-sign-in-only-in-passkey-sign-in)"],
  },
  {
    name: "パスキーのログインの API は passkey-sign-in.ts だけ: effect/ui の形の web/src/passkey/passkey-sign-in.ts では lint が止めない",
    path: "web/src/passkey/passkey-sign-in.ts",
    source:
      "export const f = (client: { passkeySignIn: { verify(): void } }) => client.passkeySignIn.verify();",
    expectedRules: [],
  },
  {
    name: "better-auth の一覧の読み出しは auth-client-read.ts だけ: web/src/account では lint が止めない",
    path: "web/src/account/auth-client-read.ts",
    source: "export const f = (client: { listSessions(): void }) => client.listSessions();",
    expectedRules: [],
  },
  {
    name: "SPA を離れる遷移 (location.replace / assign、Navigation.load): web/src/shared に書くと lint が止める",
    path: "web/src/shared/Probe008.ts",
    source: "export const go = (url: string) => window.location.replace(url);",
    expectedRules: ["taimei(leave-spa-only-in-leave-spa)"],
  },
  {
    name: "SPA を離れる遷移 (location.replace / assign、Navigation.load): web/src/shared では lint が止めない",
    path: "web/src/shared/leave-spa.ts",
    source: "export const go = (url: string) => window.location.replace(url);",
    expectedRules: [],
  },
  {
    name: "SPA を離れる遷移 (location.replace / assign、Navigation.load): web/src/shared では lint が止めない",
    path: "web/src/shared/Probe009.ts",
    source: "export const here = window.location.href;",
    expectedRules: [],
  },
  {
    name: "SPA を離れる遷移 (location.replace / assign、Navigation.load) (location.href への代入): web/src/shared に書くと lint が止める",
    path: "web/src/shared/Probe010.ts",
    source: "export const go = (url: string) => { window.location.href = url; };",
    expectedRules: ["taimei(leave-spa-only-in-leave-spa)"],
  },
  {
    name: "SPA を離れる遷移 (location.replace / assign、Navigation.load) (location.href への代入): web/src/shared では lint が止めない",
    path: "web/src/shared/Probe011.ts",
    source: "export const same = (a: string) => window.location.href === a;",
    expectedRules: [],
  },
  {
    name: "SPA を離れる遷移 (location.replace / assign、Navigation.load) (foldkit/navigation の load の import): web/src/shared に書くと lint が止める",
    path: "web/src/shared/Probe012.ts",
    source: 'import { load } from "foldkit/navigation"; export const go = load;',
    expectedRules: ["taimei(leave-spa-only-in-leave-spa)", NO_FOLDKIT_OUTSIDE_FOLDKIT_DIRS],
  },
  {
    name: "cause を捨てる onFailure: web/src/company に書くと lint が止める",
    path: "web/src/company/Probe013.ts",
    source: "export const handlers = { onSuccess: () => 1, onFailure: () => 0 };",
    expectedRules: ["taimei(no-ignored-cause-in-web)"],
  },
  {
    name: "cause を捨てる onFailure: web/src/company では lint が止めない",
    path: "web/src/company/Probe014.ts",
    source: "export const handlers = { onFailure: (cause: unknown) => String(cause) };",
    expectedRules: [],
  },
  {
    name: "orElseSucceed を書かない: web/src/company に書くと lint が止める",
    path: "web/src/company/Probe015.ts",
    source: "export const r = Effect.orElseSucceed;",
    expectedRules: ["taimei(no-or-else-succeed)"],
  },
  {
    name: "sign-out は auth/sign-out.ts だけ: web/src/account に書くと lint が止める",
    path: "web/src/account/Probe016.ts",
    source: "export const f = (client: { signOut(): void }) => client.signOut();",
    expectedRules: ["taimei(sign-out-only-in-sign-out)"],
  },
  {
    name: "sign-out は auth/sign-out.ts だけ: web/src/account では lint が止めない",
    path: "web/src/account/Probe017.ts",
    source: "export const f = (model: { signOut: number }) => model.signOut;",
    expectedRules: [],
  },
  {
    name: "失敗の _tag の判定は failure-message.ts に集める: web/src/company に書くと lint が止める",
    path: "web/src/company/Probe018.ts",
    source: "export const f = (c: Cause.Cause<unknown>) => Cause.findErrorOption(c);",
    expectedRules: ["taimei(cause-lookup-only-in-failure-message)"],
  },
  {
    name: "失敗の _tag の判定は failure-message.ts に集める: web/src/shared では lint が止めない",
    path: "web/src/shared/failure-message.ts",
    source: "export const f = (c: Cause.Cause<unknown>) => Cause.findErrorOption(c);",
    expectedRules: [],
  },
  {
    name: "src で APP_ENV を読むのは sentry-options.ts だけ: src/membership に書くと lint が止める",
    path: "src/membership/Probe019.ts",
    source: 'export const secure = process.env.APP_ENV === "production";',
    expectedRules: ["taimei(app-env-only-in-sentry-options)"],
  },
  {
    name: "src で APP_ENV を読むのは sentry-options.ts だけ: src では lint が止めない",
    path: "src/sentry-options.ts",
    source: 'export const secure = process.env.APP_ENV === "production";',
    expectedRules: [],
  },
  {
    name: "web/src は vite の build の mode を読まない: web/src/shared に書くと lint が止める",
    path: "web/src/shared/Probe020.ts",
    source: "export const isProduction = import.meta.env.PROD;",
    expectedRules: ["taimei(no-build-mode-in-web)"],
  },
  {
    name: "web/src は vite の build の mode を読まない: web/src/shared では lint が止めない",
    path: "web/src/shared/Probe021.ts",
    source: "export const token = import.meta.env.VITE_CANARY_TOKEN_ID;",
    expectedRules: [],
  },
  {
    name: "handlers に runInTransaction が出ない: src/handlers に書くと lint が止める",
    path: "src/handlers/Probe022.ts",
    source: "export const r = () => runInTransaction(async () => 1);",
    expectedRules: ["taimei(run-in-transaction-only-in-transaction)"],
  },
  {
    name: "handlers に runInTransaction が出ない: src では lint が止めない",
    path: "src/transaction.ts",
    source: "export const r = () => runInTransaction(async () => 1);",
    expectedRules: [],
  },
  {
    name: "SPA の API (/api/account、/api/mfa) を Hono に直接登録しない: src/handlers に書くと lint が止める",
    path: "src/handlers/Probe023.ts",
    source:
      'export const register = (app: { get(path: string): void }) => app.get("/api/account/memberships");',
    expectedRules: ["taimei(spa-api-path-only-in-contract)"],
  },
  {
    name: "SPA の API (/api/account、/api/mfa) を Hono に直接登録しない: src/account では lint が止めない",
    path: "src/account/Probe024-contract.ts",
    source: 'export const path = "/api/account/memberships";',
    expectedRules: [],
  },
  {
    name: "/api/* の全体に載せる middleware の wildcard は SPA の API の path でないので、src に書いても lint が止めない",
    path: "src/Probe024b.ts",
    source: 'export const register = (app: { use(path: string): void }) => app.use("/api/*");',
    expectedRules: [],
  },
  {
    name: "/api/* の wildcard を middleware の use の外で書く (catch-all の route を Hono に直接登録する) と、lint が止める",
    path: "src/Probe024c.ts",
    source:
      'export const register = (app: { all(path: string, handler: () => void): void }) => app.all("/api/*", () => {});',
    expectedRules: ["taimei(spa-api-path-only-in-contract)"],
  },

  {
    name: "HttpApi の handler は HttpServerResponse を直接組まない: src/handlers に書くと lint が止める",
    path: "src/handlers/Probe025-http-api.ts",
    source:
      'import { HttpServerResponse } from "effect/http"; export const r = HttpServerResponse.json({});',
    expectedRules: ["taimei(no-raw-http-response-in-handlers)"],
  },
  {
    name: "HttpApi の handler は HttpServerResponse を直接組まない: src/handlers では lint が止めない",
    path: "src/handlers/Probe026-http-api.ts",
    source:
      'import { HttpServerResponse } from "effect/http"; export const r = HttpServerResponse.mergeCookies;',
    expectedRules: [],
  },
  {
    name: "SPA の handler は repository の port を値として import しない: src/handlers に書くと lint が止める",
    path: "src/handlers/Probe027-http-api.ts",
    source: 'import { AccountPorts } from "../account/ports"; export const p = AccountPorts;',
    expectedRules: ["taimei(port-import-only-in-reading-transport)"],
  },
  {
    name: "SPA の handler は repository の port を値として import しない: src/handlers では lint が止めない",
    path: "src/handlers/Probe028-http-api.ts",
    source: 'import type { AccountPorts } from "../account/ports"; export type P = AccountPorts;',
    expectedRules: [],
  },
  {
    name: "db/ は effect を import しない: db/repositories に書くと lint が止める",
    path: "db/repositories/Probe029.ts",
    source: 'import { Effect } from "effect"; export const e = Effect;',
    expectedRules: ["taimei(no-effect-in-db)"],
  },
  {
    name: "db/ は effect を import しない: db/repositories に書くと lint が止める",
    path: "db/repositories/Probe030.ts",
    source: 'import type { Effect } from "effect"; export type E = Effect<void>;',
    expectedRules: ["taimei(no-effect-in-db)"],
  },
  {
    name: "web/src の effect の subpath は http・crypto・persistence だけ: web/src/shared に書くと lint が止める",
    path: "web/src/shared/Probe031.ts",
    source: 'import { Schema } from "effect/Schema"; export const s = Schema;',
    expectedRules: ["taimei(effect-subpath-in-web-only-listed)"],
  },
  {
    name: "web/src の effect の subpath は http・crypto・persistence だけ: web/src/shared では lint が止めない",
    path: "web/src/shared/Probe032.ts",
    source:
      'import type { HttpClientError } from "effect/http"; export type E = HttpClientError.HttpClientError;',
    expectedRules: [],
  },
  {
    name: "effect/http-api は SpaHttpClient の file だけ: web/src/company に書くと lint が止める",
    path: "web/src/company/Probe033.ts",
    source: 'import { HttpApiClient } from "effect/http-api"; export const c = HttpApiClient;',
    expectedRules: ["taimei(effect-subpath-in-web-only-listed)"],
  },
  {
    name: "effect/http-api は SpaHttpClient の file だけ: web/src/shared では lint が止めない",
    path: "web/src/shared/spa-http-client.ts",
    source: 'import { HttpApiClient } from "effect/http-api"; export const c = HttpApiClient;',
    expectedRules: [],
  },
  {
    name: "パスキーの提供元の表は一覧と通知の表示だけが読む: 登録の use case に書くと lint が止める",
    path: "src/passkey/Probe495.ts",
    source:
      'import { passkeyProviderNameOf } from "./passkey-providers"; export const n = passkeyProviderNameOf;',
    expectedRules: ["taimei(passkey-provider-only-for-display)"],
  },
  {
    name: "パスキーの提供元の表は一覧と通知の表示だけが読む: 型だけの import も lint が止める",
    path: "src/handlers/Probe496.ts",
    source:
      'import type { passkeyProviderNameOf } from "../passkey/passkey-providers"; export type N = typeof passkeyProviderNameOf;',
    expectedRules: ["taimei(passkey-provider-only-for-display)"],
  },
  {
    name: "パスキーの提供元の表は一覧と通知の表示だけが読む: 一覧の use case では lint が止めない",
    path: "src/passkey/list-passkeys.ts",
    source:
      'import { passkeyProviderNameOf } from "./passkey-providers"; export const n = passkeyProviderNameOf;',
    expectedRules: [],
  },
  {
    name: "パスキーの提供元の表は一覧と通知の表示だけが読む: 通知では lint が止めない",
    path: "src/passkey/notify-passkey-change.ts",
    source:
      'import { passkeyProviderNameOf } from "./passkey-providers"; export const n = passkeyProviderNameOf;',
    expectedRules: [],
  },
  {
    name: "db/repositories と db/transaction の runtime import は限る: src/membership に書くと lint が止める",
    path: "src/membership/Probe034.ts",
    source: 'import * as repo from "@/db/repositories/membership"; export const r = repo;',
    expectedRules: ["taimei(repository-import-only-in-wiring)"],
  },
  {
    name: "db/repositories と db/transaction の runtime import は限る: src/membership では lint が止めない",
    path: "src/membership/wiring.ts",
    source: 'import * as repo from "@/db/repositories/membership"; export const r = repo;',
    expectedRules: [],
  },
  {
    name: "db/repositories と db/transaction の runtime import は限る: src/membership では lint が止めない",
    path: "src/membership/Probe035.ts",
    source:
      'import type { MembershipRow } from "@/db/repositories/membership"; export type R = MembershipRow;',
    expectedRules: [],
  },
  {
    name: "runInTransaction の直呼びは transaction.ts だけ: src/handlers に書くと lint が止める",
    path: "src/handlers/Probe036.ts",
    source: "export const r = () => runInTransaction(async () => 1);",
    expectedRules: ["taimei(run-in-transaction-only-in-transaction)"],
  },
  {
    name: "runInTransaction の直呼びは transaction.ts だけ: src では lint が止めない",
    path: "src/transaction.ts",
    source: "export const r = () => runInTransaction(async () => 1);",
    expectedRules: [],
  },
  {
    name: "Promise.all の直呼びが 0: src/membership に書くと lint が止める",
    path: "src/membership/Probe037.ts",
    source: "export const r = () => Promise.all([1, 2]);",
    expectedRules: ["taimei(no-promise-all)"],
  },
  {
    name: "runBackground は background.ts だけ: src/membership に書くと lint が止める",
    path: "src/membership/Probe038.ts",
    source: "export const r = () => runBackground(1);",
    expectedRules: ["taimei(run-background-only-in-background)"],
  },
  {
    name: "runBackground は background.ts だけ: src では lint が止めない",
    path: "src/background.ts",
    source: "export const r = () => runBackground(1);",
    expectedRules: [],
  },
  {
    name: "Sentry facade の直呼びは sentry.ts と client-facing-error.ts だけ: src/membership に書くと lint が止める",
    path: "src/membership/Probe039.ts",
    source: "export const r = (e: unknown) => Sentry.captureException(e);",
    expectedRules: ["taimei(sentry-capture-only-in-sentry-facade)"],
  },
  {
    name: "Sentry facade の直呼びは sentry.ts と client-facing-error.ts だけ: src では lint が止めない",
    path: "src/sentry.ts",
    source: "export const r = (e: unknown) => Sentry.captureException(e);",
    expectedRules: [],
  },
  {
    name: "MFA とパスキーの通知メールは notifier だけが送る: passkey の use case に書くと lint が止める",
    path: "src/passkey/Probe498.ts",
    source:
      "export const r = (sender: { sendPasskeyChanged(): void }) => sender.sendPasskeyChanged();",
    expectedRules: ["taimei(security-notification-only-in-notifiers)"],
  },
  {
    name: "MFA とパスキーの通知メールは notifier だけが送る: MFA の notifier では lint が止めない",
    path: "src/mfa/notification-adapter.ts",
    source: "export const r = (sender: { sendMfaEnabled(): void }) => sender.sendMfaEnabled();",
    expectedRules: [],
  },
  {
    name: "audit log の書き込みは audit/append.ts だけ: src/company に書くと lint が止める",
    path: "src/company/Probe040.ts",
    source: "export const r = (repo: { appendAuditLog(): void }) => repo.appendAuditLog();",
    expectedRules: ["taimei(audit-append-only-in-append)"],
  },
  {
    name: "audit log の書き込みは audit/append.ts だけ: src/audit では lint が止めない",
    path: "src/audit/append.ts",
    source: "export const r = (repo: { appendAuditLog(): void }) => repo.appendAuditLog();",
    expectedRules: [],
  },
  {
    name: "silent な fold: orElseSucceed: src/membership に書くと lint が止める",
    path: "src/membership/Probe041.ts",
    source: "export const r = Effect.orElseSucceed;",
    expectedRules: ["taimei(no-or-else-succeed)"],
  },
  {
    name: "silent な fold: Effect.ignore: src/membership に書くと lint が止める",
    path: "src/membership/Probe042.ts",
    source: "export const r = Effect.ignore;",
    expectedRules: ["taimei(no-effect-ignore)"],
  },
  {
    name: "silent な fold: Effect.ignore: src/membership では lint が止めない",
    path: "src/membership/Probe043.ts",
    source: "export const r = Effect.ignoreLogged;",
    expectedRules: [],
  },
  {
    name: "Effect.logError は email/client.ts だけ: src/membership に書くと lint が止める",
    path: "src/membership/Probe044.ts",
    source: 'export const r = Effect.logError("x");',
    expectedRules: ["taimei(log-error-only-in-email-client)"],
  },
  {
    name: "Effect.logError は email/client.ts だけ: src/email では lint が止めない",
    path: "src/email/client.ts",
    source: 'export const r = Effect.logError("x");',
    expectedRules: [],
  },
  {
    name: "captureCause の直呼びは fail-closed / void の 11 file だけ: src/membership に書くと lint が止める",
    path: "src/membership/Probe045.ts",
    source: "export const r = captureCause({ cause: 1 });",
    expectedRules: ["taimei(capture-cause-only-in-listed-files)"],
  },
  {
    name: "captureCause の直呼びは fail-closed / void の 11 file だけ: src/membership では lint が止めない",
    path: "src/membership/Probe046.ts",
    source: "export const r = captureCauseAs(null, {});",
    expectedRules: [],
  },
  {
    name: "incrementRateWindow は attempt-budget だけ: src/membership に書くと lint が止める",
    path: "src/membership/Probe047.ts",
    source: 'export const r = incrementRateWindow("k");',
    expectedRules: ["taimei(increment-rate-window-only-in-attempt-budget)"],
  },
  {
    name: "incrementRateWindow は attempt-budget だけ: src では lint が止めない",
    path: "src/ttl-store.ts",
    source: 'export const r = incrementRateWindow("k");',
    expectedRules: [],
  },
  {
    name: "招待の状態の文字列は src/invitation/policy.ts だけ: web/src/invitation に書くと lint が止める",
    path: "web/src/invitation/Probe644.ts",
    source: 'export const pending = (status: string) => status === "PENDING";',
    expectedRules: ["taimei(invitation-status-only-in-invitation-policy)"],
  },
  {
    name: "招待の状態の文字列は src/invitation/policy.ts だけ: src/invitation/policy.ts では lint が止めない",
    path: "src/invitation/policy.ts",
    source: 'export const pending = (status: string) => status === "PENDING";',
    expectedRules: [],
  },
  {
    name: "招待の token の key は sign-in-params.ts と accept-path.ts だけ: src/handlers に書くと lint が止める",
    path: "src/handlers/Probe650.ts",
    source: 'export const token = (url: URL) => url.searchParams.get("invitation_token");',
    expectedRules: ["taimei(invitation-token-key-only-in-sign-in-params-and-accept-path)"],
  },
  {
    name: "招待の token の key は sign-in-params.ts と accept-path.ts だけ: web/src に書くと lint が止める",
    path: "web/src/auth/Probe650.ts",
    source: 'export const token = (url: URL) => url.searchParams.get("invitation_token");',
    expectedRules: ["taimei(invitation-token-key-only-in-sign-in-params-and-accept-path)"],
  },
  {
    name: "招待の token の key は sign-in-params.ts と accept-path.ts だけ: src/invitation/accept-path.ts では lint が止めない",
    path: "src/invitation/accept-path.ts",
    source: 'export const token = (url: URL) => url.searchParams.get("invitation_token");',
    expectedRules: [],
  },
  {
    name: "招待の token の key は sign-in-params.ts と accept-path.ts だけ: src/sign-in-params.ts では lint が止めない",
    path: "src/sign-in-params.ts",
    source: 'export const token = (url: URL) => url.searchParams.get("invitation_token");',
    expectedRules: [],
  },
  {
    name: "membership 行の増減と role 変更は apply-change だけ: src/company に書くと lint が止める",
    path: "src/company/Probe048.ts",
    source: "export const r = (repo: { insertMembership(): void }) => repo.insertMembership();",
    expectedRules: ["taimei(membership-write-only-in-apply-change)"],
  },
  {
    name: "membership 行の増減と role 変更は apply-change だけ: src/membership では lint が止めない",
    path: "src/membership/apply-change.ts",
    source: "export const r = (repo: { insertMembership(): void }) => repo.insertMembership();",
    expectedRules: [],
  },
  {
    name: "company を結ぶ時は activeCompanyOfMembership を渡す: 渡さない結合は lint が止める",
    path: "db/repositories/Probe646a.ts",
    source:
      "export const r = (q: { innerJoin(a: unknown, b: unknown): void }, company: unknown, on: unknown) => q.innerJoin(company, on);",
    expectedRules: ["taimei(company-join-only-with-active-company)"],
  },
  {
    name: "company を結ぶ時は activeCompanyOfMembership を渡す: 渡す結合は lint が止めない",
    path: "db/repositories/Probe646b.ts",
    source:
      "export const r = (q: { innerJoin(a: unknown, b: unknown): void }, company: unknown, activeCompanyOfMembership: unknown) => q.innerJoin(company, activeCompanyOfMembership);",
    expectedRules: [],
  },
  {
    name: "事業所の状態の文字列は active-company と policy だけ: src/company の別の file に書くと lint が止める",
    path: "src/company/Probe646c.ts",
    source: 'export const isActive = (status: string) => status === "ACTIVE";',
    expectedRules: ["taimei(company-activation-status-only-in-active-company)"],
  },
  {
    name: "事業所の状態の文字列は active-company と policy だけ: src/company/policy.ts では lint が止めない",
    path: "src/company/policy.ts",
    source: 'export const isActive = (status: string) => status === "ACTIVE";',
    expectedRules: [],
  },
  {
    name: "現在の事業所の書き込みは current-company だけ: src/company に書くと lint が止める",
    path: "src/company/Probe049.ts",
    source:
      "export const r = (repo: { updateUserLastUsedCompany(): void }) => repo.updateUserLastUsedCompany();",
    expectedRules: ["taimei(last-used-company-write-only-in-current-company)"],
  },
  {
    name: "現在の事業所の書き込みは current-company だけ: src/membership では lint が止めない",
    path: "src/membership/current-company.ts",
    source:
      "export const r = (repo: { updateUserLastUsedCompany(): void }) => repo.updateUserLastUsedCompany();",
    expectedRules: [],
  },
  {
    name: "user 行の lastUsedCompanyId は列を読む file だけ: src/handlers に書くと lint が止める",
    path: "src/handlers/Probe652.ts",
    source:
      "export const r = (row: { lastUsedCompanyId: string | null }) => row.lastUsedCompanyId;",
    expectedRules: ["taimei(last-used-company-column-only-in-listed-files)"],
  },
  {
    name: "user 行の lastUsedCompanyId は列を読む file だけ: src/membership/current-company.ts では lint が止めない",
    path: "src/membership/current-company.ts",
    source:
      "export const r = (row: { lastUsedCompanyId: string | null }) => row.lastUsedCompanyId;",
    expectedRules: [],
  },
  {
    name: "settleCause / captureThrown は adapter と better-auth の結線だけ: src/membership に書くと lint が止める",
    path: "src/membership/Probe050.ts",
    source: "export const r = settleCause(1);",
    expectedRules: ["taimei(settle-cause-only-in-adapters)"],
  },
  {
    name: "settleCause / captureThrown は adapter と better-auth の結線だけ: src/handlers では lint が止めない",
    path: "src/handlers/run-route.ts",
    source: "export const r = settleCause(1);",
    expectedRules: [],
  },
  {
    name: "settleCause / captureThrown は adapter と better-auth の結線だけ: SPA の API の file に書くと lint が止める",
    path: "src/handlers/spa-http-api.ts",
    source: "export const r = settleCause(1);",
    expectedRules: ["taimei(settle-cause-only-in-adapters)"],
  },
  {
    name: "HttpApi の reporter を ErrorReporter.make で作ると lint が止める",
    path: "src/handlers/Probe687.ts",
    source: "export const r = ErrorReporter.make(() => {});",
    expectedRules: ["taimei(error-reporter-only-in-reporter-http-api)"],
  },
  {
    name: "handler が ErrorReporter.layer で reporter を登録すると lint が止める",
    path: "src/handlers/spa-http-api.ts",
    source: "export const l = ErrorReporter.layer([]);",
    expectedRules: ["taimei(error-reporter-only-in-reporter-http-api)"],
  },
  {
    name: "HttpApi の handler が HttpRouter.toWebHandler を直に呼ぶと lint が止める",
    path: "src/handlers/consumer-http-api.ts",
    source: "export const h = HttpRouter.toWebHandler(routes);",
    expectedRules: ["taimei(to-web-handler-only-in-web-handler-http-api)"],
  },
  {
    name: "HttpApi の handler が HttpRouter から取り出した toWebHandler を呼んでも lint が止める",
    path: "src/handlers/spa-http-api.ts",
    source: "const { toWebHandler } = HttpRouter;\nexport const h = toWebHandler(routes);",
    expectedRules: ["taimei(to-web-handler-only-in-web-handler-http-api)"],
  },
  {
    name: "HttpApi の handler が HttpEffect.toWebHandlerLayerWith で web handler を作っても lint が止める",
    path: "src/handlers/company-http-api.ts",
    source: "export const h = HttpEffect.toWebHandlerLayerWith(layer, options);",
    expectedRules: ["taimei(to-web-handler-only-in-web-handler-http-api)"],
  },
  {
    name: "本番以外の入口が HttpRouter.toWebHandler を直に呼ぶと lint が止める",
    path: "testing/Probe742.ts",
    source: "export const h = HttpRouter.toWebHandler(routes);",
    expectedRules: ["taimei(to-web-handler-only-in-web-handler-http-api)"],
  },
  {
    name: "handler が parseClientFacingError を直に呼ぶと lint が止める",
    path: "src/handlers/Probe738.ts",
    source: "export const c = parseClientFacingError(e);",
    expectedRules: ["taimei(parse-client-facing-error-only-in-client-facing-error)"],
  },
  {
    name: "client-facing-error.ts は parseClientFacingError を定義して呼べる",
    path: "src/handlers/client-facing-error.ts",
    source:
      "export const parseClientFacingError = (e: unknown) => e;\nexport const c = parseClientFacingError(1);",
    expectedRules: [],
  },
  {
    name: "web-handler-http-api.ts は HttpRouter.toWebHandler で web handler を作れる",
    path: "src/handlers/web-handler-http-api.ts",
    source: "export const h = HttpRouter.toWebHandler(routes);",
    expectedRules: [],
  },
  {
    name: "reporter-http-api.ts は ErrorReporter で reporter を組んで登録できる",
    path: "src/handlers/reporter-http-api.ts",
    source:
      "export const l = ErrorReporter.layer([{ [ErrorReporter.TypeId]: ErrorReporter.TypeId }]);",
    expectedRules: [],
  },
  {
    name: "authApiLayer は run-route.ts だけ (識別子): src/handlers に書くと lint が止める",
    path: "src/handlers/Probe051.ts",
    source: "export const layer = authApiLayer;",
    expectedRules: ["taimei(auth-api-layer-only-in-run-route)"],
  },
  {
    name: "authApiLayer は run-route.ts だけ (識別子): src/handlers では lint が止めない",
    path: "src/handlers/run-route.ts",
    source: "export const layer = authApiLayer;",
    expectedRules: [],
  },
  {
    name: "authApiLayer を production で set しない (key の文字列): src/handlers に書くと lint が止める",
    path: "src/handlers/Probe052.ts",
    source:
      'export const set = (c: { set(k: string, v: unknown): void }) => c.set("authApiLayer", 1);',
    expectedRules: ["taimei(auth-api-layer-only-in-run-route)"],
  },
  {
    name: "authApiLayer を production で set しない (key の文字列): src/handlers では lint が止めない",
    path: "src/handlers/run-route.ts",
    source: 'export const get = (c: { get(k: string): unknown }) => c.get("authApiLayer");',
    expectedRules: [],
  },
  {
    name: "better-auth の auth instance を値で import するのは app.ts と auth-wiring.ts だけ: src/membership に書くと lint が止める",
    path: "src/membership/Probe053.ts",
    source: 'import { auth } from "../auth"; export const a = auth;',
    expectedRules: [
      "taimei(auth-instance-import-only-in-app-and-auth-wiring)",
      "taimei(auth-module-import-only-in-entry-files)",
    ],
  },
  {
    name: "better-auth の auth instance を値で import するのは app.ts と auth-wiring.ts だけ: src では lint が止めない",
    path: "src/boot.ts",
    source: 'import { initAuth } from "./auth"; export const a = initAuth;',
    expectedRules: [],
  },
  {
    name: "auth module を値で import するのは app.ts・auth-wiring.ts・boot.ts だけ: src/membership に書くと lint が止める",
    path: "src/membership/Probe054.ts",
    source: 'import { initAuth } from "../auth"; export const a = initAuth;',
    expectedRules: ["taimei(auth-module-import-only-in-entry-files)"],
  },
  {
    name: "auth module を値で import するのは app.ts・auth-wiring.ts・boot.ts だけ: src/membership では lint が止めない",
    path: "src/membership/Probe055.ts",
    source: 'import type { Auth } from "../auth"; export type A = Auth;',
    expectedRules: [],
  },
  {
    name: "initRuntime と initAuth を呼ぶのは boot.ts だけ: management に書くと lint が止める",
    path: "management/Probe056.ts",
    source: "export const r = initRuntime(1);",
    expectedRules: ["taimei(init-runtime-only-in-boot)"],
  },
  {
    name: "initRuntime と initAuth を呼ぶのは boot.ts だけ: src では lint が止めない",
    path: "src/boot.ts",
    source: "export const r = initRuntime(1);",
    expectedRules: [],
  },
  {
    name: "AuthApi.issueSession はログインの成立の手順 establish-sign-in.ts だけ: src/mfa に書くと lint が止める",
    path: "src/mfa/Probe057.ts",
    source: "export const r = (api: { issueSession(): void }) => api.issueSession();",
    expectedRules: ["taimei(issue-session-only-in-establish-sign-in)"],
  },
  {
    name: "ログインの成立の手順を import するのは資格情報の検証を終えた complete-login-challenge.ts だけ: src/handlers に書くと lint が止める",
    path: "src/handlers/Probe058.ts",
    source:
      'import { establishSignIn } from "../establish-sign-in"; export const r = establishSignIn;',
    expectedRules: ["taimei(establish-sign-in-only-after-credential-check)"],
  },
  {
    name: "ログインの成立の手順を import するのは資格情報の検証を終えた complete-login-challenge.ts だけ: src/passkey に書くと lint が止める",
    path: "src/passkey/Probe059.ts",
    source: 'export const load = () => import("../establish-sign-in");',
    expectedRules: ["taimei(establish-sign-in-only-after-credential-check)"],
  },
  {
    name: "ログインの成立の手順を import するのは資格情報の検証を終えた complete-login-challenge.ts だけ: testing に書くと lint が止める",
    path: "testing/Probe060.ts",
    source: 'import * as signIn from "../src/establish-sign-in"; export const r = signIn;',
    expectedRules: ["taimei(establish-sign-in-only-after-credential-check)"],
  },
  {
    name: "ログインの成立の手順を import するのは資格情報の検証を終えた complete-login-challenge.ts だけ: src/mfa/totp では lint が止めない",
    path: "src/mfa/totp/complete-login-challenge.ts",
    source:
      'import { establishSignIn } from "../../establish-sign-in"; export const r = establishSignIn;',
    expectedRules: [],
  },
  {
    name: "AuthApi.getSession は session-check.ts だけ: src/membership に書くと lint が止める",
    path: "src/membership/Probe061.ts",
    source: "export const r = (api: { getSession(): void }) => api.getSession();",
    expectedRules: ["taimei(get-session-only-in-session-check)"],
  },
  {
    name: "AuthApi.getSession は session-check.ts だけ: src では lint が止めない",
    path: "src/session-check.ts",
    source: "export const r = (api: { getSession(): void }) => api.getSession();",
    expectedRules: [],
  },
  {
    name: "古い session の判定 (signOut) は session-check.ts だけ: src/handlers に書くと lint が止める",
    path: "src/handlers/Probe148.ts",
    source: "export const r = (api: { signOut(): void }) => api.signOut();",
    expectedRules: ["taimei(stale-session-only-in-session-check)"],
  },
  {
    name: "古い session の判定 (revision の比較) は session-check.ts だけ: src/handlers に書くと lint が止める",
    path: "src/handlers/Probe149.ts",
    source:
      "export const r = (s: { user: { revision: number } }, user: { revision: number }) => s.user.revision !== user.revision;",
    expectedRules: ["taimei(stale-session-only-in-session-check)"],
  },
  {
    name: "古い session の判定は session-check.ts だけ: src では lint が止めない",
    path: "src/session-check.ts",
    source:
      "export const r = (api: { signOut(): void }, user: { revision: number }) => [api.signOut(), user.revision];",
    expectedRules: [],
  },
  {
    name: "better-auth の APIError の形を読むのは auth-wiring.ts だけ (member): src/membership に書くと lint が止める",
    path: "src/membership/Probe062.ts",
    source: "export const code = (cause: { body: { code: string } }) => cause.body.code;",
    expectedRules: ["taimei(api-error-shape-only-in-auth-wiring)"],
  },
  {
    name: "better-auth の APIError の形を読むのは auth-wiring.ts だけ (member): src では lint が止めない",
    path: "src/auth-wiring.ts",
    source: "export const code = (cause: { body: { code: string } }) => cause.body.code;",
    expectedRules: [],
  },
  {
    name: "better-auth の APIError の形を読むのは auth-wiring.ts だけ (member) (UNAUTHORIZED の文字列): src/membership に書くと lint が止める",
    path: "src/membership/Probe063.ts",
    source: 'export const code = "UNAUTHORIZED";',
    expectedRules: ["taimei(api-error-shape-only-in-auth-wiring)"],
  },
  {
    name: "better-auth の APIError の形を読むのは auth-wiring.ts だけ (member) (UNAUTHORIZED の文字列): src では lint が止めない",
    path: "src/auth-wiring.ts",
    source: 'export const code = "UNAUTHORIZED";',
    expectedRules: [],
  },
  {
    name: "src の test の @/db runtime import は test-db.ts だけ: src/membership/__tests__ に書くと lint が止める",
    path: "src/membership/__tests__/Probe064.ts",
    source: 'import { db } from "@/db/client"; export const d = db;',
    expectedRules: [
      "taimei(db-import-in-src-tests-only-in-test-db)",
      "taimei(db-value-import-only-in-db-in-tests)",
    ],
  },
  {
    name: "src の test の @/db runtime import は test-db.ts だけ: src/membership/__tests__ では lint が止めない",
    path: "src/membership/__tests__/Probe065.ts",
    source: 'import type { UserRow } from "@/db/schema"; export type U = UserRow;',
    expectedRules: [],
  },
  {
    name: "e2e の @/db runtime import は db/testing/* だけ: e2e に書くと lint が止める",
    path: "e2e/Probe066.ts",
    source: 'import { db } from "@/db/client"; export const d = db;',
    expectedRules: ["taimei(db-import-in-e2e-only-db-testing)", "taimei(db-import-only-in-db)"],
  },
  {
    name: "e2e の @/db runtime import は db/testing/* だけ: e2e では lint が止めない",
    path: "e2e/fixtures.ts",
    source: 'import { createSeed } from "@/db/testing/seed"; export const s = createSeed;',
    expectedRules: [],
  },
  {
    name: "e2e の @/db runtime import は fixtures.ts だけ: e2e に書くと lint が止める",
    path: "e2e/Probe067.ts",
    source: 'import { createSeed } from "@/db/testing/seed"; export const s = createSeed;',
    expectedRules: ["taimei(db-testing-import-only-in-listed-files)"],
  },
  {
    name: "e2e の @/db runtime import は fixtures.ts だけ: e2e では lint が止めない",
    path: "e2e/fixtures.ts",
    source: 'import { createSeed } from "@/db/testing/seed"; export const s = createSeed;',
    expectedRules: [],
  },
  {
    name: "src の Layer constructor は succeed / mergeAll / provide と allowedMatches に書いた file の式だけ: src/membership に書くと lint が止める",
    path: "src/membership/Probe068.ts",
    source: "export const l = Layer.effect(Service, make);",
    expectedRules: ["taimei(no-failing-layer-constructor-in-src)"],
  },
  {
    name: "src の Layer constructor は succeed / mergeAll / provide と allowedMatches に書いた file の式だけ: src/membership では lint が止めない",
    path: "src/membership/Probe069.ts",
    source: "export const l = Layer.succeed(Service, value);",
    expectedRules: [],
  },
  {
    name: "src の Layer constructor は succeed / mergeAll / provide と allowedMatches に書いた file の式だけ: src/membership では lint が止めない",
    path: "src/membership/Probe070.ts",
    source: "export const m = Layer.mergeAll(a, b);",
    expectedRules: [],
  },
  {
    name: "directive 以外のコメントが 0 件: src/membership に書くと lint が止める",
    path: "src/membership/Probe071.ts",
    source: "export const x = 1; // note",
    expectedRules: ["taimei(no-code-comment)"],
  },
  {
    name: "directive 以外のコメントが 0 件: src/membership では lint が止めない",
    path: "src/membership/Probe072.ts",
    source: 'export const url = "http://example.com";',
    expectedRules: [],
  },
  {
    name: "directive 以外のコメントが 0 件: src/membership では lint が止めない",
    path: "src/membership/Probe073.ts",
    source: '/// <reference types="vite/client" />',
    expectedRules: [],
  },
  {
    name: "directive 以外のコメントが 0 件: src/membership では lint が止めない",
    path: "src/membership/Probe074.ts",
    source: "// oxlint-disable-next-line no-unused-vars -- 理由\nconst y = 1;",
    expectedRules: [],
  },
  {
    name: "directive 以外のコメントが 0 件: web/src/shared では lint が止めない",
    path: "web/src/shared/Probe075.ts",
    source: 'export const v = import(/* @vite-ignore */ "x");',
    expectedRules: [],
  },
  {
    name: "test 名と .each の行ラベルに設計書の番号が無い: src/membership/__tests__ に書くと lint が止める",
    path: "src/membership/__tests__/Probe076.test.ts",
    source: 'test("AC-001: 失敗を返す", () => {});',
    expectedRules: ["taimei(no-design-number-in-test-name)"],
  },
  {
    name: "test 名と .each の行ラベルに設計書の番号が無い: src/membership/__tests__ では lint が止めない",
    path: "src/membership/__tests__/Probe077.test.ts",
    source: 'test("QA-MR-02 の手順で確かめる", () => {});',
    expectedRules: [],
  },
  {
    name: "test 名と .each の行ラベルに設計書の番号が無い: src/membership/__tests__ では lint が止めない",
    path: "src/membership/__tests__/Probe078.test.ts",
    source: 'test.each(["AC-001: x"])("振る舞いの文 %s", () => {});',
    expectedRules: [],
  },
  {
    name: "AUTH_TRUSTED_PROXY_HOPS を読む production file は request-context.ts だけ: src/audit に書くと lint が止める",
    path: "src/audit/Probe079.ts",
    source: "export const hops = process.env.AUTH_TRUSTED_PROXY_HOPS;",
    expectedRules: ["taimei(proxy-hops-env-only-in-request-context)"],
  },
  {
    name: "AUTH_TRUSTED_PROXY_HOPS を読む production file は request-context.ts だけ: src では lint が止めない",
    path: "src/request-context.ts",
    source: "export const hops = process.env.AUTH_TRUSTED_PROXY_HOPS;",
    expectedRules: [],
  },
  {
    name: "client の IP の header を置き直すのは buildApp だけ: src/worker.ts に書くと lint が止める",
    path: "src/worker.ts",
    source:
      'import { withClientIp } from "./client-ip"; export const r = (req: Request) => withClientIp(req, null);',
    expectedRules: ["taimei(with-client-ip-only-in-app)"],
  },
  {
    name: "client の IP の header を置き直すのは buildApp だけ: testing/bun-server.ts に書くと lint が止める",
    path: "testing/bun-server.ts",
    source:
      'import { withClientIp } from "../src/client-ip"; export const r = (req: Request) => withClientIp(req, null);',
    expectedRules: ["taimei(with-client-ip-only-in-app)"],
  },
  {
    name: "client の IP の header を置き直すのは buildApp だけ: src/app.ts では lint が止めない",
    path: "src/app.ts",
    source:
      'import { withClientIp } from "./client-ip"; export const r = (req: Request) => withClientIp(req, null);',
    expectedRules: [],
  },
  {
    name: "試験の header を信じる buildTestApp は試験からだけ import する: src/worker.ts に書くと lint が止める",
    path: "src/worker.ts",
    source:
      'import { buildTestApp } from "./__tests__/test-app"; export const app = buildTestApp();',
    expectedRules: ["taimei(test-app-import-only-in-tests)"],
  },
  {
    name: "試験の header を信じる buildTestApp は試験からだけ import する: testing/server.ts に書くと lint が止める",
    path: "testing/server.ts",
    source:
      'import { buildTestApp } from "../src/__tests__/test-app"; export const app = buildTestApp();',
    expectedRules: ["taimei(test-app-import-only-in-tests)"],
  },
  {
    name: "試験の header を信じる buildTestApp は試験からだけ import する: 試験の file では lint が止めない",
    path: "src/__tests__/Probe688.test.ts",
    source: 'import { buildTestApp } from "./test-app"; export const app = buildTestApp();',
    expectedRules: [],
  },
  {
    name: "手書きの応答 body (c.json({ error:) が無い: src/handlers に書くと lint が止める",
    path: "src/handlers/Probe083.ts",
    source: 'export const r = (c: { json(body: unknown): unknown }) => c.json({ error: "x" });',
    expectedRules: ["taimei(no-hand-written-error-body)"],
  },
  {
    name: "手書きの応答 body (c.json({ error:) が無い: src/handlers では lint が止めない",
    path: "src/handlers/Probe084.ts",
    source:
      "export const r = (c: { json(body: unknown, status: number): unknown }, report: object) => c.json({ ...report }, 200);",
    expectedRules: [],
  },
  {
    name: "Sentry の SDK を import するのは runtime ごとの初期化 file と worker.ts だけ: src/membership に書くと lint が止める",
    path: "src/membership/Probe085.ts",
    source: 'import * as Sentry from "@sentry/bun"; export const s = Sentry;',
    expectedRules: ["taimei(sentry-sdk-import-only-in-init-files)"],
  },
  {
    name: "Sentry の SDK を import するのは runtime ごとの初期化 file と worker.ts だけ: src/membership では lint が止めない",
    path: "src/membership/Probe086.ts",
    source: 'import type { Event } from "@sentry/core"; export type E = Event;',
    expectedRules: [],
  },
  {
    name: "auth-plugins が import してよい mfa の module は 3 つに限る: src/auth-plugins に書くと lint が止める",
    path: "src/auth-plugins/Probe087.ts",
    source: 'import { enroll } from "../mfa/totp"; export const e = enroll;',
    expectedRules: ["taimei(listed-mfa-import-only-in-auth-plugins)"],
  },
  {
    name: "auth-plugins が import してよい mfa の module は 3 つに限る: src/auth-plugins では lint が止めない",
    path: "src/auth-plugins/mfa-challenge.ts",
    source: 'import { guard } from "../mfa/totp/challenge-required"; export const g = guard;',
    expectedRules: [],
  },
  {
    name: "kill switch の env を読むのは kill-switch.ts だけ: src/auth-plugins に書くと lint が止める",
    path: "src/auth-plugins/primary-auth.ts",
    source: "export const on = process.env.MFA_CHALLENGE_ENABLED;",
    expectedRules: ["taimei(mfa-kill-switch-env-only-in-kill-switch)"],
  },
  {
    name: "kill switch の env を読むのは kill-switch.ts だけ: src/mfa/kill-switch.ts では lint が止めない",
    path: "src/mfa/kill-switch.ts",
    source: "export const on = process.env.MFA_CHALLENGE_ENABLED;",
    expectedRules: [],
  },
  {
    name: "cookie の属性を手で書かない: src/mfa/totp に書くと lint が止める",
    path: "src/mfa/totp/Probe089.ts",
    source: 'export const cookie = "sid=1; HttpOnly";',
    expectedRules: ["taimei(no-hand-written-cookie-attribute)"],
  },
  {
    name: "db/repositories/mfa-totp を import する production code は決まった file だけ: src/auth-plugins に書くと lint が止める",
    path: "src/auth-plugins/Probe090.ts",
    source:
      'import type { MfaTotpRow } from "@/db/repositories/mfa-totp"; export type R = MfaTotpRow;',
    expectedRules: ["taimei(mfa-totp-repo-only-in-listed-files)"],
  },
  {
    name: "db/repositories/mfa-totp を import する production code は決まった file だけ: src/mfa/totp では lint が止めない",
    path: "src/mfa/totp/ports.ts",
    source:
      'import type { MfaTotpRow } from "@/db/repositories/mfa-totp"; export type R = MfaTotpRow;',
    expectedRules: [],
  },
  {
    name: "secret を返す findMfaTotp を使う code は決まった file だけ: src/mfa/totp/wiring.ts では lint が止めない",
    path: "src/mfa/totp/wiring.ts",
    source: 'export const r = findMfaTotp("u");',
    expectedRules: [],
  },
  {
    name: "チャレンジの cookie 名の文字列は login-challenge.ts だけ: src/handlers に書くと lint が止める",
    path: "src/handlers/Probe091.ts",
    source: 'export const name = "mfa_login_challenge";',
    expectedRules: ["taimei(login-cookie-name-only-in-login-challenge)"],
  },
  {
    name: "チャレンジの cookie 名の文字列は login-challenge.ts だけ: src/mfa/totp では lint が止めない",
    path: "src/mfa/totp/login-challenge.ts",
    source: 'export const name = "mfa_login_challenge";',
    expectedRules: [],
  },
  {
    name: "secret を返す findMfaTotp を使う code は決まった file だけ: src/handlers に書くと lint が止める",
    path: "src/handlers/Probe092.ts",
    source: 'export const r = findMfaTotp("u");',
    expectedRules: ["taimei(find-mfa-totp-only-in-listed-files)"],
  },
  {
    name: "secret を返す findMfaTotp を使う code は決まった file だけ: src/mfa/totp では lint が止めない",
    path: "src/mfa/totp/verify-code.ts",
    source: 'export const r = findMfaTotp("u");',
    expectedRules: [],
  },
  {
    name: "verifiedAt を読む production code は policy.ts だけ: src/mfa に書くと lint が止める",
    path: "src/mfa/Probe093.ts",
    source: "export const at = (row: { verifiedAt: Date }) => row.verifiedAt;",
    expectedRules: ["taimei(verified-at-only-in-mfa-policy)"],
  },
  {
    name: "verifiedAt を読む production code は policy.ts だけ: src/mfa では lint が止めない",
    path: "src/mfa/policy.ts",
    source: "export const at = (row: { verifiedAt: Date }) => row.verifiedAt;",
    expectedRules: [],
  },
  {
    name: "session の発行時刻を比べるのは再認証の判定だけ: handler に書くと lint が止める",
    path: "src/handlers/Probe568.ts",
    source:
      "export const recent = (session: { issuedAt: Date }, now: number) => now - session.issuedAt.getTime() < 600_000;",
    expectedRules: ["taimei(session-issued-at-only-in-reauthentication)"],
  },
  {
    name: "session の発行時刻を比べるのは再認証の判定だけ: src/account/reauthentication.ts では lint が止めない",
    path: "src/account/reauthentication.ts",
    source: "export const at = (session: { issuedAt: Date }) => session.issuedAt;",
    expectedRules: [],
  },
  {
    name: "session ごとの試行枠を数えた後だという印を渡せるのは試行枠の実装だけ: 他の handler に書くと lint が止める",
    path: "src/handlers/Probe637.ts",
    source:
      'import { Effect } from "effect";\nimport { WithinSessionAttemptBudget } from "../account/reauthentication-contract";\nexport const pass = Effect.provideService(WithinSessionAttemptBudget, true);',
    expectedRules: ["taimei(within-session-attempt-budget-only-from-session-budget)"],
  },
  {
    name: "session ごとの試行枠を数えた後だという印を渡せるのは試行枠の実装だけ: src/handlers/attempt-budget-http-api.ts では lint が止めない",
    path: "src/handlers/attempt-budget-http-api.ts",
    source:
      'import { Effect } from "effect";\nimport { WithinSessionAttemptBudget } from "../account/reauthentication-contract";\nexport const pass = Effect.provideService(WithinSessionAttemptBudget, true);',
    expectedRules: [],
  },
  {
    name: "パスキーの数の上限と比べるのは保存の文と述語だけ: 画面に書くと lint が止める",
    path: "web/src/passkey/Probe494.ts",
    source: "export const full = (count: number) => count >= PASSKEY_LIMIT;",
    expectedRules: ["taimei(passkey-limit-only-in-passkey-policy)"],
  },
  {
    name: "パスキーの数の上限と比べるのは保存の文と述語だけ: src/passkey/policy.ts では lint が止めない",
    path: "src/passkey/policy.ts",
    source: "export const full = (count: number) => count >= PASSKEY_LIMIT;",
    expectedRules: [],
  },
  {
    name: "management/ の import 面は全列挙で固定する: management に書くと lint が止める",
    path: "management/Probe094.ts",
    source: 'import { db } from "../db/client"; export const d = db;',
    expectedRules: ["taimei(db-import-only-in-db)", "taimei(listed-import-only-in-management)"],
  },
  {
    name: "management/ の import 面は全列挙で固定する: management では lint が止めない",
    path: "management/disable-user-mfa.ts",
    source: 'import { boot } from "../src/boot"; export const b = boot;',
    expectedRules: [],
  },
  {
    name: "db/ は src/ を import しない: db/repositories に書くと lint が止める",
    path: "db/repositories/Probe095.ts",
    source: 'import { failure } from "../../src/failures"; export const f = failure;',
    expectedRules: ["taimei(no-src-import-in-db)"],
  },
  {
    name: "policy.ts は import 0 件: src/mfa に書くと lint が止める",
    path: "src/mfa/policy.ts",
    source: 'import { Effect } from "effect"; export const x = Effect;',
    expectedRules: ["taimei(no-import-in-mfa-policy)"],
  },
  {
    name: "guard/*.ts・policy.ts・accept.ts は型も値も hono を import しない: src/membership/guard に書くと lint が止める",
    path: "src/membership/guard/Probe096.ts",
    source: 'import type { Context } from "hono"; export type C = Context;',
    expectedRules: ["taimei(no-hono-in-guard)"],
  },
  {
    name: "Verified への cast は guard の中だけ: src/company に書くと lint が止める",
    path: "src/company/Probe097.ts",
    source: "export const v = {} as Verified<object>;",
    expectedRules: ["taimei(verified-only-in-guard)"],
  },
  {
    name: "Verified への cast は guard の中だけ: Verified<object> | undefined の union も src/company に書くと lint が止める",
    path: "src/company/VerifiedUnionCastProbe.ts",
    source: "export const v = {} as Verified<object> | undefined;",
    expectedRules: ["taimei(verified-only-in-guard)"],
  },
  {
    name: "Verified への cast は guard の中だけ: 角括弧の <Verified> も src/company に書くと lint が止める",
    path: "src/company/VerifiedAngleCastProbe.ts",
    source: "export const v = <Verified<object>>{};",
    expectedRules: ["taimei(verified-only-in-guard)"],
  },
  {
    name: "key を落とさずに受ける schema は UnknownRecord だけ: 試験の file で Schema.Record(Schema.String, Schema.Unknown) を作ると lint が止める",
    path: "src/handlers/__tests__/UnknownRecordProbe.ts",
    source:
      'import { Schema } from "effect";\nexport const Body = Schema.Record(Schema.String, Schema.Unknown);',
    expectedRules: ["taimei(unknown-record-schema-only-in-config-invariant-helpers)"],
  },
  {
    name: "key を落とさずに受ける schema は UnknownRecord だけ: config-invariant-helpers.ts では lint が止めない",
    path: "src/__tests__/config-invariant-helpers.ts",
    source:
      'import { Schema } from "effect";\nexport const UnknownRecord = Schema.Record(Schema.String, Schema.Unknown);',
    expectedRules: [],
  },
  {
    name: "key を落とさずに受ける schema は UnknownRecord だけ: 値の型が別の Record は lint が止めない",
    path: "testing/StringRecordProbe.ts",
    source:
      'import { Schema } from "effect";\nexport const Env = Schema.Record(Schema.String, Schema.String);',
    expectedRules: [],
  },
  {
    name: "fetch の偽物は fetchStub だけ: 試験の file で preconnect を足すと lint が止める",
    path: "src/email/__tests__/FetchStubProbe.ts",
    source:
      "export const f = Object.assign(async () => new Response(), { preconnect: fetch.preconnect });",
    expectedRules: ["taimei(fetch-stub-only-in-live-runner)"],
  },
  {
    name: "fetch の偽物は fetchStub だけ: web の試験でも preconnect を各 file で足せない",
    path: "web/src/account/__tests__/FetchStubProbe.ts",
    source:
      "export const f = Object.assign(async () => new Response(), { preconnect: fetch.preconnect });",
    expectedRules: ["taimei(fetch-stub-only-in-live-runner)"],
  },
  {
    name: "fetch の偽物は fetchStub だけ: SDK の試験でも preconnect を各 file で足せない",
    path: "packages/auth-client/src/__tests__/FetchStubProbe.ts",
    source:
      "export const f = Object.assign(async () => new Response(), { preconnect: fetch.preconnect });",
    expectedRules: ["taimei(fetch-stub-only-in-live-runner)"],
  },
  {
    name: "fetch の偽物は fetchStub だけ: live-runner.ts では lint が止めない",
    path: "src/__tests__/live-runner.ts",
    source:
      "export const f = Object.assign(async () => new Response(), { preconnect: fetch.preconnect });",
    expectedRules: [],
  },
  {
    name: "型検査を外す例外は表に並べた場所だけ: 並べた path と理由の directive は lint が止めない",
    path: "src/ttl-key.ts",
    source:
      "// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- 自前の key の印は ownKey だけが付ける\nexport const k = 1;",
    expectedRules: [],
  },
  {
    name: "型検査を外す例外は表に並べた場所だけ: 並べた path でも、並べていない理由の directive は lint が止める",
    path: "src/ttl-key.ts",
    source:
      "// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- 別の理由\nexport const k = 1;",
    expectedRules: ["taimei(unsafe-type-exception-only-in-listed-places)"],
  },
  {
    name: "型検査を外す例外は表に並べた場所だけ: 並べていない path の directive は lint が止める",
    path: "testing/UnsafeCastExceptionProbe.ts",
    source:
      "// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- 自前の key の印は ownKey だけが付ける\nexport const k = 1;",
    expectedRules: ["taimei(unsafe-type-exception-only-in-listed-places)"],
  },
  {
    name: "型検査を外す例外は表に並べた場所だけ: 別名の @typescript-eslint/no-unsafe-type-assertion も lint が止める",
    path: "src/handlers/__tests__/UnsafeCastAliasProbe.ts",
    source:
      "// oxlint-disable-next-line @typescript-eslint/no-unsafe-type-assertion -- 理由\nexport const k = 1;",
    expectedRules: ["taimei(unsafe-type-exception-only-in-listed-places)"],
  },
  {
    name: "型検査を外す例外は表に並べた場所だけ: 規則の名前の無い directive は、並べた path でも lint が止める",
    path: "src/ttl-key.ts",
    source:
      "// oxlint-disable-next-line -- 自前の key の印は ownKey だけが付ける\nexport const k = 1;",
    expectedRules: ["taimei(unsafe-type-exception-only-in-listed-places)"],
  },
  {
    name: "型検査を外す例外は表に並べた場所だけ: block comment の directive も lint が止める",
    path: "src/UnsafeCastBlockProbe.ts",
    source:
      "/* oxlint-disable-next-line typescript/no-unsafe-type-assertion -- 理由 */\nexport const k = 1;",
    expectedRules: ["taimei(unsafe-type-exception-only-in-listed-places)"],
  },
  {
    name: "型検査を外す例外は表に並べた場所だけ: any を受ける規則 (no-unsafe-assignment) の directive も、並べていない path では lint が止める",
    path: "src/UnsafeAssignmentExceptionProbe.ts",
    source:
      "// oxlint-disable-next-line typescript/no-unsafe-assignment -- 理由\nexport const k = 1;",
    expectedRules: ["taimei(unsafe-type-exception-only-in-listed-places)"],
  },
  {
    name: "型検査を外す例外は表に並べた場所だけ: no-unsafe- で始まるほかの規則 (no-unsafe-enum-comparison) の directive も lint が止める",
    path: "src/UnsafeEnumComparisonExceptionProbe.ts",
    source:
      "// oxlint-disable-next-line typescript/no-unsafe-enum-comparison -- 理由\nexport const k = 1;",
    expectedRules: ["taimei(unsafe-type-exception-only-in-listed-places)"],
  },
  {
    name: "oxlint-disable-next-line の外の disable の形は comment の規則が止める: eslint-disable-next-line は SDK でも止まる",
    path: "packages/auth-client/src/EslintDisableProbe.ts",
    source:
      "// eslint-disable-next-line typescript/no-unsafe-type-assertion -- 理由\nexport const k = 1;",
    expectedRules: ["taimei(no-code-comment)"],
  },
  {
    name: "oxlint-disable-next-line の外の disable の形は comment の規則が止める: file 全体を外す oxlint-disable は、例外の表に並べた path と理由でも止まる",
    path: "src/ttl-key.ts",
    source:
      "/* oxlint-disable typescript/no-unsafe-type-assertion -- 自前の key の印は ownKey だけが付ける */\nexport const k = 1;",
    expectedRules: ["taimei(no-code-comment)"],
  },
  {
    name: "oxlint-disable-next-line の外の disable の形は comment の規則が止める: 同じ行を外す oxlint-disable-line は scripts でも止まる",
    path: "scripts/DisableLineProbe.ts",
    source:
      "// oxlint-disable-line typescript/no-unsafe-type-assertion -- 理由\nexport const k = 1;",
    expectedRules: ["taimei(no-code-comment)"],
  },
  {
    name: "型検査を外す例外は表に並べた場所だけ: src・testing の外 (e2e) の directive も lint が止める",
    path: "e2e/UnsafeCastExceptionProbe.ts",
    source:
      "// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- 理由\nexport const k = 1;",
    expectedRules: ["taimei(unsafe-type-exception-only-in-listed-places)"],
  },
  {
    name: "型検査を外す例外は表に並べた場所だけ: 別の規則の directive は lint が止めない",
    path: "src/UnsafeCastOtherRuleProbe.ts",
    source: "// oxlint-disable-next-line no-unused-vars -- 理由\nconst unused = 1;",
    expectedRules: [],
  },
  {
    name: "Verified への cast は guard の中だけ: Verified で始まる別の型 (VerifiedMember) への cast も lint が止める",
    path: "src/company/VerifiedMemberCastProbe.ts",
    source: "export const v = {} as VerifiedMember;",
    expectedRules: ["taimei(verified-only-in-guard)"],
  },
  {
    name: "Verified への cast は guard の中だけ: src/membership/guard では lint が止めない",
    path: "src/membership/guard/Probe098.ts",
    source: "export const v = {} as Verified<object>;",
    expectedRules: [],
  },
  {
    name: "印を付ける verified を呼ぶのは guard の中だけ: src/company に書くと lint が止める",
    path: "src/company/Probe099.ts",
    source: "export const v = verified({});",
    expectedRules: ["taimei(verified-only-in-guard)"],
  },
  {
    name: "印を付ける verified を呼ぶのは guard の中だけ: src/membership/guard では lint が止めない",
    path: "src/membership/guard/Probe100.ts",
    source: "export const v = verified({});",
    expectedRules: [],
  },
  {
    name: "sole OWNER の検査と OWNER 行の lock は delete-account.ts だけ: src/company に書くと lint が止める",
    path: "src/company/Probe101.ts",
    source: 'export const r = findCompaniesBlockingUserDeletion("u");',
    expectedRules: ["taimei(account-deletion-only-in-delete-account)"],
  },
  {
    name: "sole OWNER の検査と OWNER 行の lock は delete-account.ts だけ: src/account では lint が止めない",
    path: "src/account/delete-account.ts",
    source: 'export const r = findCompaniesBlockingUserDeletion("u");',
    expectedRules: [],
  },
  {
    name: "deleteAccount を呼ぶのは delete-account.ts と orphan.ts だけ: src/company に書くと lint が止める",
    path: "src/company/Probe102.ts",
    source: 'export const r = deleteAccount("u");',
    expectedRules: ["taimei(delete-account-only-in-delete-account-and-orphan)"],
  },
  {
    name: "deleteAccount を呼ぶのは delete-account.ts と orphan.ts だけ: src/account では lint が止めない",
    path: "src/account/orphan.ts",
    source: 'export const r = deleteAccount("u");',
    expectedRules: [],
  },
  {
    name: ".deleteUser は delete-account.ts だけ: src/company に書くと lint が止める",
    path: "src/company/Probe103.ts",
    source: "export const r = (api: { deleteUser(): void }) => api.deleteUser();",
    expectedRules: ["taimei(account-deletion-only-in-delete-account)"],
  },
  {
    name: ".deleteUser は delete-account.ts だけ: src/account では lint が止めない",
    path: "src/account/delete-account.ts",
    source: "export const r = (api: { deleteUser(): void }) => api.deleteUser();",
    expectedRules: [],
  },
  {
    name: "OWNER 行の lock は全て id 順に取る: db/repositories に書くと lint が止める",
    path: "db/repositories/membership.ts",
    source: "export const q = sql`SELECT id FROM membership WHERE role = 'OWNER' FOR UPDATE`;",
    expectedRules: ["taimei(no-unordered-owner-lock)"],
  },
  {
    name: "OWNER 行の lock は全て id 順に取る: db/repositories では lint が止めない",
    path: "db/repositories/membership.ts",
    source:
      "export const q = sql`SELECT id FROM membership WHERE role = 'OWNER' ORDER BY id FOR UPDATE`;",
    expectedRules: [],
  },
  {
    name: "better-auth の退会 endpoint を有効にしない: src に書くと lint が止める",
    path: "src/auth.ts",
    source: "export const config = { user: { deleteUser: { enabled: true } } };",
    expectedRules: ["taimei(no-better-auth-delete-user)"],
  },
  {
    name: "deleteUserSessions を呼ぶのは delete-sessions.ts と auth-wiring.ts だけ: src/account に書くと lint が止める",
    path: "src/account/Probe104.ts",
    source:
      "export const r = (store: { deleteUserSessions(): void }) => store.deleteUserSessions();",
    expectedRules: ["taimei(delete-user-sessions-only-in-delete-sessions)"],
  },
  {
    name: "deleteUserSessions を呼ぶのは delete-sessions.ts と auth-wiring.ts だけ: src/account では lint が止めない",
    path: "src/account/delete-sessions.ts",
    source:
      "export const r = (store: { deleteUserSessions(): void }) => store.deleteUserSessions();",
    expectedRules: [],
  },
  {
    name: "deleteSessionsOf を呼ぶのは delete-account.ts だけ: src/company に書くと lint が止める",
    path: "src/company/Probe105.ts",
    source: 'export const r = deleteSessionsOf("u");',
    expectedRules: ["taimei(account-deletion-only-in-delete-account)"],
  },
  {
    name: "deleteSessionsOf を呼ぶのは delete-account.ts だけ: src/account では lint が止めない",
    path: "src/account/delete-account.ts",
    source: 'export const r = deleteSessionsOf("u");',
    expectedRules: [],
  },
  {
    name: "一次認証 route と provider の literal 比較は primary-auth-routes.ts だけ: src/auth-plugins に書くと lint が止める",
    path: "src/auth-plugins/Probe106.ts",
    source: 'export const path = "/magic-link/verify";',
    expectedRules: ["taimei(route-literals-only-in-primary-auth-routes)"],
  },
  {
    name: "一次認証 route と provider の literal 比較は primary-auth-routes.ts だけ: src/auth-plugins では lint が止めない",
    path: "src/auth-plugins/primary-auth-routes.ts",
    source: 'export const path = "/magic-link/verify";',
    expectedRules: [],
  },
  {
    name: "DisplayText への cast は sanitize.ts の toDisplayText だけ: src/email に書くと lint が止める",
    path: "src/email/Probe107.ts",
    source: 'export const t = "raw" as DisplayText;',
    expectedRules: ["taimei(display-text-cast-only-in-sanitize)"],
  },
  {
    name: "DisplayText への cast は sanitize.ts の toDisplayText だけ: 角括弧の <DisplayText> も src/email に書くと lint が止める",
    path: "src/email/DisplayTextAngleCastProbe.ts",
    source: 'export const t = <DisplayText>"raw";',
    expectedRules: ["taimei(display-text-cast-only-in-sanitize)"],
  },
  {
    name: "DisplayText への cast は sanitize.ts の toDisplayText だけ: src/email では lint が止めない",
    path: "src/email/sanitize.ts",
    source: 'export const t = "raw" as DisplayText;',
    expectedRules: [],
  },
  {
    name: "probe の呼び手は probe.ts だけ: src/handlers に書くと lint が止める",
    path: "src/handlers/Probe108.ts",
    source: "export const r = (db: { ping(): void }) => db.ping();",
    expectedRules: ["taimei(health-ping-only-in-probe)"],
  },
  {
    name: "probe の呼び手は probe.ts だけ: src/health では lint が止めない",
    path: "src/health/probe.ts",
    source: "export const r = (db: { ping(): void }) => db.ping();",
    expectedRules: [],
  },
  {
    name: "repository と driver は失敗を握らない (catch が無い): db/repositories に書くと lint が止める",
    path: "db/repositories/health.ts",
    source:
      "export const ping = async () => { try { await Promise.resolve(); } catch { return; } };",
    expectedRules: ["taimei(no-catch-in-health-drivers)"],
  },
  {
    name: 'app.ts に `app.get("/health"` を書かない: src に書くと lint が止める',
    path: "src/app.ts",
    source: 'export const r = (app: { get(path: string): void }) => app.get("/health");',
    expectedRules: ["taimei(health-route-only-in-health-handler)"],
  },
  {
    name: "app.ts は health/ports と ttl-store-service を直接触らない: src に書くと lint が止める",
    path: "src/app.ts",
    source: 'import { HealthPorts } from "./health/ports"; export const p = HealthPorts;',
    expectedRules: ["taimei(health-route-only-in-health-handler)"],
  },
  {
    name: "handlers/health.ts は runtime を直接呼ばない: src/handlers に書くと lint が止める",
    path: "src/handlers/health.ts",
    source: "export const r = () => Effect.runPromise(program);",
    expectedRules: [
      "taimei(effect-run-only-in-listed-files)",
      "taimei(no-direct-runtime-in-health-handler)",
    ],
  },
  {
    name: "local の host の集合で判定するのは local-database.ts だけ: db に書くと lint が止める",
    path: "db/Probe109.ts",
    source: "export const local = (host: string) => LOCAL_DATABASE_HOSTNAMES.has(host);",
    expectedRules: ["taimei(local-hostname-check-only-in-local-database)"],
  },
  {
    name: "local の host の集合で判定するのは local-database.ts だけ: db/testing では lint が止めない",
    path: "db/testing/local-database.ts",
    source: "export const local = (host: string) => LOCAL_DATABASE_HOSTNAMES.has(host);",
    expectedRules: [],
  },
  {
    name: "DATABASE_URL を URL として読む file が無い: db に書くと lint が止める",
    path: "db/Probe110.ts",
    source: "export const host = new URL(process.env.DATABASE_URL!).hostname;",
    expectedRules: ["taimei(local-hostname-check-only-in-local-database)"],
  },
  {
    name: "DATABASE_URL を satisfies で包んで URL として読んでも、db に書くと lint が止める",
    path: "db/ProbeSatisfiedDatabaseUrl.ts",
    source:
      "export const host = new URL(process.env.DATABASE_URL satisfies string | undefined).hostname;",
    expectedRules: ["taimei(local-hostname-check-only-in-local-database)"],
  },
  {
    name: "DATABASE_URL を <string> で包んで URL として読んでも、db に書くと lint が止める",
    path: "db/ProbeAngleAssertedDatabaseUrl.ts",
    source: "export const port = new URL(<string>process.env.DATABASE_URL).port;",
    expectedRules: ["taimei(local-hostname-check-only-in-local-database)"],
  },
  {
    name: "AuthApi.createUser を呼ぶのは試験の利用者を作る use-case だけ: src/membership に書くと lint が止める",
    path: "src/membership/Probe111.ts",
    source: "export const r = (api: { createUser(): void }) => api.createUser();",
    expectedRules: ["taimei(create-user-only-in-test-user-use-case)"],
  },
  {
    name: "AuthApi.createUser を呼ぶのは試験の利用者を作る use-case だけ: testing では lint が止めない",
    path: "testing/create-signed-in-user.ts",
    source: "export const r = (api: { createUser(): void }) => api.createUser();",
    expectedRules: [],
  },
  {
    name: "testing/ で APP_ENV を読むのは判定の file と isOutsideProduction に渡す行だけ: testing に書くと lint が止める",
    path: "testing/Probe112.ts",
    source: 'export const production = process.env.APP_ENV === "production";',
    expectedRules: ["taimei(app-env-only-in-outside-production-check)"],
  },
  {
    name: "testing/ で APP_ENV を読むのは判定の file と isOutsideProduction に渡す行だけ: testing では lint が止めない",
    path: "testing/server.ts",
    source: "if (!isOutsideProduction(process.env.APP_ENV)) { process.exit(1); }",
    expectedRules: [],
  },
  {
    name: "runtime.ts は db/client と ttl-store を値で import しない: src に書くと lint が止める",
    path: "src/runtime.ts",
    source: 'import { Pool } from "pg"; export const p = Pool;',
    expectedRules: ["taimei(db-import-only-in-db)", "taimei(no-io-resource-import-in-runtime)"],
  },
  {
    name: "runtime.ts は db/client と ttl-store を値で import しない: src では lint が止めない",
    path: "src/runtime.ts",
    source: 'import type { Pool } from "pg"; export type P = Pool;',
    expectedRules: [],
  },
  {
    name: "runtime.ts は db/client と ttl-store を値で import しない: pg の subpath も src に書くと lint が止める",
    path: "src/runtime.ts",
    source: 'import { types } from "pg/lib/types"; export const t = types;',
    expectedRules: ["taimei(db-import-only-in-db)", "taimei(no-io-resource-import-in-runtime)"],
  },
  {
    name: "runtime.ts は db/client と ttl-store を値で import しない: pg の subpath でも型だけなら lint が止めない",
    path: "src/runtime.ts",
    source: 'import type { types } from "pg/lib/types"; export type T = typeof types;',
    expectedRules: [],
  },
  {
    name: "runtime.ts は db/client と ttl-store を値で import しない: 名前が pg で始まるだけの別の package は lint が止めない",
    path: "src/runtime.ts",
    source: 'import { Pool } from "pg-pool"; export const p = Pool;',
    expectedRules: [],
  },
  {
    name: "試験の module で現在の事業所を書き換えるのは 2 つの use-case だけ: testing に書くと lint が止める",
    path: "testing/Probe113.ts",
    source: 'export const r = switchCurrentCompany({ userId: "u", companyId: "c" });',
    expectedRules: ["taimei(current-company-write-only-in-testing-use-cases)"],
  },
  {
    name: "試験の module で現在の事業所を書き換えるのは 2 つの use-case だけ: testing では lint が止めない",
    path: "testing/set-current-company.ts",
    source: 'export const r = switchCurrentCompany({ userId: "u", companyId: "c" });',
    expectedRules: [],
  },
  {
    name: "試験の module は所属を直接書かない: testing で招待の受諾を通さずに所属を足すと lint が止める",
    path: "testing/Probe653.ts",
    source:
      'export const r = applyJoin(t, { id: "m", userId: "u", companyId: "c", role: "OWNER" });',
    expectedRules: ["taimei(membership-only-through-use-cases-in-testing)"],
  },
  {
    name: "試験の module は所属を直接書かない: testing で repository の insertMembership を呼ぶと lint が止める",
    path: "testing/create-signed-in-user.ts",
    source:
      'export const r = memberships.insertMembership({ id: "m", userId: "u", companyId: "c", role: "ADMIN" });',
    expectedRules: ["taimei(membership-only-through-use-cases-in-testing)"],
  },
  {
    name: "試験の module は所属を直接書かない: src の use-case では lint が止めない",
    path: "src/invitation/Probe654.ts",
    source:
      'export const r = applyJoin(t, { id: "m", userId: "u", companyId: "c", role: "OWNER" });',
    expectedRules: [],
  },
  {
    name: "SDK の src の JSDoc も lint が止める (consumer への説明は README と型の名前に書く)",
    path: "packages/auth-client/src/JsDocProbe.ts",
    source: "/** 説明 */\nexport const probe = 1;",
    expectedRules: ["taimei(no-code-comment)"],
  },
  {
    name: "directive 以外のコメント: src/membership に書くと lint が止める",
    path: "src/membership/Probe114.ts",
    source: "export const a = 1; // trailing",
    expectedRules: ["taimei(no-code-comment)"],
  },
  {
    name: "directive 以外のコメント: src/membership に書くと lint が止める",
    path: "src/membership/Probe115.ts",
    source: "/* block */\nexport const b = 1;",
    expectedRules: ["taimei(no-code-comment)"],
  },
  {
    name: "directive 以外のコメント: src/membership に書くと lint が止める",
    path: "src/membership/Probe116.ts",
    source: "export const t = (x: number) => `a$" + "{/* inner */ x}`;",
    expectedRules: ["taimei(no-code-comment)"],
  },
  {
    name: "directive 以外のコメント: src/membership に書くと lint が止める",
    path: "src/membership/Probe117.ts",
    source: "// eslint-disable-next-line no-console\nexport const c = 1;",
    expectedRules: ["taimei(no-code-comment)"],
  },
  {
    name: "directive 以外のコメント: src/membership に書くと lint が止める",
    path: "src/membership/Probe118.ts",
    source: "// biome-ignore lint/style: x\nexport const d = 1;",
    expectedRules: ["taimei(no-code-comment)"],
  },
  {
    name: "文字列・正規表現・template・除算と directive: src/membership では lint が止めない",
    path: "src/membership/Probe119.ts",
    source: "export const re = /\\/\\//g;",
    expectedRules: [],
  },
  {
    name: "文字列・正規表現・template・除算と directive: src/membership では lint が止めない",
    path: "src/membership/Probe120.ts",
    source: "export const t = `a // b`;",
    expectedRules: [],
  },
  {
    name: "文字列・正規表現・template・除算と directive: src/membership では lint が止めない",
    path: "src/membership/Probe121.ts",
    source: "export const q = (a: number, b: number, c: number) => a / b / c;",
    expectedRules: [],
  },
  {
    name: "文字列・正規表現・template・除算と directive: src/membership では lint が止めない",
    path: "src/membership/Probe122.ts",
    source: '// @ts-expect-error 型の検査\nexport const e: number = "x";',
    expectedRules: [],
  },
  {
    name: "文字列・正規表現・template・除算と directive: src/membership では lint が止めない",
    path: "src/membership/Probe123.ts",
    source: '/// <reference types="vite/client" />\nexport const r = 1;',
    expectedRules: [],
  },
  {
    name: "設計書の番号: src/membership/__tests__ に書くと lint が止める",
    path: "src/membership/__tests__/Probe124.test.ts",
    source: 'test("QA-H-02 事業所を切り替える", () => {});',
    expectedRules: ["taimei(no-design-number-in-test-name)"],
  },
  {
    name: "設計書の番号: src/membership/__tests__ に書くと lint が止める",
    path: "src/membership/__tests__/Probe125.test.ts",
    source: 'test("F-1 失敗の宣言", () => {});',
    expectedRules: ["taimei(no-design-number-in-test-name)"],
  },
  {
    name: "設計書の番号: src/membership/__tests__ に書くと lint が止める",
    path: "src/membership/__tests__/Probe126.test.ts",
    source: 'test("G1: token が無い", () => {});',
    expectedRules: ["taimei(no-design-number-in-test-name)"],
  },
  {
    name: "設計書の番号: src/membership/__tests__ に書くと lint が止める",
    path: "src/membership/__tests__/Probe127.test.ts",
    source: 'test("T1 発行した cookie を読む", () => {});',
    expectedRules: ["taimei(no-design-number-in-test-name)"],
  },
  {
    name: "設計書の番号: src/membership/__tests__ に書くと lint が止める",
    path: "src/membership/__tests__/Probe128.test.ts",
    source: 'test("Stage 2 ゲート", () => {});',
    expectedRules: ["taimei(no-design-number-in-test-name)"],
  },
  {
    name: "設計書の番号: src/membership/__tests__ に書くと lint が止める",
    path: "src/membership/__tests__/Probe129.test.ts",
    source: 'test("Hono の route の登録 (#52)", () => {});',
    expectedRules: ["taimei(no-design-number-in-test-name)"],
  },
  {
    name: "repo に定義のある番号と一般の用語: src/membership/__tests__ では lint が止めない",
    path: "src/membership/__tests__/Probe130.test.ts",
    source: 'test("ADR-0017 の境界を守る", () => {});',
    expectedRules: [],
  },
  {
    name: "repo に定義のある番号と一般の用語: src/membership/__tests__ では lint が止めない",
    path: "src/membership/__tests__/Probe131.test.ts",
    source: 'test("C0 制御文字の上端", () => {});',
    expectedRules: [],
  },
  {
    name: "repo に定義のある番号と一般の用語: src/membership/__tests__ では lint が止めない",
    path: "src/membership/__tests__/Probe132.test.ts",
    source: 'test("UTF-8 の文字列", () => {});',
    expectedRules: [],
  },
  {
    name: "repo に定義のある番号と一般の用語: src/membership/__tests__ では lint が止めない",
    path: "src/membership/__tests__/Probe133.test.ts",
    source: 'test("SHA-256 の digest", () => {});',
    expectedRules: [],
  },
  {
    name: "repo に定義のある番号と一般の用語: src/membership/__tests__ では lint が止めない",
    path: "src/membership/__tests__/Probe134.test.ts",
    source: 'test("RFC 6265 の cookie", () => {});',
    expectedRules: [],
  },
  {
    name: "-api.ts の名前でも fetch: web/src/mfa に書くと lint が止める",
    path: "web/src/mfa/mfa-api.ts",
    source: 'export const f = () => fetch("/x");',
    expectedRules: ["taimei(no-fetch-in-web)"],
  },
  {
    name: "cause を捨てる onFailure: web/src/company/pages に書くと lint が止める",
    path: "web/src/company/pages/ExitMatchProbe.ts",
    source:
      "export const r = (exit: unknown, Exit: { match: (e: unknown, h: unknown) => number }) => Exit.match(exit, { onSuccess: () => 1, onFailure: () => 0 });",
    expectedRules: ["taimei(no-ignored-cause-in-web)"],
  },
  {
    name: "e2e の @/db の値の import: e2e に書くと lint が止める",
    path: "e2e/Probe135.ts",
    source: 'import {\n  db,\n  schema,\n} from "@/db/client";\nexport const d = [db, schema];',
    expectedRules: ["taimei(db-import-in-e2e-only-db-testing)", "taimei(db-import-only-in-db)"],
  },
  {
    name: "e2e の @/db の値の import: e2e に書くと lint が止める",
    path: "e2e/Probe136.ts",
    source: 'export const load = () => import("@/db/client");',
    expectedRules: ["taimei(db-import-in-e2e-only-db-testing)", "taimei(db-import-only-in-db)"],
  },
  {
    name: "e2e の @/db の値の import: e2e に書くと lint が止める",
    path: "e2e/Probe137.ts",
    source: 'import "@/db/client";',
    expectedRules: ["taimei(db-import-in-e2e-only-db-testing)", "taimei(db-import-only-in-db)"],
  },
  {
    name: "e2e の @/db の値の import: e2e に書くと lint が止める",
    path: "e2e/Probe138.ts",
    source: 'import db from "@/db/client";\nexport const d = db;',
    expectedRules: ["taimei(db-import-in-e2e-only-db-testing)", "taimei(db-import-only-in-db)"],
  },
  {
    name: "e2e の @/db の値の import: e2e に書くと lint が止める",
    path: "e2e/Probe139.ts",
    source: 'export { db } from "@/db/client";',
    expectedRules: ["taimei(db-import-in-e2e-only-db-testing)", "taimei(db-import-only-in-db)"],
  },
  {
    name: "src の test の @/db の型の import: src/membership/__tests__ では lint が止めない",
    path: "src/membership/__tests__/Probe140.ts",
    source: 'import type {\n  UserRow,\n} from "@/db/schema";\nexport type U = UserRow;',
    expectedRules: [],
  },
  {
    name: "src の test の @/db の型の import: src/membership/__tests__ では lint が止めない",
    path: "src/membership/__tests__/Probe141.ts",
    source: 'export type { DbTx } from "@/db/transaction";',
    expectedRules: [],
  },
  {
    name: "Effect.catchIf で _tag を比べる: web/src/company に書くと lint が止める",
    path: "web/src/company/Probe142.ts",
    source:
      'import { Effect } from "effect";\nexport const recover = (program: Effect.Effect<number, { readonly _tag: string }>) =>\n  program.pipe(Effect.catchIf((error) => error._tag === "Forbidden", () => Effect.succeed(0)));',
    expectedRules: ["taimei(no-tag-comparison-in-web)"],
  },
  {
    name: "PushUrl に /auth の router の path を渡す: web/src/app/account に書くと lint が止める",
    path: "web/src/app/account/Probe143.ts",
    source:
      'import * as DocumentNavigation from "../document-navigation";\nimport { signInRouter } from "../auth/route";\nexport const go = () => DocumentNavigation.PushUrl({ href: signInRouter({}) });',
    expectedRules: ["taimei(client-navigation-uses-own-routes)"],
  },
  {
    name: "foldkit の pushUrl に /auth の router の path を渡す: web/src/app/account に書くと lint が止める",
    path: "web/src/app/account/foldkit/Probe144.ts",
    source:
      'import { pushUrl } from "foldkit/navigation";\nimport { signInRouter } from "../../auth/route";\nexport const go = () => pushUrl(signInRouter({}));',
    expectedRules: ["taimei(client-navigation-uses-own-routes)"],
  },
  {
    name: "PushUrl の href を文字列の key で書いて自分の application の router の path を渡しても、lint は止めない",
    path: "web/src/app/account/ProbeQuotedOwnHref.ts",
    source:
      'import * as DocumentNavigation from "../document-navigation";\nimport { companiesRouter } from "./route";\nexport const go = () => DocumentNavigation.PushUrl({ "href": companiesRouter() });',
    expectedRules: [],
  },
  {
    name: "foldkit の pushUrl に任意の path を渡す: web/src/app/foldkit/document-navigation.ts では lint が止めない",
    path: "web/src/app/foldkit/document-navigation.ts",
    source:
      'import { pushUrl } from "foldkit/navigation";\nexport const go = (href: string) => pushUrl(href);',
    expectedRules: [],
  },
  {
    name: "PushUrl に自分の application の router の path を渡す: web/src/app/account では lint が止めない",
    path: "web/src/app/account/Probe145.ts",
    source:
      'import * as DocumentNavigation from "../document-navigation";\nimport { companiesRouter } from "./route";\nexport const go = () => DocumentNavigation.PushUrl({ href: companiesRouter() });',
    expectedRules: [],
  },
  {
    name: "web/src に h.InnerHTML: web/src/shared に書くと lint が止める",
    path: "web/src/shared/Probe146.ts",
    source:
      'import type { HtmlBuilder } from "foldkit/html";\nexport const raw = <Message>(h: HtmlBuilder<Message>) => h.div([h.InnerHTML("<b>x</b>")], []);',
    expectedRules: [
      "foldkit(no-empty-children-array)",
      "taimei(no-inner-html-in-web)",
      NO_FOLDKIT_OUTSIDE_FOLDKIT_DIRS,
    ],
  },
  {
    name: "web/non-production に h.InnerHTML: web/non-production に書くと lint が止める",
    path: "web/non-production/Probe147.ts",
    source:
      'import type { HtmlBuilder } from "foldkit/html";\nexport const raw = <Message>(h: HtmlBuilder<Message>) => h.div([h.InnerHTML("<b>x</b>")], []);',
    expectedRules: ["foldkit(no-empty-children-array)", "taimei(no-inner-html-in-web)"],
  },
  {
    name: "本番以外の shell の Foldkit の file は module の階層に let を置けない",
    path: "web/non-production/ModuleLetProbe.ts",
    source: 'import { Command } from "foldkit";\nexport let counter = 0;\nexport { Command };',
    expectedRules: ["foldkit(no-module-level-mutable-state)"],
  },
  {
    name: "本番以外の shell は shared/ui か shared/foldkit/ui の部品を使い、h.button を直に書けない",
    path: "web/non-production/RawButtonProbe.ts",
    source:
      "type Builder = { readonly button: (attributes: unknown[], children: unknown[]) => unknown };\nexport const view = (h: Builder) => h.button([], []);",
    expectedRules: ["taimei(no-raw-form-element)"],
  },
  {
    name: "Foldkit の file は Math.random を使えない",
    path: "web/src/mfa/foldkit/RandomProbe.ts",
    source:
      'import { Command } from "foldkit";\nexport const pick = () => [Math.random(), Command];',
    expectedRules: [
      "foldkit(no-impure-call-at-decision-time)",
      "taimei(no-timer-clock-random-in-foldkit)",
    ],
  },
  {
    name: "web の画面は Effect を実行せずに組み立てられる",
    path: "web/src/mfa/EffectBuildProbe.ts",
    source: 'import { Effect } from "effect";\nexport const run = () => Effect.void;',
    expectedRules: [],
  },
  {
    name: "Foldkit の file は時刻も乱数も使わずに書ける",
    path: "web/src/mfa/foldkit/PureProbe.ts",
    source: 'import { Command } from "foldkit";\nexport const now = () => [0, Command];',
    expectedRules: [],
  },
  {
    name: "Foldkit の file は *-atom 以外の module を import できる",
    path: "web/src/mfa/foldkit/PlainImportProbe.ts",
    source:
      'import { Command } from "foldkit";\nimport { mfaStatus } from "./mfa-status";\nexport { Command, mfaStatus };',
    expectedRules: [],
  },
  {
    name: "画面は h.input を直に書けない",
    path: "web/src/mfa/RawInputProbe.ts",
    source:
      "type Builder = { readonly input: (attributes: unknown[]) => unknown };\nexport const view = (h: Builder) => h.input([]);",
    expectedRules: ["taimei(no-raw-form-element)"],
  },
  {
    name: "画面は h.textarea を直に書けない",
    path: "web/src/mfa/RawTextareaProbe.ts",
    source:
      "type Builder = { readonly textarea: (attributes: unknown[], children: unknown[]) => unknown };\nexport const view = (h: Builder) => h.textarea([], []);",
    expectedRules: ["taimei(no-raw-form-element)"],
  },
  {
    name: "画面は h.select を直に書けない",
    path: "web/src/mfa/RawSelectProbe.ts",
    source:
      "type Builder = { readonly select: (attributes: unknown[], children: unknown[]) => unknown };\nexport const view = (h: Builder) => h.select([], []);",
    expectedRules: ["taimei(no-raw-form-element)"],
  },
  {
    name: "画面は h を分割代入して h.button の禁止を迂回できない",
    path: "web/src/mfa/DestructuredButtonProbe.ts",
    source:
      "type Builder = { readonly button: (attributes: unknown[], children: unknown[]) => unknown };\nexport const view = (h: Builder) => {\n  const { button: make } = h;\n  return make([], []);\n};",
    expectedRules: ["taimei(no-raw-form-element)"],
  },
  {
    name: '画面は h["input"] と書いて h.input の禁止を迂回できない',
    path: "web/src/mfa/BracketInputProbe.ts",
    source:
      'type Builder = { readonly input: (attributes: unknown[]) => unknown };\nexport const view = (h: Builder) => h["input"]([]);',
    expectedRules: ["taimei(no-raw-form-element)"],
  },
  {
    name: "domain の file は Runtime.makeApplication を呼べない",
    path: "web/src/mfa/foldkit/MakeApplicationProbe.ts",
    source:
      'import { Runtime } from "foldkit";\nexport const make = (config: Parameters<typeof Runtime.makeApplication>[0]) => Runtime.makeApplication(config);',
    expectedRules: ["taimei(no-direct-application-start)"],
  },
  {
    name: "domain の file は application を起動する関数を呼ばずに書ける",
    path: "web/src/mfa/foldkit/NoStartProbe.ts",
    source: 'import { Command } from "foldkit";\nexport { Command };',
    expectedRules: [],
  },
  {
    name: "web は相対 import で書ける",
    path: "web/src/shared/RelativeImportProbe.ts",
    source: 'import { cn } from "./utils";\nexport { cn };',
    expectedRules: [],
  },
  {
    name: "route は app/*/route.ts の外で foldkit の Route を import できない",
    path: "web/src/mfa/foldkit/RouteClassProbe.ts",
    source: 'import { Route } from "foldkit";\nexport { Route };',
    expectedRules: ["taimei(route-only-in-route-files)"],
  },
  {
    name: "app/*/foldkit/route.ts も sonner は import できない",
    path: "web/src/app/account/foldkit/route.ts",
    source:
      'import { literal } from "foldkit/route";\nimport { toast } from "sonner";\nexport { literal, toast };',
    expectedRules: ["taimei(no-sonner-in-web)"],
  },
  {
    name: "server の file は、直接の依存に無い zod を import できない",
    path: "src/passkey/ZodProbe.ts",
    source: 'import { z } from "zod";\nexport const id = z.string();',
    expectedRules: ["taimei(no-zod-import)"],
  },
  {
    name: "web の file は、zod を型だけでも import できない",
    path: "web/src/mfa/ZodTypeProbe.ts",
    source: 'import type { z } from "zod";\nexport type Id = z.ZodString;',
    expectedRules: ["taimei(no-zod-import)"],
  },
  {
    name: "試験の環境の file は、zod を import できない",
    path: "testing/ZodProbe.ts",
    source: 'import { z } from "zod";\nexport const id = z.uuid();',
    expectedRules: ["taimei(no-zod-import)"],
  },
  {
    name: "Foldkit の file は sonner を import できない",
    path: "web/src/mfa/foldkit/SonnerProbe.ts",
    source:
      'import { Command } from "foldkit";\nimport { toast } from "sonner";\nexport { Command, toast };',
    expectedRules: ["taimei(no-sonner-in-web)"],
  },
  {
    name: "web の if は braces を付ければ書ける",
    path: "web/src/shared/IfWithBracesProbe.ts",
    source:
      "export const sign = (value: number) => {\n  if (value > 0) {\n    return 1;\n  }\n  return -1;\n};",
    expectedRules: [],
  },
  {
    name: "web の test は型の cast を書ける",
    path: "web/src/shared/__tests__/CastProbe.ts",
    source: "export const asText = (value: unknown) => value as string;",
    expectedRules: [],
  },
  {
    name: "Foldkit の file は module の階層に const を置ける",
    path: "web/src/mfa/foldkit/ModuleConstProbe.ts",
    source: 'import { Command } from "foldkit";\nexport const counter = 0;\nexport { Command };',
    expectedRules: [],
  },
  {
    name: "web の test の file でも、Message の _tag で switch できない",
    path: "web/src/mfa/__tests__/SwitchProbe.test.ts",
    source:
      'type Message = { readonly _tag: "A" } | { readonly _tag: "B" };\nexport const probe = (message: Message) => {\n  switch (message._tag) {\n    case "A":\n      return 1;\n    case "B":\n      return 2;\n  }\n};',
    expectedRules: ["foldkit(no-switch-on-message-tag)"],
  },
  {
    name: "web の画面の file は Message の _tag で switch できない",
    path: "web/src/mfa/SwitchProbe.ts",
    source:
      'type Message = { readonly _tag: "A" } | { readonly _tag: "B" };\nexport const probe = (message: Message) => {\n  switch (message._tag) {\n    case "A":\n      return 1;\n    case "B":\n      return 2;\n  }\n};',
    expectedRules: ["foldkit(no-switch-on-message-tag)", "taimei(no-tag-comparison-in-web)"],
  },
  {
    name: "web の画面は Effect.die で期待される失敗を欠陥にできない",
    path: "web/src/company/DieProbe.ts",
    source: 'import { Effect } from "effect";\nexport const fail = () => Effect.die("x");',
    expectedRules: ["taimei(no-effect-die-in-web)"],
  },
  {
    name: "web の画面は Effect.orDie で期待される失敗を欠陥にできない",
    path: "web/src/membership/OrDieProbe.ts",
    source:
      'import { Effect } from "effect";\nexport const fail = (effect: Effect.Effect<number, string>) => effect.pipe(Effect.orDie);',
    expectedRules: ["taimei(no-effect-die-in-web)"],
  },
  {
    name: "本番以外の shell も Effect.orDie で失敗を欠陥にできない",
    path: "web/non-production/OrDieProbe.ts",
    source:
      'import { Effect } from "effect";\nexport const fail = (effect: Effect.Effect<number, string>) => Effect.orDie(effect);',
    expectedRules: ["taimei(no-effect-die-in-web)"],
  },
  {
    name: "web の test は Effect.die を使える",
    path: "web/src/company/__tests__/DieProbe.ts",
    source: 'import { Effect } from "effect";\nexport const fail = () => Effect.die("x");',
    expectedRules: [],
  },
  {
    name: "web の画面は失敗を型付きの失敗として返せる",
    path: "web/src/company/FailProbe.ts",
    source: 'import { Effect } from "effect";\nexport const fail = () => Effect.fail("x");',
    expectedRules: [],
  },
  {
    name: "web に page を作る独自の関数を書けない",
    path: "web/src/company/DefinePageProbe.ts",
    source: "export const definePage = <Model>(model: Model) => model;",
    expectedRules: ["taimei(no-hand-rolled-page-builders)"],
  },
  {
    name: "web に application を起動する独自の関数を書けない",
    path: "web/non-production/StartRoutingProbe.ts",
    source: "export const startRoutingApplication = () => 1;",
    expectedRules: ["taimei(no-hand-rolled-page-builders)"],
  },
  {
    name: "web で表示中の印の aria-current を AriaCurrent で手書きできない",
    path: "web/src/shared/AriaCurrentProbe.ts",
    source:
      'export const mark = (h: { AriaCurrent: (value: string) => unknown }) => h.AriaCurrent("page");',
    expectedRules: ["taimei(no-hand-written-current-marker)"],
  },
  {
    name: "web で表示中の印の aria-current を .attr で手書きできない",
    path: "web/src/app/account/AriaCurrentAttrProbe.ts",
    source:
      'export const link = (h: { a: { attr: (name: string, value: string) => unknown } }) => h.a.attr("aria-current", "page");',
    expectedRules: ["taimei(no-hand-written-current-marker)"],
  },
  {
    name: "web で表示中の印の aria-current を .attrs の object で手書きできない",
    path: "web/src/app/account/AriaCurrentAttrsProbe.ts",
    source:
      'export const link = (h: { a: { attrs: (attributes: object) => unknown } }) => h.a.attrs({ "aria-current": "page" });',
    expectedRules: ["taimei(no-hand-written-current-marker)"],
  },
  {
    name: "web で表示中の印の data-active を .attr で手書きできない",
    path: "web/src/app/account/DataActiveAttrProbe.ts",
    source:
      'export const link = (h: { a: { attr: (name: string, value: string) => unknown } }) => h.a.attr("data-active", "");',
    expectedRules: ["taimei(no-hand-written-current-marker)"],
  },
  {
    name: "web で表示中の印の data-status を手書きできない",
    path: "web/src/shared/DataStatusProbe.ts",
    source: 'export const mark = { "data-status": "active" };',
    expectedRules: ["taimei(no-hand-written-current-marker)"],
  },
  {
    name: 'web で表示中の印を DataAttribute("status") で手書きできない',
    path: "web/src/shared/DataAttributeProbe.ts",
    source:
      'export const mark = (h: { DataAttribute: (name: string, value: string) => unknown }) => h.DataAttribute("status", "active");',
    expectedRules: ["taimei(no-hand-written-current-marker)"],
  },
  {
    name: "web の link は aria-current 以外の DataAttribute を書ける",
    path: "web/src/shared/OtherDataAttributeProbe.ts",
    source:
      'export const mark = (h: { DataAttribute: (name: string, value: string) => unknown }) => h.DataAttribute("kind", "nav");',
    expectedRules: [],
  },
  {
    name: "MFA の失敗の文言を mfa-failure-messages.ts の外に書けない",
    path: "web/src/company/MfaTextProbe.ts",
    source: 'export const text = "入力されたコードが正しくありません。";',
    expectedRules: ["taimei(mfa-failure-text-only-in-mfa-failure-messages)"],
  },
  {
    name: "MFA の失敗の文言は mfa-failure-messages.ts に書ける",
    path: "web/src/mfa/mfa-failure-messages.ts",
    source: 'export const text = "入力されたコードが正しくありません。";',
    expectedRules: [],
  },
  {
    name: "MFA の失敗の文言を template の中にも書けない",
    path: "web/src/mfa/MfaTemplateProbe.ts",
    source: "export const text = (name: string) => `$" + "{name}はすでに有効です。`;",
    expectedRules: ["taimei(mfa-failure-text-only-in-mfa-failure-messages)"],
  },
  {
    name: "web に redirect の許可の検査を import できない",
    path: "web/src/auth/AllowlistImportProbe.ts",
    source:
      'import { isAllowedRedirect } from "@core/url-allowlist";\nexport { isAllowedRedirect };',
    expectedRules: ["taimei(redirect-allowlist-not-in-web)"],
  },
  {
    name: "web に validateRedirectUrl を書けない",
    path: "web/src/auth/ValidateRedirectProbe.ts",
    source: "export const validateRedirectUrl = (url: string) => url;",
    expectedRules: ["taimei(redirect-allowlist-not-in-web)"],
  },
  {
    name: "web は redirect の許可の検査と関係のない module を import できる",
    path: "web/src/auth/PlainAuthProbe.ts",
    source:
      'import { signInParamsSchema } from "@core/sign-in-params";\nexport { signInParamsSchema };',
    expectedRules: [],
  },
  {
    name: "e2e の spec に test.fixme を書けない",
    path: "e2e/FixmeProbe.e2e.ts",
    source: 'import { test } from "@playwright/test";\ntest.fixme("x", async () => {});',
    expectedRules: ["taimei(no-fixme-in-e2e)"],
  },
  {
    name: "e2e の spec は test を書ける",
    path: "e2e/PlainProbe.e2e.ts",
    source: 'import { test } from "@playwright/test";\ntest("x", async () => {});',
    expectedRules: [],
  },
  {
    name: "application の選択は build の環境の値を読めない",
    path: "web/src/app/runtime-for-path.ts",
    source: "export const isDev = import.meta.env.VITE_FLAG;",
    expectedRules: ["taimei(no-build-env-in-runtime-selection)"],
  },
  {
    name: "起動の入口 main.ts も build の環境の値を読めない",
    path: "web/src/main.ts",
    source: "export const mode = import.meta.env.PROD;",
    expectedRules: ["taimei(no-build-env-in-runtime-selection)", "taimei(no-build-mode-in-web)"],
  },
  {
    name: "runtime の選択の外の file は import.meta.env の設定値を読める",
    path: "web/src/shared/EnvValueProbe.ts",
    source: "export const token = import.meta.env.VITE_CANARY_TOKEN_ID;",
    expectedRules: [],
  },
  {
    name: "page は leave-spa を import して、document を離れる遷移を自分で起こせない",
    path: "web/src/membership/LeaveSpaImportProbe.ts",
    source: 'import { leaveSpaToSignIn } from "../shared/leave-spa";\nexport { leaveSpaToSignIn };',
    expectedRules: ["taimei(leave-spa-import-only-in-app)"],
  },
  {
    name: "application は leave-spa を import して、document を離れる遷移を起こせる",
    path: "web/src/app/LeaveSpaImportProbe.ts",
    source: 'import { leaveSpaToSignIn } from "../shared/leave-spa";\nexport { leaveSpaToSignIn };',
    expectedRules: [],
  },
  {
    name: "src が drizzle-orm の subpath を import すると、lint が止める",
    path: "src/company/DrizzleProbe.ts",
    source: 'import { sql } from "drizzle-orm/sql";\nexport const s = sql;',
    expectedRules: ["taimei(db-import-only-in-db)"],
  },
  {
    name: "src が pg を import すると、lint が止める",
    path: "src/handlers/PgProbe.ts",
    source: 'import { Pool } from "pg";\nexport const p = Pool;',
    expectedRules: ["taimei(db-import-only-in-db)"],
  },
  {
    name: "src が @core/ から db/client を import すると、lint が止める",
    path: "src/company/CoreProbe.ts",
    source: 'import { db } from "@core/../db/client";\nexport const d = db;',
    expectedRules: ["taimei(db-import-only-in-db)"],
  },
  {
    name: "src の test が相対 path で db/client を import すると、lint が止める",
    path: "src/__tests__/DbProbe.ts",
    source: 'import { db } from "../../db/client";\nexport const d = db;',
    expectedRules: [
      "taimei(db-import-in-src-tests-only-in-test-db)",
      "taimei(db-value-import-only-in-db-in-tests)",
    ],
  },
  {
    name: "testing が相対 path で db/client を import すると、lint が止める",
    path: "testing/DbProbe.ts",
    source: 'import { db } from "../db/client";\nexport const d = db;',
    expectedRules: ["taimei(db-import-only-in-db)"],
  },
  {
    name: "testing の test が drizzle-orm を import すると、lint が止める",
    path: "testing/__tests__/DrizzleProbe.ts",
    source: 'import { drizzle } from "drizzle-orm/node-postgres";\nexport const d = drizzle;',
    expectedRules: ["taimei(db-value-import-only-in-db-in-tests)"],
  },
  {
    name: "web が相対 path で db/client を import すると、lint が止める",
    path: "web/src/company/DbProbe.ts",
    source: 'import { db } from "../../../db/client";\nexport const d = db;',
    expectedRules: ["taimei(db-import-only-in-db)"],
  },
  {
    name: "SDK が相対 path で db/schema を import すると、lint が止める",
    path: "packages/auth-client/src/DbProbe.ts",
    source: 'import * as schema from "../../../db/schema";\nexport const s = schema;',
    expectedRules: ["taimei(db-import-only-in-db)"],
  },
  {
    name: "infra が pg を import すると、lint が止める",
    path: "infra/PgProbe.ts",
    source: 'import { Pool } from "pg";\nexport const p = Pool;',
    expectedRules: ["taimei(db-import-only-in-db)"],
  },
  {
    name: "e2e が相対 path で db/client を import すると、lint が止める",
    path: "e2e/DbProbe.ts",
    source: 'import { db } from "../db/client";\nexport const d = db;',
    expectedRules: ["taimei(db-import-in-e2e-only-db-testing)", "taimei(db-import-only-in-db)"],
  },
  {
    name: "db/client.ts の外の db の file が pg を import すると、lint が止める",
    path: "db/repositories/PgProbe.ts",
    source: 'import { Pool } from "pg";\nexport const p = Pool;',
    expectedRules: ["taimei(pg-import-only-in-db-client)"],
  },
  {
    name: "db/client.ts は pg を import できる",
    path: "db/client.ts",
    source: 'import { Pool } from "pg";\nexport const p = Pool;',
    expectedRules: [],
  },
  {
    name: "src/worker.ts は directive 無しで db/client を import できる",
    path: "src/worker.ts",
    source:
      'import { runWithRequestPool } from "@/db/client";\nexport const pooled = runWithRequestPool;',
    expectedRules: [],
  },
  {
    name: "test-db.ts は db/testing を import できる",
    path: "src/__tests__/test-db.ts",
    source: 'import * as seed from "@/db/testing/seed";\nexport const s = seed;',
    expectedRules: [],
  },
  {
    name: "testing は db/testing を import できる",
    path: "testing/SeedProbe.ts",
    source: 'import * as seed from "../db/testing/seed";\nexport const s = seed;',
    expectedRules: [],
  },
  {
    name: "testing の test は db/testing を import できる",
    path: "testing/__tests__/SeedProbe.ts",
    source: 'import * as seed from "../../db/testing/seed";\nexport const s = seed;',
    expectedRules: [],
  },
  {
    name: "src は db/repositories を型で import できる",
    path: "src/company/TypeProbe.ts",
    source:
      'import type { CompanyRow } from "../../db/repositories/company";\nexport type C = CompanyRow;',
    expectedRules: [],
  },
  {
    name: "src は db/enums を import できる",
    path: "src/company/EnumProbe.ts",
    source: 'import { ROLES } from "../../db/enums";\nexport const r = ROLES;',
    expectedRules: [],
  },
  {
    name: "status を書かずに Schema.TaggedError を宣言すると、lint が止める",
    path: "src/company/FailureProbe.ts",
    source:
      'import { Schema } from "effect";\nexport class Probe extends Schema.TaggedError<Probe>()("Probe", {}) {}',
    expectedRules: ["taimei(tagged-error-only-in-failure)"],
  },
  {
    name: "src/errors.ts の外で EmailError を new すると、lint が止める",
    path: "src/email/BoundaryProbe.ts",
    source:
      'import { EmailError } from "../errors";\nexport const failed = new EmailError({ cause: 1 });',
    expectedRules: ["taimei(boundary-error-construction-only-in-errors)"],
  },
  {
    name: "src/errors.ts の外で DbError を new すると、lint が止める",
    path: "src/company/BoundaryProbe.ts",
    source:
      'import { DbError } from "../errors";\nexport const failed = new DbError({ cause: 1 });',
    expectedRules: ["taimei(boundary-error-construction-only-in-errors)"],
  },
  {
    name: "src/errors.ts は境界の失敗を new できる",
    path: "src/errors.ts",
    source:
      "class DbError {\n  constructor(readonly fields: { readonly cause: unknown }) {}\n}\nexport const failed = new DbError({ cause: 1 });",
    expectedRules: [],
  },
  {
    name: "一覧に無い file が runPromise を呼ぶと、lint が止める",
    path: "src/company/RunProbe.ts",
    source:
      "export const run = (runtime: { runPromise: (effect: unknown) => unknown }, effect: unknown) => runtime.runPromise(effect);",
    expectedRules: ["taimei(effect-run-only-in-listed-files)"],
  },
  {
    name: "Date.now() を呼ぶと、lint が止める",
    path: "src/company/ClockProbe.ts",
    source: "export const now = () => Date.now();",
    expectedRules: ["taimei(clock-and-id-only-in-services)"],
  },
  {
    name: "crypto.randomUUID() を呼ぶと、lint が止める",
    path: "src/company/IdProbe.ts",
    source: "export const id = () => crypto.randomUUID();",
    expectedRules: ["taimei(clock-and-id-only-in-services)"],
  },
  {
    name: "entry の外が TTL store の driver を import すると、lint が止める",
    path: "src/company/DriverProbe.ts",
    source: 'import * as driver from "../kv-store.memory";\nexport const d = driver;',
    expectedRules: ["taimei(ttl-store-driver-import-only-in-entry-files)"],
  },
  {
    name: "email の外が send-* を import すると、lint が止める",
    path: "src/company/EmailProbe.ts",
    source: 'import * as welcome from "../email/send-welcome";\nexport const w = welcome;',
    expectedRules: ["taimei(email-send-only-in-email-wiring)"],
  },
  {
    name: "background.ts の外が Effect.forkDetach を書くと、lint が止める",
    path: "src/company/ForkProbe.ts",
    source:
      'import { Effect } from "effect";\nexport const forked = Effect.forkDetach(Effect.void);',
    expectedRules: ["taimei(run-background-only-in-background)"],
  },
  {
    name: "HttpApiSchema.WithHeaders を書くと、lint が止める",
    path: "src/handlers/HeadersProbe.ts",
    source:
      "declare const HttpApiSchema: { readonly WithHeaders: unknown };\nexport const headers = HttpApiSchema.WithHeaders;",
    expectedRules: ["taimei(no-with-headers-in-http-api)"],
  },
  {
    name: "Transport が policy を import すると、lint が止める",
    path: "src/handlers/PolicyProbe.ts",
    source: 'import * as policy from "../membership/policy";\nexport const p = policy;',
    expectedRules: ["taimei(no-policy-or-transaction-in-transport)"],
  },
  {
    name: "Transport が audit の記帳の入口を import すると、lint が止める",
    path: "src/handlers/AuditProbe.ts",
    source: 'import * as audit from "../audit/append";\nexport const a = audit;',
    expectedRules: ["taimei(no-audit-in-transport)"],
  },
  {
    name: "Transport が audit の port を import すると、port を読み出しに使ってよい file でも lint が止める",
    path: "src/handlers/spa-http-api.ts",
    source: 'import { AuditLog } from "../audit/ports";\nexport const a = AuditLog;',
    expectedRules: ["taimei(no-audit-in-transport)"],
  },
  {
    name: "use-case が audit の記帳の入口を import しても、lint は止めない",
    path: "src/passkey/AuditProbe.ts",
    source: 'import * as audit from "../audit/append";\nexport const a = audit;',
    expectedRules: [],
  },
  {
    name: "Transport が transaction を import すると、lint が止める",
    path: "src/handlers/TxProbe.ts",
    source: 'import * as transaction from "../transaction";\nexport const t = transaction;',
    expectedRules: ["taimei(no-policy-or-transaction-in-transport)"],
  },
  {
    name: "一覧に無い Transport の file が port を import すると、lint が止める",
    path: "src/handlers/PortProbe.ts",
    source: 'import * as ports from "../company/ports";\nexport const p = ports;',
    expectedRules: ["taimei(port-import-only-in-reading-transport)"],
  },
  {
    name: "Guard が hono/cookie を import すると、lint が止める",
    path: "src/membership/guard/HonoProbe.ts",
    source: 'import { getCookie } from "hono/cookie";\nexport const g = getCookie;',
    expectedRules: ["taimei(no-hono-in-guard)"],
  },
  {
    name: "契約の外の file が /api/company の path を書くと、lint が止める",
    path: "src/company/PathProbe.ts",
    source: 'export const path = "/api/company/settings";',
    expectedRules: ["taimei(spa-api-path-only-in-contract)"],
  },
  {
    name: "services/ に file を置くと、lint が止める",
    path: "src/company/services/Probe.ts",
    source: "export const x = 1;",
    expectedRules: ["taimei(no-services-or-utils-dir)"],
  },
  {
    name: "utils/ に file を置くと、lint が止める",
    path: "src/utils/Probe.ts",
    source: "export const x = 1;",
    expectedRules: ["taimei(no-services-or-utils-dir)"],
  },
  {
    name: "adapter は runPromise を呼べる",
    path: "src/handlers/run-route.ts",
    source:
      "export const run = (runtime: { runPromise: (effect: unknown) => unknown }, effect: unknown) => runtime.runPromise(effect);",
    expectedRules: [],
  },
  {
    name: "background.ts は Effect.forkDetach を書ける",
    path: "src/background.ts",
    source:
      'import { Effect } from "effect";\nexport const forked = Effect.forkDetach(Effect.void);',
    expectedRules: [],
  },
  {
    name: "boot.ts は TTL store の driver を import できる",
    path: "src/boot.ts",
    source: 'import * as driver from "./kv-store.memory";\nexport const d = driver;',
    expectedRules: [],
  },
  {
    name: "/api/auth の path は書ける",
    path: "src/company/AuthPathProbe.ts",
    source: 'export const path = "/api/auth/sign-out";',
    expectedRules: [],
  },
  {
    name: "spec が ./fixtures を import すると、lint が止める",
    path: "e2e/FixturesProbe.e2e.ts",
    source: 'import * as fixtures from "./fixtures";\nexport const f = fixtures;',
    expectedRules: ["taimei(fixtures-import-only-in-seed)"],
  },
  {
    name: "spec が page.route を呼ぶと、lint が止める",
    path: "e2e/RouteProbe.e2e.ts",
    source:
      'export const mock = (page: { route: (url: string, handler: () => void) => unknown }) => page.route("**/x", () => {});',
    expectedRules: ["taimei(page-route-only-in-contract-mock)"],
  },
  {
    name: "spec が .server.log を書くと、lint が止める",
    path: "e2e/LogProbe.e2e.ts",
    source: 'export const log = "e2e/.server.log";',
    expectedRules: ["taimei(server-log-only-in-helpers)"],
  },
  {
    name: "spec が /login-links を書くと、lint が止める",
    path: "e2e/LoginProbe.e2e.ts",
    source: 'export const path = "/testing/v1/login-links";',
    expectedRules: ["taimei(login-links-only-in-helpers)"],
  },
  {
    name: "spec が /session-age を書くと、lint が止める",
    path: "e2e/SessionAgeProbe.e2e.ts",
    source: 'export const path = "/testing/v1/session-age";',
    expectedRules: ["taimei(session-age-only-in-helpers)"],
  },
  {
    name: "spec が overflow の値を直接読むと、lint が止める",
    path: "e2e/ScrollLockProbe.e2e.ts",
    source: 'export const property = "overflow";\nexport const vertical = "overflow-y";',
    expectedRules: ["taimei(page-scroll-lock-only-in-helpers)"],
  },
  {
    name: "spec が style の overflowY を property で読むと、lint が止める",
    path: "e2e/ScrollLockProbe.e2e.ts",
    source: "export const vertical = (style: CSSStyleDeclaration) => style.overflowY;",
    expectedRules: ["taimei(page-scroll-lock-only-in-helpers)"],
  },
  {
    name: "spec が _tag を key に書くと、lint が止める",
    path: "e2e/TagProbe.e2e.ts",
    source: 'export const body = { _tag: "LastOwner" };',
    expectedRules: ["taimei(declared-failure-only-in-contract-mock)"],
  },
  {
    name: "spec は ./fixture-names を import できる",
    path: "e2e/NamesProbe.e2e.ts",
    source: 'import * as names from "./fixture-names";\nexport const n = names;',
    expectedRules: [],
  },
  {
    name: "helpers.ts は .server.log と /login-links と /session-age を書ける",
    path: "e2e/helpers.ts",
    source:
      'export const log = "e2e/.server.log";\nexport const path = "/testing/v1/login-links";\nexport const age = "/testing/v1/session-age";',
    expectedRules: [],
  },
  {
    name: "helpers.ts は overflow の値を読める",
    path: "e2e/helpers.ts",
    source: "export const vertical = (style: CSSStyleDeclaration) => style.overflowY;",
    expectedRules: [],
  },
  {
    name: "contract-mock.ts は page.route と _tag を書ける",
    path: "e2e/contract-mock.ts",
    source:
      'export const mock = (page: { route: (url: string, handler: () => void) => unknown }) => page.route("**/x", () => {});\nexport const body = { _tag: "LastOwner" };',
    expectedRules: [],
  },
  {
    name: "page が shared/leave-spa を import すると、lint が止める",
    path: "web/src/account/pages/LeaveProbe.ts",
    source:
      'import { leaveSpaTo } from "../../shared/leave-spa";\nexport const leave = leaveSpaTo;',
    expectedRules: ["taimei(leave-spa-import-only-in-app)"],
  },
  {
    name: "application の file は shared/leave-spa を import できる",
    path: "web/src/app/account/LeaveProbe.ts",
    source:
      'import { leaveSpaTo } from "../../shared/leave-spa";\nexport const leave = leaveSpaTo;',
    expectedRules: [],
  },
  {
    name: "FailureMessages 型の表を export すると、lint が止める",
    path: "web/src/company/TableProbe.ts",
    source:
      'import type { FailureMessages } from "../shared/failure-message";\nexport const MESSAGES: FailureMessages<{ readonly _tag: "A" }> = { A: "a", Unexpected: "u" };\nexport const text = MESSAGES.A;',
    expectedRules: ["taimei(failure-messages-not-exported)"],
  },
  {
    name: "export しない表は書ける",
    path: "web/src/company/LocalTableProbe.ts",
    source:
      'import type { FailureMessages } from "../shared/failure-message";\nconst MESSAGES: FailureMessages<{ readonly _tag: "A" }> = { A: "a", Unexpected: "u" };\nexport const text = MESSAGES.A;',
    expectedRules: [],
  },
  {
    name: "mfa の外が MFA の表を import すると、lint が止める",
    path: "web/src/account/MfaTableProbe.ts",
    source:
      'import { mfaFailureText } from "../mfa/mfa-failure-messages";\nexport const text = mfaFailureText;',
    expectedRules: ["taimei(mfa-failure-messages-import-only-in-mfa)"],
  },
  {
    name: "mfa の file は MFA の表を import できる",
    path: "web/src/mfa/MfaTableProbe.ts",
    source:
      'import { mfaFailureText } from "./mfa-failure-messages";\nexport const text = mfaFailureText;',
    expectedRules: [],
  },
  {
    name: "パスキーの文言の表が MFA の表を import すると、lint が止める",
    path: "web/src/passkey/passkey-failure-messages.ts",
    source:
      'import { mfaFailureText } from "../mfa/mfa-failure-messages";\nexport const text = mfaFailureText;',
    expectedRules: ["taimei(mfa-failure-messages-import-only-in-mfa)"],
  },
  {
    name: "パスキーの登録が MFA の無効化の試行枠を import すると、lint が止める",
    path: "src/passkey/register-passkey.ts",
    source:
      'import { spendDisableAttempt } from "../mfa/disable-attempt-budget";\nexport const spend = spendDisableAttempt;',
    expectedRules: ["taimei(mfa-disable-attempt-budget-only-in-disable)"],
  },
  {
    name: "無効化の試行枠の定義を、無効化の試行枠の module の外から直接数えると、lint が止める",
    path: "src/passkey/register-passkey.ts",
    source:
      'import { ATTEMPT_BUDGETS, spendAttemptBudgetFailClosed } from "../attempt-budget";\nexport const spend = (id: string) => spendAttemptBudgetFailClosed(ATTEMPT_BUDGETS.mfaDisablePerUser, id);',
    expectedRules: ["taimei(mfa-disable-budget-only-via-disable-attempt-budget)"],
  },
  {
    name: "無効化の試行枠の module は、無効化の試行枠の定義を使える",
    path: "src/mfa/disable-attempt-budget.ts",
    source:
      'import { ATTEMPT_BUDGETS } from "../attempt-budget";\nexport const BUDGET = ATTEMPT_BUDGETS.mfaDisablePerUser;',
    expectedRules: [],
  },
  {
    name: "MFA の無効化は無効化の試行枠を import できる",
    path: "src/mfa/totp/disable-mfa.ts",
    source:
      'import { spendDisableAttempt } from "../disable-attempt-budget";\nexport const spend = spendDisableAttempt;',
    expectedRules: [],
  },
  {
    name: "SDK の consumer-api.ts 以外が effect を import すると、lint が止める (peerDependencies の範囲でも)",
    path: "packages/auth-client/src/EffectProbe.ts",
    source: 'import { Option } from "effect";\nexport const o = Option;',
    expectedRules: ["taimei(sdk-effect-only-in-consumer-api)"],
  },
  {
    name: "SDK の root が ./consumer-api を re-export すると、lint が止める",
    path: "packages/auth-client/src/index.ts",
    source: 'export { ConsumerApi } from "./consumer-api";',
    expectedRules: ["taimei(sdk-effect-only-in-consumer-api)"],
  },
  {
    name: "SDK の root が拡張子付きの ./consumer-api.js を re-export しても、lint が止める",
    path: "packages/auth-client/src/index.ts",
    source: 'export * from "./consumer-api.js";',
    expectedRules: ["taimei(sdk-effect-only-in-consumer-api)"],
  },
  {
    name: "SDK の下の階層の file が ../consumer-api を import すると、lint が止める",
    path: "packages/auth-client/src/nested/probe.ts",
    source: 'import { ConsumerApi } from "../consumer-api";\nexport const c = ConsumerApi;',
    expectedRules: ["taimei(sdk-effect-only-in-consumer-api)"],
  },
  {
    name: "SDK の試験は effect を import できる (試験は配らない)",
    path: "packages/auth-client/src/__tests__/EffectProbe.test.ts",
    source: 'import { Option } from "effect";\nexport const o = Option;',
    expectedRules: [],
  },
  {
    name: "consumer の API 契約が SDK のほかの file を型で import すると、lint が止める",
    path: "packages/auth-client/src/consumer-api.ts",
    source:
      'import type { BuildAuthLoginUrlOptions } from "./url-builder";\nexport type O = BuildAuthLoginUrlOptions;',
    expectedRules: ["taimei(consumer-api-imports-only-effect)"],
  },
  {
    name: "consumer の API 契約が SDK のほかの file を値で import すると、lint が止める",
    path: "packages/auth-client/src/consumer-api.ts",
    source: 'import { buildAccountUrl } from "./url-builder";\nexport const b = buildAccountUrl;',
    expectedRules: ["taimei(consumer-api-imports-only-effect)"],
  },
  {
    name: "consumer の API 契約から OpenAPI を SDK の src で出すと、lint が止める (build と publish に入る)",
    path: "packages/auth-client/src/consumer-api.ts",
    source:
      'import { HttpApi, OpenApi } from "effect/http-api";\nexport const spec = OpenApi.fromApi(HttpApi.make("probe"));',
    expectedRules: ["taimei(consumer-api-openapi-only-in-checks)"],
  },
  {
    name: "consumer の API 契約から OpenAPI を出す fromApi を OpenApi の module から直に import しても、lint が止める",
    path: "packages/auth-client/src/consumer-api.ts",
    source:
      'import { HttpApi } from "effect/http-api";\nimport { fromApi } from "effect/http-api/OpenApi";\nexport const spec = fromApi(HttpApi.make("probe"));',
    expectedRules: ["taimei(consumer-api-openapi-only-in-checks)"],
  },
  {
    name: "consumer の API 契約から OpenAPI を出す code は SDK の checks/ に置ける",
    path: "packages/auth-client/checks/OpenApiProbe.ts",
    source:
      'import { HttpApi, OpenApi } from "effect/http-api";\nexport const spec = OpenApi.fromApi(HttpApi.make("probe"));',
    expectedRules: [],
  },
  {
    name: "consumer の API 契約は effect と effect の subpath を import できる",
    path: "packages/auth-client/src/consumer-api.ts",
    source:
      'import { Schema } from "effect";\nimport { HttpApi } from "effect/http-api";\nexport const x = [Schema, HttpApi];',
    expectedRules: [],
  },
  {
    name: "SDK が hono を型で import すると、lint が止める",
    path: "packages/auth-client/src/HonoProbe.ts",
    source: 'import type { Context } from "hono";\nexport type C = Context;',
    expectedRules: ["taimei(sdk-import-only-peer-dependencies)"],
  },
  {
    name: "SDK が next/link を import すると、lint が止める",
    path: "packages/auth-client/src/NextProbe.ts",
    source: 'import Link from "next/link";\nexport const l = Link;',
    expectedRules: ["taimei(sdk-import-only-peer-dependencies)"],
  },
  {
    name: "SDK が node:buffer を import すると、lint が止める",
    path: "packages/auth-client/src/NodeProbe.ts",
    source: 'import { Buffer } from "node:buffer";\nexport const b = Buffer;',
    expectedRules: ["taimei(sdk-import-only-peer-dependencies)"],
  },
  {
    name: "SDK は peerDependencies の package を import できる",
    path: "packages/auth-client/src/consumer-api.ts",
    source: 'import { Schema } from "effect";\nexport const s = Schema;',
    expectedRules: [],
  },
  {
    name: "SDK は peerDependencies の package の subpath を import できる",
    path: "packages/auth-client/src/consumer-api.ts",
    source: 'import { HttpApi } from "effect/http-api";\nexport const h = HttpApi;',
    expectedRules: [],
  },
  {
    name: "SDK は相対 path を import できる",
    path: "packages/auth-client/src/RelativeProbe.ts",
    source: 'import * as types from "./types";\nexport const t = types;',
    expectedRules: [],
  },
  {
    name: "scripts は依存を install する前に走るので、package を型でも import できない",
    path: "scripts/PackageTypeImport.ts",
    source: 'import type { Effect } from "effect";\nexport type Used = Effect.Effect<1>;',
    expectedRules: ["taimei(scripts-import-only-node-builtins)"],
  },
  {
    name: "scripts は依存を install する前に走るので、package を再 export できない",
    path: "scripts/PackageReExport.ts",
    source: 'export { Effect } from "effect";',
    expectedRules: ["taimei(scripts-import-only-node-builtins)"],
  },
  {
    name: "scripts は、同じ規則に従う scripts/ の中の file を import できる",
    path: "scripts/RelativeImport.ts",
    source: 'import { sibling } from "./sibling";\nexport const used = sibling;',
    expectedRules: [],
  },
  {
    name: "scripts は依存を install する前に走るので、scripts/ の file でも bare の specifier では import できない",
    path: "scripts/BareScriptsImport.ts",
    source: 'import { a } from "scripts/evil";\nexport const used = a;',
    expectedRules: ["taimei(scripts-import-only-node-builtins)"],
  },
  {
    name: "scripts は依存を install する前に走るので、scripts/ の file でも alias では import できない",
    path: "scripts/AliasScriptsImport.ts",
    source: 'import { b } from "@/scripts/evil";\nexport const used = b;',
    expectedRules: ["taimei(scripts-import-only-node-builtins)"],
  },
  {
    name: "scripts は依存を install する前に走るので、scripts/ の外の file を相対 path で import できない",
    path: "scripts/ParentImport.ts",
    source: 'import { auth } from "../src/auth";\nexport const used = auth;',
    expectedRules: ["taimei(scripts-import-only-node-builtins)"],
  },
  {
    name: "server のメールは react-dom を import できない",
    path: "src/email/ReactDomImport.ts",
    source:
      'import { renderToString } from "react-dom/server";\nexport const render = renderToString;',
    expectedRules: ["taimei(no-react-outside-web)"],
  },
  {
    name: "server は react を型でも import できない",
    path: "src/handlers/ReactTypeImport.ts",
    source: 'import type { ReactNode } from "react";\nexport type Node = ReactNode;',
    expectedRules: ["taimei(no-react-outside-web)"],
  },
  {
    name: "server のメールは @react-email の package を import できない",
    path: "src/email/ReactEmailImport.ts",
    source: 'import { Html } from "@react-email/components";\nexport const html = Html;',
    expectedRules: ["taimei(no-react-outside-web)"],
  },
  {
    name: "src の test も react を import できない",
    path: "src/__tests__/ReactImport.ts",
    source: 'import "react";',
    expectedRules: ["taimei(no-react-outside-web)"],
  },
  {
    name: "本番以外の entry も react を import できない",
    path: "testing/ReactImport.ts",
    source: 'import "react";',
    expectedRules: ["taimei(no-react-outside-web)"],
  },
  {
    name: "e2e も react を import できない",
    path: "e2e/ReactImport.ts",
    source: 'import "react";',
    expectedRules: ["taimei(no-react-outside-web)"],
  },
  {
    name: "db も react を import できない",
    path: "db/ReactImport.ts",
    source: 'import "react";',
    expectedRules: ["taimei(no-react-outside-web)"],
  },
  {
    name: "management も react を import できない",
    path: "management/ReactImport.ts",
    source: 'import "react";',
    expectedRules: ["taimei(no-react-outside-web)"],
  },
  {
    name: "react の名前で始まるだけの package は、react として止めない",
    path: "src/email/ReactIsImport.ts",
    source: 'import "react-is";',
    expectedRules: [],
  },
  {
    name: "e2e は process.cwd() から path を組めない",
    path: "e2e/CwdProbe.ts",
    source: 'import { join } from "node:path";\nexport const root = join(process.cwd(), "e2e");',
    expectedRules: ["taimei(no-process-cwd-in-e2e)"],
  },
  {
    name: "playwright.config.ts は process.cwd() を呼べない",
    path: "playwright.config.ts",
    source: "export const root = process.cwd();",
    expectedRules: ["taimei(no-process-cwd-in-e2e)"],
  },
  {
    name: "e2e は実行する dir に依らない import.meta.dirname から path を組める",
    path: "e2e/DirnameProbe.ts",
    source: "export const root = import.meta.dirname;",
    expectedRules: [],
  },
  {
    name: "e2e の外では process.cwd() を呼べる",
    path: "scripts/CwdProbe.ts",
    source: "export const root = process.cwd();",
    expectedRules: [],
  },
  {
    name: "Command は、通信の失敗 (HttpClientError) を catchTags の表で直接受けられない",
    path: "web/src/passkey/transport-failure-probe.ts",
    source:
      'import { Effect } from "effect";\nexport const recover = (effect: Effect.Effect<string, { readonly _tag: "HttpClientError" }>) => effect.pipe(Effect.catchTags({ HttpClientError: () => Effect.succeed("") }));',
    expectedRules: ["taimei(spa-transport-failure-only-in-contract-failure)"],
  },
  {
    name: "Command は、応答の decode の失敗 (SchemaError) を catchTags の表で直接受けられない",
    path: "web/src/passkey/decode-failure-probe.ts",
    source:
      'import { Effect } from "effect";\nexport const recover = (effect: Effect.Effect<string, { readonly _tag: "SchemaError" }>) => effect.pipe(Effect.catchTags({ SchemaError: () => Effect.succeed("") }));',
    expectedRules: ["taimei(spa-transport-failure-only-in-contract-failure)"],
  },
  {
    name: "Command は、通信の失敗を catchTag でも直接受けられない",
    path: "web/src/passkey/transport-failure-tag-probe.ts",
    source:
      'import { Effect } from "effect";\nexport const recover = (effect: Effect.Effect<string, { readonly _tag: "HttpClientError" }>) => effect.pipe(Effect.catchTag("HttpClientError", () => Effect.succeed("")));',
    expectedRules: ["taimei(spa-transport-failure-only-in-contract-failure)"],
  },
  {
    name: "Command は、通信の失敗を catchTag の tag の一覧でも直接受けられない",
    path: "web/src/passkey/transport-failure-tags-probe.ts",
    source:
      'import { Effect } from "effect";\nexport const recover = (effect: Effect.Effect<string, { readonly _tag: "RateLimited" | "SchemaError" }>) => effect.pipe(Effect.catchTag(["RateLimited", "SchemaError"], () => Effect.succeed("")));',
    expectedRules: ["taimei(spa-transport-failure-only-in-contract-failure)"],
  },
  {
    name: "Command は、helper が作った表を catchTags に渡せない (通信の失敗を受けていないと確かめられない)",
    path: "web/src/passkey/handler-table-probe.ts",
    source:
      'import { Effect } from "effect";\nconst handlers = () => ({ RateLimited: () => Effect.succeed("") });\nexport const recover = (effect: Effect.Effect<string, { readonly _tag: "RateLimited" }>) => effect.pipe(Effect.catchTags(handlers()));',
    expectedRules: ["taimei(spa-transport-failure-only-in-contract-failure)"],
  },
  {
    name: "Command は、変数に入れた tag を catchTag に渡せない",
    path: "web/src/passkey/tag-variable-probe.ts",
    source:
      'import { Effect } from "effect";\nconst TAG = "RateLimited";\nexport const recover = (effect: Effect.Effect<string, { readonly _tag: "RateLimited" }>) => effect.pipe(Effect.catchTag(TAG, () => Effect.succeed("")));',
    expectedRules: ["taimei(spa-transport-failure-only-in-contract-failure)"],
  },
  {
    name: "Command は、通信の失敗を catchReason でも直接受けられない",
    path: "web/src/passkey/transport-reason-probe.ts",
    source:
      'import { Effect } from "effect";\nexport const recover = (effect: Effect.Effect<string>) => effect.pipe(Effect.catchReason("HttpClientError", "TransportError", () => Effect.succeed("")));',
    expectedRules: ["taimei(spa-transport-failure-only-in-contract-failure)"],
  },
  {
    name: "Command が契約の宣言した失敗だけを catchTags の表に書いても、lint は止めない",
    path: "web/src/passkey/declared-failure-probe.ts",
    source:
      'import { Effect } from "effect";\nexport const recover = (effect: Effect.Effect<string, { readonly _tag: "RateLimited" }>) => effect.pipe(Effect.catchTags({ RateLimited: () => Effect.succeed("") }));',
    expectedRules: [],
  },
  {
    name: "契約の失敗を Message に写す module は、通信の失敗を受けられる",
    path: "web/src/shared/spa-contract-failure.ts",
    source:
      'import { Effect } from "effect";\nexport const recover = (effect: Effect.Effect<string, { readonly _tag: "HttpClientError" }>) => effect.pipe(Effect.catchTags({ HttpClientError: () => Effect.succeed("") }));',
    expectedRules: [],
  },
  {
    name: "src の test も effect の subpath を import できない",
    path: "src/company/__tests__/effect-subpath.ts",
    source: 'import "effect/sql";',
    expectedRules: ["taimei(no-effect-subpath-in-server-tests)"],
  },
  {
    name: "契約の endpoint を試験に配る表は、契約の応答の status を読むために effect/http-api を import できる",
    path: "src/__tests__/consumer-contract-samples.ts",
    source: 'import { HttpApi } from "effect/http-api"; export { HttpApi };',
    expectedRules: [],
  },
  {
    name: "契約の endpoint を試験に配る表は、effect/http-api のほかの subpath を import できない",
    path: "src/__tests__/consumer-contract-samples.ts",
    source: 'import "effect/http";',
    expectedRules: ["taimei(effect-subpath-in-contract-samples-only-http-api)"],
  },
  {
    name: "session ごとの鍵を作る code は、session cookie の生の値を読めない (表記の違う同じ session が別の鍵になる)",
    path: "src/handlers/RawSessionCookieProbe.ts",
    source:
      'import { sessionCookieOf } from "../session-cookie";\nexport const subject = (headers: Headers) => sessionCookieOf(headers);',
    expectedRules: ["taimei(raw-session-cookie-only-in-entry-redirects)"],
  },
  {
    name: "src は session cookie の名前を書けない (名前は src/session-cookie.ts の 1 か所が持つ)",
    path: "src/handlers/SessionCookieNameProbe.ts",
    source: 'export const name = "__Secure-better-auth.session_token";',
    expectedRules: ["taimei(session-cookie-name-only-in-session-cookie)"],
  },
  {
    name: "testing の smoke は session cookie の名前を書けない (受け取った cookie をそのまま渡す)",
    path: "testing/smoke/SessionCookieNameProbe.ts",
    source: 'export const name = "better-auth.session_token";',
    expectedRules: ["taimei(session-cookie-name-only-in-session-cookie)"],
  },
  {
    name: "src/session-cookie.ts は session cookie の名前を書ける",
    path: "src/session-cookie.ts",
    source: 'export const name = "__Secure-better-auth.session_token";',
    expectedRules: [],
  },
  {
    name: "cookie の有無だけを見る入口は、session cookie の生の値を読める",
    path: "src/handlers/login-shortcut.ts",
    source:
      'import { sessionCookieOf } from "../session-cookie";\nexport const signedIn = (headers: Headers) => sessionCookieOf(headers) !== undefined;',
    expectedRules: [],
  },
  {
    name: "画面は、SPA の API の要求に自分で待つ上限を付けられない",
    path: "web/src/account/ResponseLimitProbe.ts",
    source:
      'import { HttpClient } from "effect/http";\nexport const limited = HttpClient.timeout("5 seconds");',
    expectedRules: [
      "taimei(no-effect-http-value-import-in-web)",
      "taimei(spa-response-limit-only-in-spa-http-client)",
    ],
  },
  {
    name: "画面は、時間切れの文言を自分で書けない",
    path: "web/src/account/TimeoutWordingProbe.ts",
    source: 'export const text = "応答が時間切れになりました。";',
    expectedRules: ["taimei(timeout-wording-only-in-failure-message)"],
  },
  {
    name: "画面は、失敗の文言の表に自前の時間切れの文言を書けない",
    path: "web/src/account/TimedOutTextProbe.ts",
    source:
      'export const texts = { TimedOut: "タイムアウトしました。", Unexpected: "失敗しました。" };',
    expectedRules: ["taimei(timed-out-text-only-in-failure-message)"],
  },
  {
    name: "画面は、文字列の key でも失敗の文言の表に自前の時間切れの文言を書けない",
    path: "web/src/account/TimedOutTextProbe.ts",
    source: 'export const texts = { "TimedOut": "タイムアウトしました。" };',
    expectedRules: ["taimei(timed-out-text-only-in-failure-message)"],
  },
  {
    name: "画面は、時間切れと想定外の失敗をまとめて match できる",
    path: "web/src/account/TimedOutMatchProbe.ts",
    source:
      'import { Match } from "effect";\nexport const outcome = (failure: "TimedOut" | "Unexpected") => Match.value(failure).pipe(Match.whenOr("TimedOut", "Unexpected", (each) => each), Match.exhaustive);',
    expectedRules: [],
  },
  {
    name: "共有の文言の file は、時間切れの文言を表に書ける",
    path: "web/src/shared/failure-message.ts",
    source: 'export const texts = { TimedOut: "x", Unexpected: "y" };',
    expectedRules: [],
  },
  {
    name: "画面は、時間切れを自分で判定できない",
    path: "web/src/account/ResponseTimeoutProbe.ts",
    source:
      'import { Cause } from "effect";\nexport const timedOut = (error: unknown) => Cause.isTimeoutError(error);',
    expectedRules: ["taimei(response-timeout-check-only-in-spa-contract-failure)"],
  },
  {
    name: "画面は、時間切れの判定を分割代入で取り出しても自分で判定できない",
    path: "web/src/account/ResponseTimeoutProbe.ts",
    source:
      'import { Cause } from "effect";\nconst { isTimeoutError } = Cause;\nexport const timedOut = (error: unknown) => isTimeoutError(error);',
    expectedRules: ["taimei(response-timeout-check-only-in-spa-contract-failure)"],
  },
  {
    name: "画面は、パスキーの一覧の応答から行を自分で読めない",
    path: "web/src/account/PasskeyListProbe.ts",
    source: "export const rows = (list: { passkeys: unknown[] }) => list.passkeys;",
    expectedRules: ["taimei(passkey-list-only-in-passkey-settings)"],
  },
  {
    name: "検証の入口の外は、パスキーの challenge の key の接頭辞を書けない",
    path: "src/passkey/ChallengeKeyProbe.ts",
    source: 'export const key = "passkey:registration-challenge";',
    expectedRules: ["taimei(passkey-challenge-keys-only-in-webauthn)"],
  },
  {
    name: "検証の入口の外は、既知の transports の一覧で絞れない",
    path: "src/passkey/TransportsProbe.ts",
    source:
      'import { PASSKEY_TRANSPORTS } from "@/db/enums";\nexport const known = PASSKEY_TRANSPORTS;',
    expectedRules: ["taimei(passkey-transports-only-in-passkey-entry)"],
  },
  {
    name: "失敗の class は、src/failures.ts と domain の errors.ts の外で作れない",
    path: "src/company/FailureProbe.ts",
    source: 'import { failure } from "../failure";\nexport const Gone = failure("Gone", 404);',
    expectedRules: ["taimei(failure-only-in-failures-and-domain-errors)"],
  },
  {
    name: "パスキーの一覧の応答は passkey-settings.ts だけが読む: web/src/passkey/foldkit/passkey-settings.ts では lint が止めない",
    path: "web/src/passkey/foldkit/passkey-settings.ts",
    source: "export const rows = (list: { passkeys: unknown[] }) => list.passkeys;",
    expectedRules: [],
  },
  {
    name: "パスキーの一覧の応答は passkey-settings.ts だけが読む: effect/ui で書いた web/src/passkey/passkey-settings.ts でも lint が止めない",
    path: "web/src/passkey/passkey-settings.ts",
    source: "export const rows = (list: { passkeys: unknown[] }) => list.passkeys;",
    expectedRules: [],
  },
  {
    name: "パスキーの challenge の key の接頭辞は webauthn.ts だけが使う: src/passkey/webauthn.ts では lint が止めない",
    path: "src/passkey/webauthn.ts",
    source: 'export const key = "passkey:registration-challenge";',
    expectedRules: [],
  },
  {
    name: "既知の transports で絞る判定は検証の入口だけが持つ: db/schema.ts では lint が止めない",
    path: "db/schema.ts",
    source:
      'import { PASSKEY_TRANSPORTS } from "./enums";\nexport const known = PASSKEY_TRANSPORTS;',
    expectedRules: [],
  },
  {
    name: "失敗の class の置き場は 2 つ: src/failures.ts と domain の errors.ts では failure() の呼び出しを lint が止めない",
    path: "src/company/errors.ts",
    source: 'import { failure } from "../failure";\nexport const Gone = failure("Gone", 404);',
    expectedRules: [],
  },
  ...EFFECT_UI_ROW_SPECS.flatMap(effectUiRowCases),
  {
    name: "web/non-production の file も、Message の _tag で switch できない",
    path: "web/non-production/SwitchProbe.ts",
    source:
      'type Message = { readonly _tag: "A" } | { readonly _tag: "B" };\nexport const probe = (message: Message) => {\n  switch (message._tag) {\n    case "A":\n      return 1;\n    case "B":\n      return 2;\n  }\n};',
    expectedRules: [FOLDKIT_SWITCH_ON_MESSAGE_TAG, TAG_COMPARISON_IN_WEB],
  },
  {
    name: "web/non-production の file も、_tag を === で比べられない",
    path: "web/non-production/TagComparisonProbe.ts",
    source:
      'export const isSignedIn = (viewer: { readonly _tag: string }) => viewer._tag === "SignedIn";',
    expectedRules: [TAG_COMPARISON_IN_WEB],
  },
  {
    name: "web/non-production の file は、union の guards で分けられる",
    path: "web/non-production/GuardProbe.ts",
    source:
      "declare const Viewer: { readonly guards: { readonly SignedIn: (value: unknown) => boolean } };\nexport const isSignedIn = (viewer: unknown) => Viewer.guards.SignedIn(viewer);",
    expectedRules: [],
  },
];

const TYPE_AWARE_CASES: readonly Case[] = [
  {
    name: "型を使う lint: Promise でない値を await できない (await-thenable)",
    path: "src/type-aware/await-thenable.ts",
    source: "export const waitFor = async (value: number) => {\n  await value;\n};",
    expectedRules: ["typescript(await-thenable)"],
  },
  {
    name: "型を使う lint: 配列の要素を delete できない (no-array-delete)",
    path: "src/type-aware/no-array-delete.ts",
    source: "export const dropFirst = (values: number[]) => {\n  delete values[0];\n};",
    expectedRules: ["typescript(no-array-delete)"],
  },
  {
    name: "型を使う lint: toString を持たない object を文字列にできない (no-base-to-string)",
    path: "src/type-aware/no-base-to-string.ts",
    source: "export const describe = (value: { count: number }) => String(value);",
    expectedRules: ["typescript(no-base-to-string)"],
  },
  {
    name: "型を使う lint: union に同じ型を重ねられない (no-duplicate-type-constituents)",
    path: "src/type-aware/no-duplicate-type-constituents.ts",
    source: "export type Name = string | string;",
    expectedRules: ["typescript(no-duplicate-type-constituents)"],
  },
  {
    name: "型を使う lint: Promise を待たずに捨てられない (no-floating-promises)",
    path: "src/type-aware/no-floating-promises.ts",
    source: "export const start = () => {\n  Promise.resolve(1);\n};",
    expectedRules: ["typescript(no-floating-promises)"],
  },
  {
    name: "型を使う lint: web/src でも Promise を待たずに捨てられない (no-floating-promises)",
    path: "web/src/type-aware/NoFloatingPromises.ts",
    source: "export const probe = () => {\n  Promise.resolve(1);\n};",
    expectedRules: ["typescript(no-floating-promises)"],
  },
  {
    name: "型を使う lint: 配列を for-in で回せない (no-for-in-array)",
    path: "src/type-aware/no-for-in-array.ts",
    source:
      "export const count = (values: number[]) => {\n  let total = 0;\n  for (const index in values) {\n    total += index.length;\n  }\n  return total;\n};",
    expectedRules: ["typescript(no-for-in-array)"],
  },
  {
    name: "型を使う lint: 文字列を timer に渡して評価させられない (no-implied-eval)",
    path: "src/type-aware/no-implied-eval.ts",
    source: 'export const schedule = () => setTimeout("globalThis.x = 1", 0);',
    expectedRules: ["typescript(no-implied-eval)"],
  },
  {
    name: "型を使う lint: void を返す式に void を付けられない (no-meaningless-void-operator)",
    path: "src/type-aware/no-meaningless-void-operator.ts",
    source: "const run = (): void => {};\nexport const runAgain = () => void run();",
    expectedRules: ["typescript(no-meaningless-void-operator)"],
  },
  {
    name: "型を使う lint: 文字列を配列に spread できない (no-misused-spread)",
    path: "src/type-aware/no-misused-spread.ts",
    source: "export const letters = (text: string) => [...text];",
    expectedRules: ["typescript(no-misused-spread)"],
  },
  {
    name: "型を使う lint: union を unknown で潰せない (no-redundant-type-constituents)",
    path: "src/type-aware/no-redundant-type-constituents.ts",
    source: "export type Value = unknown | string;",
    expectedRules: ["typescript(no-redundant-type-constituents)"],
  },
  {
    name: "型を使う lint: 数でない値に単項の - を付けられない (no-unsafe-unary-minus)",
    path: "src/type-aware/no-unsafe-unary-minus.ts",
    source: "export const negate = (text: string) => -text;",
    expectedRules: ["typescript(no-unsafe-unary-minus)"],
  },
  {
    name: "型を使う lint: 比べる関数無しで数の配列を sort できない (require-array-sort-compare)",
    path: "src/type-aware/require-array-sort-compare.ts",
    source: "export const ordered = (values: number[]) => values.sort();",
    expectedRules: ["typescript(require-array-sort-compare)"],
  },
  {
    name: "型を使う lint: object を template に埋め込めない (restrict-template-expressions)",
    path: "src/type-aware/restrict-template-expressions.ts",
    source: `export const label = (value: { count: number }) => \`\${value}\`;`,
    expectedRules: ["typescript(no-base-to-string)", "typescript(restrict-template-expressions)"],
  },
  {
    name: "型を使う lint: Promise を条件に使えない (no-misused-promises)",
    path: "src/type-aware/no-misused-promises.ts",
    source: "export const ready = (pending: Promise<void>) => (pending ? 1 : 0);",
    expectedRules: ["typescript(no-misused-promises)"],
  },
  {
    name: "型を使う lint: try の中の Promise を待たずに返せない (return-await)",
    path: "src/type-aware/return-await.ts",
    source:
      "export const load = async () => {\n  try {\n    return Promise.resolve(1);\n  } catch {\n    return 0;\n  }\n};",
    expectedRules: ["typescript(return-await)"],
  },
  {
    name: "型を使う lint: enum を文字列の literal と比べられない (no-unsafe-enum-comparison)",
    path: "src/type-aware/no-unsafe-enum-comparison.ts",
    source: 'enum Kind {\n  A = "a",\n}\nexport const isA = (kind: Kind) => kind === "a";',
    expectedRules: ["typescript(no-unsafe-enum-comparison)"],
  },
  {
    name: "型を使う lint: enum に数と文字列を混ぜられない (no-mixed-enums)",
    path: "src/type-aware/no-mixed-enums.ts",
    source: 'export enum Mixed {\n  A = 0,\n  B = "b",\n}',
    expectedRules: ["typescript(no-mixed-enums)"],
  },
  {
    name: "型を使う lint: 文字列と object を + でつなげない (restrict-plus-operands)",
    path: "src/type-aware/restrict-plus-operands.ts",
    source: "export const join = (text: string, value: { count: number }) => text + value;",
    expectedRules: ["typescript(no-base-to-string)", "typescript(restrict-plus-operands)"],
  },
  {
    name: "型を使う lint: unknown を経由して型を狭める cast を書けない (no-unsafe-type-assertion)",
    path: "src/type-aware/no-unsafe-type-assertion.ts",
    source: "type Row = { id: string };\nexport const r = { id: 1 } as unknown as Row;",
    expectedRules: ["typescript(no-unsafe-type-assertion)"],
  },
  {
    name: "型を使う lint: any の値を型の注釈で受けられない (no-unsafe-assignment)",
    path: "src/type-aware/no-unsafe-assignment.ts",
    source: 'type Row = { id: string };\nexport const r: Row = JSON.parse("{}");',
    expectedRules: ["typescript(no-unsafe-assignment)"],
  },
  {
    name: "型を使う lint: any の値を関数の引数に渡せない (no-unsafe-argument)",
    path: "src/type-aware/no-unsafe-argument.ts",
    source: 'const take = (id: string) => id;\nexport const r = take(JSON.parse("{}"));',
    expectedRules: ["typescript(no-unsafe-argument)"],
  },
  {
    name: "型を使う lint: any の値を関数から返せない (no-unsafe-return)",
    path: "testing/no-unsafe-return.ts",
    source: "export const read = (text: string): unknown[] => JSON.parse(text);",
    expectedRules: ["typescript(no-unsafe-return)"],
  },
  {
    name: "型を使う lint: any の値の property を読めない (no-unsafe-member-access)",
    path: "src/type-aware/no-unsafe-member-access.ts",
    source: 'const raw = JSON.parse("{}");\nexport const id: unknown = raw.id;',
    expectedRules: ["typescript(no-unsafe-assignment)", "typescript(no-unsafe-member-access)"],
  },
  {
    name: "型を使う lint: any の値を関数として呼べない (no-unsafe-call)",
    path: "src/__tests__/no-unsafe-call.test.ts",
    source: 'const raw = JSON.parse("{}");\nexport const run = (): void => {\n  raw();\n};',
    expectedRules: ["typescript(no-unsafe-assignment)", "typescript(no-unsafe-call)"],
  },
  {
    name: "型を使う lint: 型の別名を経由しても、試験の file でも、型を狭める cast を書けない (no-unsafe-type-assertion)",
    path: "src/handlers/__tests__/aliased-cast.test.ts",
    source:
      "type Session = { user: { id: string } };\ntype S = Session;\nexport const s = {} as S;",
    expectedRules: ["typescript(no-unsafe-type-assertion)"],
  },
  {
    name: "型を使う lint: unknown の変数から 1 回だけ狭める cast も書けない (no-unsafe-type-assertion)",
    path: "testing/unknown-cast.ts",
    source:
      "type Row = { id: string };\nconst raw: unknown = { id: 1 };\nexport const r = raw as Row;",
    expectedRules: ["typescript(no-unsafe-type-assertion)"],
  },
  {
    name: "型を使う lint: 型を広げる cast と as const は止めない (no-unsafe-type-assertion)",
    path: "src/type-aware/widening-cast.ts",
    source: "export const u = { id: 1 } as unknown;\nexport const c = { a: 1 } as const;",
    expectedRules: [],
  },
  {
    name: "型を使う lint: src・testing の外 (db) でも、型を狭める cast を書けない (no-unsafe-type-assertion)",
    path: "db/type-aware/narrowing-cast.ts",
    source: "type Row = { id: string };\nexport const r = {} as Row;",
    expectedRules: ["typescript(no-unsafe-type-assertion)"],
  },
  {
    name: "型を使う lint: src・testing の外 (web) でも、any の値を注釈で受けられない (no-unsafe-assignment)",
    path: "web/src/type-aware/any-annotation.ts",
    source: 'type Row = { id: string };\nexport const r: Row = JSON.parse("{}");',
    expectedRules: ["typescript(no-unsafe-assignment)"],
  },
  {
    name: "型を使う lint: test の file では await-thenable を止めない (bun の matcher の型が void のため)",
    path: "src/__tests__/await-matcher.test.ts",
    source: "export const waitFor = async (value: number) => {\n  await value;\n};",
    expectedRules: [],
  },
];

const Diagnostic = Schema.Struct({
  code: Schema.String,
  filename: Schema.String,
  labels: Schema.Array(Schema.Struct({ span: Schema.Struct({ line: Schema.Int }) })),
});

type Diagnostic = typeof Diagnostic.Type;

const OxlintReport = Schema.Struct({
  diagnostics: Schema.Array(Diagnostic),
  number_of_files: Schema.Int,
});

const groupsWithDistinctPaths = (cases: readonly Case[]): Case[][] =>
  cases.reduce<Case[][]>((groups, testCase) => {
    const group = groups.find((candidate) => candidate.every(({ path }) => path !== testCase.path));
    if (group === undefined) groups.push([testCase]);
    else group.push(testCase);
    return groups;
  }, []);

const JsPlugins = Schema.Array(
  Schema.StructWithRest(Schema.Struct({ specifier: Schema.String }), [UnknownRecord]),
);

const configWithJsPluginsFromRepo = (): string => {
  const config = decodeJson(UnknownRecord, readFileSync(join(REPO_ROOT, ".oxlintrc.json"), "utf8"));
  const jsPlugins = Schema.decodeUnknownSync(JsPlugins)(config["jsPlugins"] ?? []).map(
    (plugin) => ({
      ...plugin,
      specifier: plugin.specifier.startsWith("./")
        ? join(REPO_ROOT, plugin.specifier)
        : join(REPO_ROOT, "node_modules", plugin.specifier),
    }),
  );
  return JSON.stringify({ ...config, jsPlugins });
};

const fixtureDirs: string[] = [];
const lintedFileCounts: { readonly written: number; readonly linted: number }[] = [];
const rulesByCase = new Map<Case, string[]>();

const TYPE_AWARE_TSCONFIG = JSON.stringify({
  compilerOptions: {
    strict: true,
    noEmit: true,
    target: "ES2023",
    module: "esnext",
    moduleResolution: "bundler",
    skipLibCheck: true,
    types: [],
  },
  include: ["**/*.ts"],
});

type LintMode = "Syntax" | "TypeAware";

const OXLINT_ARGS: Record<LintMode, readonly string[]> = {
  Syntax: ["--format", "json", "."],
  TypeAware: ["--type-aware", "--format", "json", "."],
};

const lintFixtureFiles = (
  files: readonly Pick<Case, "path" | "source">[],
  mode: LintMode = "Syntax",
): readonly Diagnostic[] => {
  const fixtureDir = mkdtempSync(join(tmpdir(), "oxlint-rules-"));
  fixtureDirs.push(fixtureDir);
  writeFileSync(join(fixtureDir, ".oxlintrc.json"), configWithJsPluginsFromRepo());
  mkdirSync(join(fixtureDir, "packages/auth-client/src"), { recursive: true });
  writeFileSync(join(fixtureDir, "packages/auth-client/src/types.ts"), "export type Types = 1;\n");
  writeFileSync(
    join(fixtureDir, "packages/auth-client/package.json"),
    readFileSync(join(REPO_ROOT, "packages/auth-client/package.json"), "utf8"),
  );
  for (const { path, source } of files) {
    mkdirSync(dirname(join(fixtureDir, path)), { recursive: true });
    writeFileSync(join(fixtureDir, path), `${source}\n`);
  }
  if (mode === "TypeAware") {
    writeFileSync(join(fixtureDir, "tsconfig.json"), TYPE_AWARE_TSCONFIG);
  }
  const result = spawnSync(OXLINT, [...OXLINT_ARGS[mode]], {
    cwd: fixtureDir,
    encoding: "utf8",
    maxBuffer: 1 << 30,
    env: {
      ...process.env,
      OXLINT_TSGOLINT_PATH: join(REPO_ROOT, "node_modules/oxlint-tsgolint/bin/tsgolint.js"),
    },
  });
  const { diagnostics, number_of_files } = decodeJson(OxlintReport, result.stdout);
  lintedFileCounts.push({ written: files.length + 1, linted: number_of_files });
  return diagnostics;
};

const lintGroup = (group: readonly Case[], mode: LintMode = "Syntax"): void => {
  const diagnostics = lintFixtureFiles(group, mode);
  for (const testCase of group) {
    rulesByCase.set(
      testCase,
      [
        ...new Set(
          diagnostics.filter(({ filename }) => filename === testCase.path).map(({ code }) => code),
        ),
      ].toSorted(),
    );
  }
};

const OXLINT_RUNS_FOR_ALL_FIXTURE_GROUPS_TIMEOUT_MS = 60_000;

beforeAll(() => {
  for (const group of groupsWithDistinctPaths(CASES)) lintGroup(group);
  lintGroup(TYPE_AWARE_CASES, "TypeAware");
  lintImportBanZones();
}, OXLINT_RUNS_FOR_ALL_FIXTURE_GROUPS_TIMEOUT_MS);

afterAll(() => {
  for (const fixtureDir of fixtureDirs) rmSync(fixtureDir, { recursive: true, force: true });
});

describe("lint の rule は、oxlint で決めた path に効く", () => {
  test.each([...CASES, ...TYPE_AWARE_CASES])("$name", (testCase: Case) => {
    expect(rulesByCase.get(testCase)).toEqual([...testCase.expectedRules].toSorted());
  });

  test("fixture の file はすべて oxlint に読まれるので、指摘の無い case は読み飛ばしで通らない", () => {
    expect(lintedFileCounts.map(({ linted }) => linted)).toEqual(
      lintedFileCounts.map(({ written }) => written),
    );
  });

  test("lint の plugin の rule は、どれもこの file の fixture が、その rule の指摘を期待している", () => {
    const expected = new Set(
      [...CASES, ...TYPE_AWARE_CASES].flatMap((testCase) => testCase.expectedRules),
    );
    expect(
      Object.keys(taimeiPlugin.rules)
        .toSorted()
        .filter((rule) => !expected.has(`taimei(${rule})`)),
    ).toEqual([]);
  });
});

const OxlintRuleInfos = Schema.Array(
  Schema.Struct({ value: Schema.String, category: Schema.String, type_aware: Schema.Boolean }),
);

const ruleNameOf = (key: string) => key.split("/").at(-1) ?? key;

const isOff = (setting: RuleSetting) => {
  const level = typeof setting === "object" ? setting[0] : setting;
  return level === "off" || level === 0 || level === "allow";
};

const oxlintRuleInfos = () =>
  decodeJson(
    OxlintRuleInfos,
    spawnSync(OXLINT, ["--rules", "--format", "json"], { encoding: "utf8" }).stdout,
  );

const enabledTypeAwareRuleNames = (): string[] => {
  const config = readOxlintConfig();
  const typeAwareRules = oxlintRuleInfos().filter((rule) => rule.type_aware);
  const topLevel = config.rules ?? {};
  const offAtTopLevel = new Set(
    Object.entries(topLevel)
      .filter(([, setting]) => isOff(setting))
      .map(([key]) => ruleNameOf(key)),
  );
  const byCategory = typeAwareRules
    .filter(
      (rule) =>
        config.categories?.[rule.category] !== undefined &&
        config.categories[rule.category] !== "off" &&
        !offAtTopLevel.has(rule.value),
    )
    .map((rule) => rule.value);
  const typeAware = new Set(typeAwareRules.map((rule) => rule.value));
  const explicit = [topLevel, ...(config.overrides ?? []).map((override) => override.rules ?? {})]
    .flatMap((settings) => Object.entries(settings))
    .filter(([key, setting]) => typeAware.has(ruleNameOf(key)) && !isOff(setting))
    .map(([key]) => ruleNameOf(key));
  return [...new Set([...byCategory, ...explicit])].toSorted();
};

const DISABLE_DIRECTIVE_COMMENT =
  /(?:^|[^"'`\w])(\/\/[^\n]*?(?:oxlint|eslint)-disable[^\n]*|\/\*[^\n]*?(?:oxlint|eslint)-disable[^\n]*?\*\/)/g;

const disableDirectivesIn = (text: string) =>
  [...text.matchAll(DISABLE_DIRECTIVE_COMMENT)].map(([, matched = ""]) => {
    const comment = matched.trim();
    const value = comment.startsWith("//") ? comment.slice(2) : comment.slice(2, -2);
    return { comment, directive: parseDisableNextLine(value) };
  });

const disableDirectivesOutsideNextLineForm = (text: string) =>
  disableDirectivesIn(text)
    .filter(
      ({ directive }) =>
        directive === undefined ||
        directive.ruleNames.length === 0 ||
        directive.reason === undefined ||
        directive.reason === "",
    )
    .map(({ comment }) => comment);

describe("型を使う lint は、CI の lint で走り、有効な rule ごとに fixture を持つ", () => {
  test("package.json の lint は、oxlint に --type-aware を渡す", () => {
    const { scripts = {} } = readPackageJson();
    const oxlintArguments = (scripts.lint ?? "").split("&&")[0]?.trim().split(/\s+/) ?? [];
    expect(oxlintArguments[0]).toBe("oxlint");
    expect(oxlintArguments).toContain("--type-aware");
  });

  test("有効にした型を使う rule は、どれもこの file の fixture に名前がある", () => {
    const enabled = enabledTypeAwareRuleNames();
    expect(enabled.length).toBeGreaterThan(0);
    const fixtures = readFileSync(import.meta.path, "utf8");
    expect(enabled.filter((rule) => !fixtures.includes(`typescript(${rule})`))).toEqual([]);
  });

  test("lint の行の例外 (allowedIn と allowedMatches) は、どれも repo にある file に当たる (消した file への例外を残さない)", () => {
    const files = repoFiles().filter((file) => existsSync(join(REPO_ROOT, file)));
    expect(files.length).toBeGreaterThan(0);
    expect(allowedGlobsMatchingNoFile(files)).toEqual([]);
  });

  test("buttonLinkView の import を止める行が名指す button-view の module は、repo にある (file を移すと止める行が黙って外れる)", () => {
    expect(existsSync(join(REPO_ROOT, `${SHARED_BUTTON_VIEW_MODULE}.ts`))).toBe(true);
  });

  test("lint の行の message が名指す file の path は、どれも repo にある file に当たる (file を移した変更は、message の path も替える)", () => {
    const files = repoFiles().filter((file) => existsSync(join(REPO_ROOT, file)));
    expect(files.length).toBeGreaterThan(0);
    expect(messagePathsMatchingNoFile(files)).toEqual([]);
  });

  test("型検査を外す例外は、表に並べた path と理由の組ごとに、その file にちょうど 1 つある (写した directive と、directive の無い表の行を残さない)", () => {
    const reasonsIn = (path: string) =>
      disableDirectivesIn(readFileSync(join(REPO_ROOT, path), "utf8")).flatMap(({ directive }) =>
        directive?.ruleNames.some(isUnsafeRule) === true && directive.reason !== undefined
          ? [directive.reason]
          : [],
      );
    for (const [path, reasons] of Object.entries(UNSAFE_TYPE_EXCEPTIONS)) {
      expect({ path, reasons: reasonsIn(path).toSorted() }).toEqual({
        path,
        reasons: [...reasons].toSorted(),
      });
    }
  });

  test("oxlint は規則の名前の無い disable を同じ行の plugin の指摘にも当て、行の表の指摘まで消すので、repo の disable の directive は「oxlint-disable-next-line 規則 -- 理由」の形だけにする", () => {
    const ignored = (readOxlintConfig().ignorePatterns ?? []).map((glob) => new Bun.Glob(glob));
    const offending = repoFiles()
      .filter(
        (file) =>
          /\.(ts|tsx|mts|js|mjs|cjs)$/.test(file) && !ignored.some((glob) => glob.match(file)),
      )
      .flatMap((file) =>
        disableDirectivesOutsideNextLineForm(readFileSync(join(REPO_ROOT, file), "utf8")).map(
          (directive) => `${file}: ${directive}`,
        ),
      );
    expect(offending).toEqual([]);
  });

  test("「oxlint-disable-next-line 規則 -- 理由」の外の disable の directive は、形ごとに報告される", () => {
    expect(
      disableDirectivesOutsideNextLineForm(
        [
          "// oxlint-disable-line",
          "/* oxlint-disable */",
          "// eslint-disable-next-line typescript/no-unsafe-type-assertion -- 理由",
          "// oxlint-disable-next-line -- 理由",
          "// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- 理由",
          'const probe = "// oxlint-disable-line";',
        ].join("\n"),
      ),
    ).toEqual([
      "// oxlint-disable-line",
      "/* oxlint-disable */",
      "// eslint-disable-next-line typescript/no-unsafe-type-assertion -- 理由",
      "// oxlint-disable-next-line -- 理由",
    ]);
  });
});

type NamedImport = readonly [string, string];

type ImportBanZone = {
  readonly name: string;
  readonly paths: readonly string[];
  readonly everyForm: readonly string[];
  readonly named: readonly NamedImport[];
};

const SERVER_EFFECT_SUBPATHS = [
  "effect/crypto",
  "effect/http",
  "effect/http/HttpClient",
  "effect/persistence",
  "effect/reactivity",
  "effect/sql",
  "effect/testing",
  "effect/ui",
  "effect/ui/html",
  "effect/ui/html/MarkdownContent",
  "effect/ui/html/testing",
  "effect/ui/kit",
  "effect/ui/testing",
  "effect/unstable/http",
];

const WEB_EFFECT_SUBPATHS = [
  "effect/http-api",
  "effect/http/HttpClient",
  "effect/reactivity",
  "effect/sql",
  "effect/testing",
  "effect/ui/html/MarkdownContent",
  "effect/unstable/http",
];

const SUBPATH_PROBE = "probe-subpath";

const withSubpaths = (packages: readonly string[]): string[] =>
  packages.flatMap((name) => [name, `${name}/${SUBPATH_PROBE}`]);

const WEB_FORBIDDEN_SPECIFIERS = [
  "@/db/schema",
  "@/x",
  "react",
  "react-dom",
  "react-dom/client",
  "react/jsx-runtime",
  ...withSubpaths(["sonner"]),
];

const SERVER_IMPLEMENTATION_PATHS = [
  "src/handlers/probe.ts",
  "src/session-cookie.ts",
  "testing/probe.ts",
];

const SERVER_TEST_AND_TOOL_PATHS = [
  "src/auth.ts",
  "src/company/__tests__/probe.ts",
  "src/company/__tests__/probe.test.ts",
  "src/company/__tests__/probe-contract.ts",
  "src/__tests__/probe-contract.ts",
  "src/handlers/__tests__/probe-http-api.ts",
  "db/probe.ts",
  "db/testing/probe.ts",
  "db/__tests__/probe.test.ts",
  "management/probe.ts",
  "testing/__tests__/probe.ts",
];

const BANNED_ACROSS_SERVER = [
  ...withSubpaths(
    packagesBannedOnEvery([...SERVER_IMPLEMENTATION_PATHS, ...SERVER_TEST_AND_TOOL_PATHS]),
  ),
  "foldkit/html",
  ...withSubpaths(["foldkit/route"]),
  "lucide/icons",
  "@foldkit/ui/dialog",
];

const BANNED_ACROSS_WEB = [...WEB_EFFECT_SUBPATHS, ...WEB_FORBIDDEN_SPECIFIERS];

const BANNED_OUTSIDE_DIALOG_VIEW = [...BANNED_ACROSS_WEB, "@foldkit/ui/dialog"];

const EFFECT_UI_TESTING_SPECIFIERS = ["effect/ui/testing", "effect/ui/html/testing"];

const QUERY_AND_ATOM_NAMES: readonly NamedImport[] = [
  ["effect/ui", "Query"],
  ["effect/ui", "QueryPersistence"],
  ["effect/ui", "UiAtom"],
  ["effect/ui", "UiHttpApi"],
  ["effect/ui", "UiRpc"],
];

const FOLDKIT_DIALOG_NAMES: readonly NamedImport[] = [["@foldkit/ui", "Dialog"]];

const KIT_DIALOG_NAMES: readonly NamedImport[] = [
  ["effect/ui/kit", "Dialog"],
  ["effect/ui/kit", "AlertDialog"],
];

const ROUTE_NAMES: readonly NamedImport[] = [
  ["foldkit", "Route"],
  ["effect/ui", "Route"],
];

const KIT_FORM_PART_NAMES: readonly NamedImport[] = [
  ["effect/ui/kit", "Button"],
  ["effect/ui/kit", "Input"],
  ["effect/ui/kit", "Select"],
  ["effect/ui/kit", "Checkbox"],
  ["effect/ui/kit", "Switch"],
];

const BROWSER_MOUNT_NAMES: readonly NamedImport[] = [
  ["effect/ui/html", "BrowserHost"],
  ["effect/ui/html", "BrowserRouter"],
  ["effect/ui/html", "HtmlHydrate"],
];

const WEB_STOPPED_NAMES: readonly NamedImport[] = [
  ...FOLDKIT_DIALOG_NAMES,
  ...KIT_DIALOG_NAMES,
  ...ROUTE_NAMES,
  ...BROWSER_MOUNT_NAMES,
  ...QUERY_AND_ATOM_NAMES,
  ...KIT_FORM_PART_NAMES,
];

const WEB_STOPPED_SPECIFIERS = [
  ...BANNED_OUTSIDE_DIALOG_VIEW,
  ...withSubpaths(["foldkit/route", "zod"]),
  ...EFFECT_UI_TESTING_SPECIFIERS,
];

const WEB_STOPPED_SPECIFIERS_WITH_FOLDKIT = [
  ...WEB_STOPPED_SPECIFIERS,
  ...withSubpaths(["foldkit", "@foldkit/ui"]),
  "foldkit/html",
];

const keyOf = (item: string | NamedImport): string => JSON.stringify(item);

const without = <Item extends string | NamedImport>(
  items: readonly Item[],
  allowed: readonly Item[],
): Item[] => items.filter((item) => !allowed.some((entry) => keyOf(entry) === keyOf(item)));

const IMPORT_BAN_ZONES: ImportBanZone[] = [
  {
    name: "server の実装 (src と testing の test 以外)",
    paths: SERVER_IMPLEMENTATION_PATHS,
    everyForm: [...BANNED_ACROSS_SERVER, "effect/http-api", ...SERVER_EFFECT_SUBPATHS],
    named: [["better-auth/cookies", "getSessionCookie"]],
  },
  {
    name: "server の test・db・management・src/auth.ts",
    paths: SERVER_TEST_AND_TOOL_PATHS,
    everyForm: [...BANNED_ACROSS_SERVER, "effect/http-api", ...SERVER_EFFECT_SUBPATHS],
    named: [],
  },
  {
    name: "契約の file (src/**/*-contract.ts と src/spa-contract-table.ts)",
    paths: [
      "src/probe-contract.ts",
      "src/company/probe-contract.ts",
      "src/mfa/totp/probe-contract.ts",
      "src/spa-contract-table.ts",
    ],
    everyForm: [...BANNED_ACROSS_SERVER, ...SERVER_EFFECT_SUBPATHS],
    named: [
      ["better-auth/cookies", "getSessionCookie"],
      ["effect/http-api", "HttpApiBuilder"],
      ["effect/http-api", "HttpApiTest"],
    ],
  },
  {
    name: "Hono に載せる実装 (src/handlers/*-http-api.ts)",
    paths: ["src/handlers/probe-http-api.ts"],
    everyForm: [
      ...BANNED_ACROSS_SERVER,
      ...SERVER_EFFECT_SUBPATHS.filter((specifier) => specifier !== "effect/http"),
    ],
    named: [["better-auth/cookies", "getSessionCookie"]],
  },
  {
    name: "e2e (e2e/fixtures.ts 以外)",
    paths: ["e2e/probe.e2e.ts", "e2e/helpers.ts"],
    everyForm: ["effect", "effect/http-api", ...SERVER_EFFECT_SUBPATHS, ...withSubpaths(["zod"])],
    named: [],
  },
  {
    name: "web の画面と shared (試験の file 以外)",
    paths: [
      "web/src/company/foldkit/probe.ts",
      "web/src/app/account/foldkit/main.ts",
      "web/non-production/probe.ts",
      "web/vite.config.ts",
    ],
    everyForm: WEB_STOPPED_SPECIFIERS,
    named: WEB_STOPPED_NAMES,
  },
  {
    name: "web/src の foldkit/ の外の画面 (試験の file 以外。Foldkit を import できない)",
    paths: ["web/src/company/probe.ts"],
    everyForm: WEB_STOPPED_SPECIFIERS_WITH_FOLDKIT,
    named: WEB_STOPPED_NAMES,
  },
  {
    name: "web の shared/ui の部品 (effect/ui/kit の Button・Input・Select・Checkbox・Switch を import でき、Foldkit を import できない)",
    paths: ["web/src/shared/ui/button-view.ts"],
    everyForm: WEB_STOPPED_SPECIFIERS_WITH_FOLDKIT,
    named: without(WEB_STOPPED_NAMES, KIT_FORM_PART_NAMES),
  },
  {
    name: "web の effect/ui の dialog の部品 (web/src/shared/ui/dialog-view.ts。effect/ui/kit の Dialog・AlertDialog と form の部品を import でき、Foldkit を import できない)",
    paths: ["web/src/shared/ui/dialog-view.ts"],
    everyForm: WEB_STOPPED_SPECIFIERS_WITH_FOLDKIT,
    named: without(without(WEB_STOPPED_NAMES, KIT_FORM_PART_NAMES), KIT_DIALOG_NAMES),
  },
  {
    name: "web の試験 (__tests__ の下。effect/ui/testing と effect/ui/html/testing を import できる)",
    paths: ["web/src/company/__tests__/probe.test.ts", "web/src/app/account/__tests__/probe.ts"],
    everyForm: without(WEB_STOPPED_SPECIFIERS, EFFECT_UI_TESTING_SPECIFIERS),
    named: WEB_STOPPED_NAMES,
  },
  {
    name: "web の route (web/src/app/*/route.ts と web/src/app/*/foldkit/route.ts)",
    paths: ["web/src/app/account/foldkit/route.ts"],
    everyForm: without(WEB_STOPPED_SPECIFIERS, withSubpaths(["foldkit/route"])),
    named: without(WEB_STOPPED_NAMES, ROUTE_NAMES),
  },
  {
    name: "web の application の entry (web/src/app/*/entry.ts・web/src/app/*/foldkit/entry.ts・web/non-production/main.ts。BrowserHost・BrowserRouter・HtmlHydrate を import できる)",
    paths: ["web/src/app/account/foldkit/entry.ts", "web/non-production/main.ts"],
    everyForm: WEB_STOPPED_SPECIFIERS,
    named: without(WEB_STOPPED_NAMES, BROWSER_MOUNT_NAMES),
  },
  {
    name: "web の旧い形の dialog の部品 (web/src/shared/foldkit/ui/dialog-view.ts。@foldkit/ui の Dialog を import できる)",
    paths: ["web/src/shared/foldkit/ui/dialog-view.ts"],
    everyForm: without(WEB_STOPPED_SPECIFIERS, ["@foldkit/ui/dialog"]),
    named: without(WEB_STOPPED_NAMES, FOLDKIT_DIALOG_NAMES),
  },
  {
    name: "e2e/fixtures.ts (effect は使えるが、zod は使えない)",
    paths: ["e2e/fixtures.ts"],
    everyForm: withSubpaths(["zod"]),
    named: [],
  },
  {
    name: "禁止の範囲の外 (packages・infra・scripts)",
    paths: ["packages/auth-client/src/probe.ts", "infra/probe.ts", "scripts/probe.ts"],
    everyForm: [],
    named: [],
  },
];

type ImportCell = {
  readonly statement: string;
  readonly specifier: string;
  readonly name: string | undefined;
  readonly isNamespaceForm: boolean;
  readonly line: number;
};

const PROBED_SPECIFIERS = [
  ...new Set([
    ...IMPORT_BAN_ZONES.flatMap((zone) => [
      ...zone.everyForm,
      ...zone.named.map(([specifier]) => specifier),
    ]),
    "effect/http-api",
    "@foldkit/ui/dialog",
    "foldkit/html",
    "effect",
    "better-auth",
    "@core/x",
    "zod",
    "foldkit-extra",
    "lucide-react",
    "react-dom-extra",
    "sonner-extra",
    "zod-extra",
  ]),
];

const CONTROL_NAMES: readonly NamedImport[] = [
  ["better-auth/cookies", "parseCookies"],
  ["effect/http-api", "HttpApiEndpoint"],
  ["foldkit", "Command"],
  ["@foldkit/ui", "Button"],
  ["@foldkit/ui/dialog", "Dialog"],
  ["effect/ui", "Router"],
  ["effect/ui", "Command"],
  ["effect/ui/html", "Html"],
  ["effect/ui/kit", "Field"],
];

const PROBED_NAMES: readonly NamedImport[] = [
  ...new Map(
    [...IMPORT_BAN_ZONES.flatMap((zone) => zone.named), ...CONTROL_NAMES].map(
      (name): [string, NamedImport] => [keyOf(name), name],
    ),
  ).values(),
];

const IMPORT_CELLS: readonly ImportCell[] = (() => {
  const cells: ImportCell[] = [];
  let locals = 0;
  const nextLocal = (): string => `p${locals++}`;
  for (const specifier of PROBED_SPECIFIERS) {
    const forms: readonly (readonly [string, boolean])[] = [
      [`import ${nextLocal()} from "${specifier}";`, false],
      [`import * as ${nextLocal()} from "${specifier}";`, true],
      [`import type ${nextLocal()} from "${specifier}";`, false],
      [`import "${specifier}";`, false],
      [`export * from "${specifier}";`, true],
      [`export * as ${nextLocal()} from "${specifier}";`, true],
      [`export const ${nextLocal()} = () => import("${specifier}");`, false],
    ];
    for (const [statement, isNamespaceForm] of forms) {
      cells.push({
        statement,
        specifier,
        name: undefined,
        isNamespaceForm,
        line: cells.length + 1,
      });
    }
  }
  for (const [specifier, name] of PROBED_NAMES) {
    const statements = [
      `import { ${name} as ${nextLocal()} } from "${specifier}";`,
      `import type { ${name} as ${nextLocal()} } from "${specifier}";`,
      `import { type ${name} as ${nextLocal()} } from "${specifier}";`,
      `export { ${name} as ${nextLocal()} } from "${specifier}";`,
      `export type { ${name} as ${nextLocal()} } from "${specifier}";`,
      `import { "${name}" as ${nextLocal()} } from "${specifier}";`,
      `export { "${name}" as ${nextLocal()} } from "${specifier}";`,
    ];
    for (const statement of statements) {
      cells.push({ statement, specifier, name, isNamespaceForm: false, line: cells.length + 1 });
    }
  }
  return cells;
})();

const isStoppedIn = (zone: ImportBanZone, cell: ImportCell): boolean =>
  zone.everyForm.includes(cell.specifier) ||
  zone.named.some(
    ([specifier, name]) =>
      specifier === cell.specifier &&
      (cell.name === undefined ? cell.isNamespaceForm : name === cell.name),
  );

const RULES_STOPPING_IMPORTS_FOR_OTHER_REASONS = new Set([
  "taimei(db-import-in-e2e-only-db-testing)",
  "taimei(db-import-in-src-tests-only-in-test-db)",
  "taimei(db-import-only-in-db)",
  "taimei(db-value-import-only-in-db-in-tests)",
  "taimei(listed-import-only-in-management)",
  "taimei(no-effect-http-value-import-in-web)",
  "taimei(no-effect-in-db)",
  "taimei(no-react-outside-web)",
  "taimei(notice-only-in-app)",
  "taimei(screen-framework-static-import-only)",
  "taimei(scripts-import-only-node-builtins)",
  "taimei(sdk-effect-only-in-consumer-api)",
  "taimei(sdk-import-only-peer-dependencies)",
]);

const stoppedLines = new Map<string, Set<number>>();

const lintImportBanZones = (): void => {
  const source = IMPORT_CELLS.map(({ statement }) => statement).join("\n");
  const diagnostics = lintFixtureFiles(
    IMPORT_BAN_ZONES.flatMap((zone) => zone.paths.map((path) => ({ path, source }))),
  );
  for (const { code, filename, labels } of diagnostics) {
    const line = labels[0]?.span.line;
    if (
      line !== undefined &&
      code.startsWith("taimei(") &&
      !RULES_STOPPING_IMPORTS_FOR_OTHER_REASONS.has(code)
    ) {
      stoppedLines.set(filename, (stoppedLines.get(filename) ?? new Set()).add(line));
    }
  }
};

describe("共有の import の禁止は、範囲ごとに、止める import と通す import が決まっている", () => {
  const stopped = (path: string, cell: ImportCell): boolean =>
    stoppedLines.get(path)?.has(cell.line) === true;

  test.each(
    IMPORT_BAN_ZONES,
  )("$name: 止める import は、default・namespace・型だけ・副作用だけ・export *・動的 import のどの書き方でも止まる", (zone: ImportBanZone) => {
    expect(
      zone.paths.flatMap((path) =>
        IMPORT_CELLS.filter((cell) => isStoppedIn(zone, cell) && !stopped(path, cell)).map(
          ({ statement }) => `${path} :: ${statement}`,
        ),
      ),
    ).toEqual([]);
  });

  test.each(
    IMPORT_BAN_ZONES,
  )("$name: 止める import と subpath・名前・書き方が少し違うだけの import は、止まらない", (zone: ImportBanZone) => {
    expect(
      zone.paths.flatMap((path) =>
        IMPORT_CELLS.filter((cell) => !isStoppedIn(zone, cell) && stopped(path, cell)).map(
          ({ statement }) => `${path} :: ${statement}`,
        ),
      ),
    ).toEqual([]);
  });
});

describe("依存の package は、root の import を止める範囲で、subpath の import も止まる", () => {
  const { dependencies = {}, devDependencies = {} } = readPackageJson();
  const names = Object.keys({ ...dependencies, ...devDependencies }).toSorted();
  const probedPaths = [
    ...new Set([...IMPORT_BAN_ZONES.flatMap((zone) => zone.paths), "src/runtime.ts"]),
  ];
  const source = names
    .flatMap((name) => [`import "${name}";`, `import "${name}/${SUBPATH_PROBE}";`])
    .join("\n");
  const stoppedLinesByPath = new Map<string, Set<number>>();

  beforeAll(() => {
    for (const { code, filename, labels } of lintFixtureFiles(
      probedPaths.map((path) => ({ path, source })),
    )) {
      const line = labels[0]?.span.line;
      if (
        line !== undefined &&
        code.startsWith("taimei(") &&
        !RULES_STOPPING_IMPORTS_FOR_OTHER_REASONS.has(code)
      ) {
        stoppedLinesByPath.set(filename, (stoppedLinesByPath.get(filename) ?? new Set()).add(line));
      }
    }
  }, OXLINT_RUNS_FOR_ALL_FIXTURE_GROUPS_TIMEOUT_MS);

  test("root を止める範囲では、同じ package の subpath も止まる", () => {
    expect(
      probedPaths.flatMap((path) =>
        names.flatMap((name, index) => {
          const stoppedLines = stoppedLinesByPath.get(path) ?? new Set<number>();
          const rootLine = index * 2 + 1;
          return stoppedLines.has(rootLine) && !stoppedLines.has(rootLine + 1)
            ? [`${path} :: ${name}`]
            : [];
        }),
      ),
    ).toEqual([]);
  });
});
