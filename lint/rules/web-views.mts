import { memberNameOf, nodeOrUndefined } from "../engine/ast.mts";
import { attributeWritten, onCall } from "../engine/checks.mts";
import { type EffectUiMember, namedImport } from "../engine/imports.mts";
import { hasPathEndingWith, pathsOf, referentOf } from "../engine/referent.mts";
import type { Rules } from "../engine/rule.mts";
import { APPLICATION_ENTRY_PATHS, SCREENS, WEB, WEB_SRC } from "./scopes.mts";
import {
  CHILDREN_WITHOUT_EVENTS,
  isArrowIgnoringArgument,
  isRouteHrefCall,
  isTagRead,
  KEYED_BY_PROPS_MODULE,
  PAGE_MODULE,
  pageChildNotKeyedByProps,
  RAW_HTML_PROPERTY,
  ROUTER_KEEPING_TYPED_URL,
  routeHrefMintedOutsideRouteHref,
  writesOnEmit,
} from "./web-view-checks.mts";

const SHARED_BUTTON_VIEW_MODULE = "web/src/shared/ui/button-view";

const DIALOG_VIEW_MODULE = "web/src/shared/ui/dialog-view";

const namedImportOnly = (module: string, names: readonly string[]) =>
  `${module} を namespace (import * as) や export * で読むと ${names.join("・")} も入るので、ほかの file は named import で書く`;

const ROUTE_NAMES = ["Route"] as const;

const BROWSER_MOUNT_NAMES = ["BrowserHost", "BrowserRouter", "HtmlHydrate"] as const;

const QUERY_OR_ATOM_NAMES = ["Query", "QueryPersistence", "UiAtom", "UiHttpApi", "UiRpc"] as const;

const KIT_DIALOG_NAMES = ["Dialog", "AlertDialog"] as const;

const KIT_FORM_PART_NAMES = ["Button", "Input", "Select", "Checkbox", "Switch"] as const;

const brand = (code: string) => `import { RouteHref } from "../shared/route-href";\n${code}`;

const PAGE_IMPORT =
  'import { AcceptInvitationPage } from "../../invitation/pages/AcceptInvitation";';

const pageChild = (options: string) =>
  `${PAGE_IMPORT}\nimport { keyedByProps } from "../keyed-by-props";\nexport const view = (h: unknown) => AcceptInvitationPage(h, ${options});`;

export const webViewRules = {
  "leave-spa-only-in-leave-spa": {
    in: WEB_SRC,
    by: ["web/src/app/leave-spa.ts"],
    reads: [
      "location.replace",
      "location.assign",
      "Router.Load" satisfies EffectUiMember<"effect/ui", "Router">,
    ],
    check: (report, context) => ({
      AssignmentExpression: (node) => {
        if (node.operator === "=" && hasPathEndingWith(context, node.left, "location.href")) {
          report(node);
        }
      },
    }),
    message:
      "SPA を離れる遷移 (window.location・effect/ui の Router.Load) は app/leave-spa.ts だけが書く。page は結果を event で知らせ、application が document を読み直す (docs/adr/0036-web-effect-ui.md の Decision 2)",
    bad: [
      'import { Router } from "effect/ui";\nexport const leave = Router.Load;',
      "export const go = (url: string) => window.location.replace(url);",
      "export const go = (url: string) => { window.location.href = url; };",
    ],
  },
  "component-internals-not-exported": {
    in: WEB_SRC,
    by: ["web/src/app/**"],
    select:
      "ExportNamedDeclaration :matches(VariableDeclarator[id.name=/^[A-Z]\\w*(NoDeps|Message)$/], ExportSpecifier[local.name=/^[A-Z]\\w*(NoDeps|Message)$/])",
    message:
      "依存を渡す前の component (XNoDeps) と component の Message は export しない。試験は、偽の HTTP の上で動かした page の画面・送った要求・知らせた event だけを見る (docs/adr/0036-web-effect-ui.md の Decision 3)",
    at: ["web/src/account/pages/Probe.ts", "web/src/mfa/probe.ts"],
    bad: [
      "export const ProfileNoDeps = Html.component({});",
      "const ProfileMessage = UiSchema.TaggedEnum({});\nexport { ProfileMessage };",
    ],
    ok: "export type ProfileMessage = string;",
  },
  "no-ignored-cause-in-web": {
    in: WEB_SRC,
    check: (report, context) => ({
      Property: (node) => {
        if (
          node.key?.name === "onFailure" &&
          isArrowIgnoringArgument(nodeOrUndefined(node.value))
        ) {
          report(node);
        }
      },
      CallExpression: (node) => {
        if (
          pathsOf(context, node.callee).includes("Effect.catch") &&
          isArrowIgnoringArgument(node.arguments?.[0])
        ) {
          report(node);
        }
      },
    }),
    message: "失敗の cause を捨てない。失敗は Message の失敗に写し、画面が文言を選ぶ",
    bad: "export const handlers = { onSuccess: () => 1, onFailure: () => 0 };",
    ok: "export const handlers = { onFailure: (cause: unknown) => String(cause) };",
  },
  "no-tag-comparison-in-web": {
    in: SCREENS,
    check: (report, context) => ({
      BinaryExpression: (node) => {
        if (
          /^[!=]==?$/.test(node.operator ?? "") &&
          (isTagRead(context, node.left) || isTagRead(context, node.right))
        ) {
          report(node);
        }
      },
      MemberExpression: (node) => {
        if (pathsOf(context, node).includes("Predicate.isTagged")) {
          report(node);
        }
      },
    }),
    message:
      "web は _tag を直接比べない。union の guards・match、Schema.is で分ける。Command の失敗は、SPA の API の呼び出しなら shared/spa-contract-failure.ts の messageOnFailure、ほかは Effect.catchTag で分ける",
    bad: 'export const signedIn = (viewer: { _tag: string }) => viewer._tag === "SignedIn";',
  },
  "no-tag-switch-in-web": {
    in: SCREENS,
    tests: true,
    check: (report, context) => ({
      SwitchStatement: (node) => {
        if (isTagRead(context, node.discriminant)) {
          report(node);
        }
      },
    }),
    message:
      "web の画面と試験は _tag で switch しない。union の match か Match で分ける。case を書き忘れた variant が、型エラーにならずに通り抜けるのを防ぐ",
    at: ["web/src/probe.ts", "web/src/__tests__/probe.ts"],
    bad: "export const probe = (message: { _tag: string }) => {\n  switch (message._tag) {\n    default:\n      return 1;\n  }\n};",
  },
  "no-effect-die-in-web": {
    in: SCREENS,
    reads: ["Effect.die", "Effect.orDie"],
    message:
      "期待される失敗は型付きの失敗として返し、Effect.die・Effect.orDie で欠陥にしない。画面は失敗を Message に直して表示する (ADR-0036)",
    bad: [
      'export const fail = () => Effect.die("x");',
      "export const fail = () => Effect.orDie(program);",
    ],
  },
  "no-inner-html-in-web": {
    in: SCREENS,
    tests: true,
    text: RAW_HTML_PROPERTY,
    reads: [
      ".innerHTML",
      ".outerHTML",
      ".srcdoc",
      ".insertAdjacentHTML",
      ".setHTMLUnsafe",
      ".createContextualFragment",
      "document.write",
    ],
    check: (report) => ({
      Property: (node) => {
        if (RAW_HTML_PROPERTY.test(node.key?.name ?? "")) {
          report(node);
        }
      },
    }),
    message:
      "web の画面は生の HTML を挿入しない (innerHTML・outerHTML・srcdoc を prop・attr・代入のどれでも書かず、insertAdjacentHTML・setHTMLUnsafe・createContextualFragment・document.write を呼ばない)。文字列は text の子として描く",
    bad: [
      'export const raw = (h: any) => h.div.prop("innerHTML", "<b>x</b>");',
      'export const raw = (h: any) => h.iframe.attrs({ srcDoc: "<b>x</b>" });',
      'export const raw = (element: any) => (element.innerHTML = "x");',
      'export const raw = (element: any) => element.insertAdjacentHTML("beforeend", "x");',
      'export const raw = (element: any) => element.setHTMLUnsafe("x");',
    ],
  },
  "confirmation-transition-result-model-not-read": {
    in: WEB_SRC,
    by: ["web/src/**/__tests__/**"],
    check: (report, context) => ({
      MemberExpression: (node) => {
        const called = node.object?.type === "CallExpression" ? node.object.callee : undefined;
        if (
          memberNameOf(node) === "model" &&
          pathsOf(context, called).some((path) => /(?:^|\.)ConfirmationDialog\.\w+$/.test(path))
        ) {
          report(node);
        }
      },
    }),
    message:
      "shared/ui/confirmation-dialog.ts の ConfirmationDialog の遷移が返す step は、そのまま update の結果にするか、.evolve・.run・.emit を続ける。step の .model から confirmation だけを読むと、閉じ始めに親へ出す知らせと、閉じ終わりの focus の Command が落ちる (#853)",
    bad: 'import { ConfirmationDialog } from "../shared/ui/confirmation-dialog";\nexport const next = ($: never) => ConfirmationDialog.closeThen($).model.confirmation;',
    ok: 'import { ConfirmationDialog } from "../shared/ui/confirmation-dialog";\nexport const next = ($: never) => ConfirmationDialog.closeQuietly($).evolve({});',
  },
  "low-level-dialog-view-only-in-enrollment": {
    in: WEB_SRC,
    by: ["web/src/shared/ui/confirmation-dialog.ts", "web/src/mfa/mfa-enrollment.ts"],
    anyModule: [{ from: DIALOG_VIEW_MODULE, names: ["dialogView"] }],
    message:
      "確認の dialog は shared/ui/confirmation-dialog.ts の ConfirmationDialog で書く。開閉を自分で持つ shared/ui/dialog-view.ts の dialogView は、段階を持つ MFA の有効化 (mfa/mfa-enrollment.ts) だけが使う",
    at: "web/src/passkey/passkey-settings.ts",
    bad: 'import { dialogView } from "../shared/ui/dialog-view";',
  },
  "form-only-in-form-view": {
    in: WEB_SRC,
    by: ["web/src/shared/ui/form-view.ts"],
    reads: ["h.form"],
    message:
      "form は shared/ui/form-view.ts の formView で書く。novalidate で browser の検証を止め、送信の処理が誤りを示して最初の誤りの欄へ focus を移し、必須の印の説明を form の先頭に出す。effect/ui の h.form.on(...) も呼び出しと同じく止める",
    bad: 'export const view = (h: any) => h.form.on("submit", message);',
  },
  "no-hand-written-current-marker": {
    in: WEB_SRC,
    text: /data-status|status=active/,
    check: attributeWritten(({ name }) => name === "aria-current" || name === "data-active"),
    message:
      "表示中の link の印 (aria-current・data-active・data-status) を手で付けない。effect/ui の kit の NavigationLinks の link が付ける",
    bad: [
      'export const link = (h: any) => h.a.attr("aria-current", "page");',
      'export const link = (h: any) => h.a.attrs({ "data-active": "" });',
      'export const mark = { "data-status": "x" };',
    ],
  },
  "rel-and-target-only-in-external-link-view": {
    in: SCREENS,
    by: ["web/src/shared/ui/external-link-view.ts"],
    check: attributeWritten(({ name }) => name === "rel" || name === "target"),
    message:
      'もう一方の application への anchor (rel="external") を作るのは shared/ui/external-link-view.ts の externalLinkView だけ。page は rel を書かず、externalLinkView を呼ぶ (BrowserRouter は rel に external を含まない同じ origin の anchor の click を横取りして、document を読み直さずに NotFound を描くため)。target も同じ view に足し、rel の noreferrer と一緒に書く (無いと、開いた先が window.opener で元の window に届く)',
    bad: [
      'export const link = (h: any) => h.a.attr("Rel", "external");',
      'export const link = (h: any) => h.a.attr("target", "_blank");',
    ],
  },
  "href-only-from-route": {
    in: WEB_SRC,
    by: ["web/src/shared/ui/**", "web/src/auth/canary-tokens.ts"],
    check: attributeWritten(({ name, value }) => name === "href" && !isRouteHrefCall(value)),
    anyModule: [{ from: SHARED_BUTTON_VIEW_MODULE, names: ["buttonLinkView"] }],
    message:
      "page が要素の href に渡せるのは route の href(...) の呼び出し (AuthRoute.SignIn.href(...) など) だけ。root が作って props で渡す自分の application の link は shared/ui/route-link-view.ts の routeLinkView に RouteHref で渡す。route で作れない href (もう一方の application・redirect_url・外の site) は shared/ui/external-link-view.ts の externalLinkView で書く。任意の href を受ける buttonLinkView も shared/ui/ の外から import しない",
    at: "web/src/auth/pages/href-probe.ts",
    bad: [
      'export const link = (h: any) => h.a.attr("HREF", "/account");',
      'import { buttonLinkView } from "../../shared/ui/button-view";\nexport const link = buttonLinkView;',
    ],
    ok: 'export const link = (h: any) => h.a.attr("href", AuthRoute.SignIn.href({}));',
  },
  "route-href-brand-only-in-route-href": {
    in: WEB,
    by: ["web/src/app/route-href.ts"],
    check: routeHrefMintedOutsideRouteHref,
    message:
      "RouteHref の値を作るのは app/route-href.ts の routeHref だけ。RouteHref は props の Schema の field に書くだけにし、RouteHref.make・Schema.decodeUnknownSync(RouteHref) などの呼び出しの引数・別名の変数で任意の文字列に印を付けない (印は route の href(...) で作った同じ application の path にだけ付く)",
    bad: [
      brand('export const href = RouteHref.makeUnsafe("/auth");'),
      brand('export const href = Schema.decodeUnknownSync(RouteHref)("/auth");'),
    ],
  },
  "notice-only-in-app": {
    in: WEB_SRC,
    by: ["web/src/app/**"],
    check: namedImport("effect/ui/kit", ["Toaster", "ToasterRelay", "ToastProvider"]),
    message:
      "通知を出すのは application (web/src/app/**) だけ。page は契約の events の Notified を $.emit(...) で出し、application の update が ShowNotice を返す (docs/adr/0036-web-effect-ui.md の Decision 6)",
    at: "web/src/account/pages/NoticeProbe.ts",
    bad: 'import { Toaster } from "effect/ui/kit";',
  },
  "focus-only-through-focus-field": {
    in: SCREENS,
    by: ["web/src/shared/focus-field.ts", "web/src/shared/ui/focus-target.ts"],
    reads: ["HtmlCommand.Focus", "HtmlCommand.focus"],
    message:
      "入力欄へ focus を移すのは shared/focus-field.ts の focusField(id) だけ、dialog が閉じた後に見出しへ focus を移すのは shared/ui/focus-target.ts の focusTarget(id) だけ。update が $.run(...) で走らせる。HtmlCommand.Focus を Command.Service の body で走らせると、描画が終わる前に focus するので、送信中に disabled だった欄に focus が入らない",
    bad: [
      "export const focus = HtmlCommand.Focus.make({ ref }).effect;",
      "export const focus = HtmlCommand.focus(ref, done);",
    ],
  },
  "router-routes-only-keeping-typed-url": {
    in: ["web/src/app/**"],
    by: [ROUTER_KEEPING_TYPED_URL],
    tests: true,
    select: "ObjectExpression > Property[computed=false][key.name='routes']",
    message:
      "Router の option の routes を直に書かない。app/*/route.ts が routerKeepingTypedUrl(XRoute) で AUTH_ROUTER・ACCOUNT_ROUTER を作り、Router へは ...AUTH_ROUTER か ...ACCOUNT_ROUTER を spread する。XRoute を直に渡すと、末尾の / を持つ URL を開いた時に、/ と未知の search の key が URL から消える。/auth/ では server の authEntryRedirect も効かなくなる (#781)",
    at: ["web/src/app/probe.ts", "web/src/app/__tests__/probe.ts"],
    bad: "export const router = Router.make({ routes: AuthRoute, history });",
  },
  "route-only-in-route-files": {
    in: WEB,
    tests: true,
    by: ["web/src/app/*/route.ts", ROUTER_KEEPING_TYPED_URL],
    check: namedImport("effect/ui", ROUTE_NAMES),
    message: `route は app/*/route.ts だけが定義する。effect/ui の Route を import するのも、ここと、Router の option を作る ${ROUTER_KEEPING_TYPED_URL} だけ。${namedImportOnly("effect/ui", ROUTE_NAMES)} (docs/adr/0036-web-effect-ui.md)`,
    at: ["web/probe.ts", "web/__tests__/probe.ts"],
    bad: 'import { Route } from "effect/ui";',
    ok: { at: "web/src/app/probe/route.ts", code: 'import { Route } from "effect/ui";' },
  },
  "browser-mount-only-in-entries": {
    in: WEB,
    tests: true,
    by: APPLICATION_ENTRY_PATHS,
    check: namedImport("effect/ui/html", BROWSER_MOUNT_NAMES),
    message: `${BROWSER_MOUNT_NAMES.join("・")} は application の起動 (${APPLICATION_ENTRY_PATHS.join("・")}) だけが import する。${namedImportOnly("effect/ui/html", BROWSER_MOUNT_NAMES)}。試験は TestHost を使う`,
    at: ["web/probe.ts", "web/__tests__/probe.ts"],
    bad: [
      'export * from "effect/ui/html";',
      'import { BrowserHost } from "effect/ui/html";',
      'import { BrowserRouter } from "effect/ui/html";',
      'import { HtmlHydrate } from "effect/ui/html";',
    ],
    ok: { at: "web/src/app/probe/entry.ts", code: 'import { BrowserHost } from "effect/ui/html";' },
  },
  "page-child-keyed-by-props": {
    in: ["web/src/app/auth/*.ts"],
    check: pageChildNotKeyedByProps,
    checkedModules: [PAGE_MODULE, KEYED_BY_PROPS_MODULE],
    message:
      "application が page の component (<名前>Page) を子に置く時は、app/keyed-by-props の keyedByProps(props) の spread 1 つと onEmit だけを渡し、onEmit に event の tag ごとの handler の object を書く。page の module を namespace で import しない。key を props の全体から作るので、URL の値が変わると page は init から作り直され、前の URL の遅い応答が届かない。onEmit を object で書くと、handler を 1 つ欠いた時に型エラーになる",
    bad: [
      pageChild('{ key: "k", props, onEmit: {} }'),
      `${PAGE_IMPORT}\nimport { keyedByProps } from "./keyed-by-props";\nexport const view = (h: unknown) => AcceptInvitationPage(h, { ...keyedByProps(props), onEmit: {} });`,
      'import * as Accept from "../../invitation/pages/AcceptInvitation";\nexport const page = Accept;',
    ],
    ok: pageChild("{ ...keyedByProps(props), onEmit: { Accepted: () => undefined } }"),
  },
  "page-contract-filled-by-same-named-page": {
    in: ["web/src/app/**"],
    check: onCall((call, context) => {
      const [page] = call.arguments ?? [];
      const isFilledByOtherName = pathsOf(context, call.callee).some((path) => {
        const contract = path.match(/(?:^|\.)(\w+)Page\.toLayer$/)?.[1];
        return contract !== undefined && page?.name !== contract;
      });
      return isFilledByOtherName ? [call] : [];
    }),
    message:
      "page の契約は同じ名前の page で埋める (SessionsPage.toLayer(Sessions))。契約の props と events が同じ形だと、別の page を渡しても型が通り、違う画面が出る",
    bad: "export const layer = SessionsPage.toLayer(Connections);",
    ok: "export const layer = SessionsPage.toLayer(Sessions);",
  },
  "page-render-handles-events": {
    in: ["web/src/app/**"],
    check: onCall((call, context) =>
      pathsOf(context, call.callee).some((path) => /(?:^|\.)\w+Page\.render$/.test(path)) &&
      !writesOnEmit(call)
        ? [call]
        : [],
    ),
    message:
      "application が page の契約を描く時は、render の options に onEmit を直に書く (SessionsPage.render(h, { ..., onEmit: ... }))。effect/ui は onEmit の書き忘れを型で止めず、page が出した知らせが黙って捨てられる",
    bad: 'export const view = SessionsPage.render({}, { key: "a" });',
  },
  "child-component-handles-events": {
    in: WEB_SRC,
    check: onCall((call, context) => {
      const imported = referentOf(context, call.callee)?.importedFrom;
      return imported?.source.startsWith(".") === true &&
        /^[A-Z]/.test(imported.name) &&
        !CHILDREN_WITHOUT_EVENTS.includes(imported.name) &&
        !writesOnEmit(call)
        ? [call]
        : [];
    }),
    message: `effect/ui の子の component を置く時は、options に onEmit を直に書く (MfaDisabling(h, { props, onEmit: { ... } }))。effect/ui は onEmit の書き忘れを型で止めず、子が出した結果が黙って捨てられる。event を出さない子は lint/rules/web-view-checks.mts の CHILDREN_WITHOUT_EVENTS (${CHILDREN_WITHOUT_EVENTS.join("・")}) に足す`,
    bad: 'import { MfaDisabling as Child } from "../../mfa/mfa-disabling";\nexport const view = Child({}, { props: {} });',
    ok: 'import { Toaster } from "effect/ui";\nimport { CopyResult } from "../../mfa/copy-result";\nimport { MfaDisabling } from "../../mfa/mfa-disabling";\nimport { focusField } from "../../shared/focus-field";\nexport const view = [Toaster({}), CopyResult({}), MfaDisabling({}, { onEmit: {} }), focusField("code")];',
  },
  "kit-form-parts-only-in-shared-ui": {
    in: WEB,
    tests: true,
    by: ["web/src/shared/ui/**"],
    check: namedImport("effect/ui/kit", KIT_FORM_PART_NAMES),
    message: `effect/ui/kit の ${KIT_FORM_PART_NAMES.join("・")} は button・input・select・checkbox・switch の操作部品を描くので、h.button・h.input・h.select と同じく shared/ui/ の部品だけが import する。画面はその部品を使う。${namedImportOnly("effect/ui/kit", KIT_FORM_PART_NAMES)}`,
    at: ["web/probe.ts", "web/__tests__/probe.ts"],
    bad: [
      'import { Button } from "effect/ui/kit";',
      'import { Input } from "effect/ui/kit";',
      'import { Select } from "effect/ui/kit";',
      'import { Checkbox } from "effect/ui/kit";',
      'import { Switch } from "effect/ui/kit";',
    ],
    ok: { at: "web/src/shared/ui/probe.ts", code: 'import { Button } from "effect/ui/kit";' },
  },
  "kit-dialog-only-in-dialog-view": {
    in: WEB,
    tests: true,
    by: ["web/src/shared/ui/dialog-view.ts"],
    check: namedImport("effect/ui/kit", KIT_DIALOG_NAMES),
    message: `dialog は web/src/shared/ui/dialog-view.ts の dialogView で書く (閉じる途中の表示と送信中の扱いを 1 か所に置く house の dialog)。effect/ui/kit の ${KIT_DIALOG_NAMES.join("・")} を import するのもここだけ。${namedImportOnly("effect/ui/kit", KIT_DIALOG_NAMES)}`,
    at: ["web/probe.ts", "web/__tests__/probe.ts"],
    bad: [
      'import { Dialog } from "effect/ui/kit";',
      'import { AlertDialog } from "effect/ui/kit";',
    ],
    ok: { at: "web/src/shared/ui/dialog-view.ts", code: 'import { Dialog } from "effect/ui/kit";' },
  },
  "no-query-or-atom-in-web": {
    in: WEB,
    tests: true,
    check: namedImport("effect/ui", QUERY_OR_ATOM_NAMES),
    message: `web の状態は Model に置き、取得は init か update で Command を run して、結果の message で Model に持つ。effect/ui の ${QUERY_OR_ATOM_NAMES.join("・")} は import しない。UiAtom は effect/reactivity と同じ Atom の仕組みなので、UiHttpApi・UiRpc は Query と Command 以外の通信を作るので止める。${namedImportOnly("effect/ui", QUERY_OR_ATOM_NAMES)} (docs/adr/0036-web-effect-ui.md)`,
    at: ["web/probe.ts", "web/__tests__/probe.ts"],
    bad: [
      'import { Query } from "effect/ui";',
      'import { QueryPersistence } from "effect/ui";',
      'import { UiAtom } from "effect/ui";',
      'import { UiHttpApi } from "effect/ui";',
      'import { UiRpc } from "effect/ui";',
    ],
  },
} satisfies Rules;
