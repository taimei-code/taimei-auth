import { dirname } from "node:path";
import { importVisitors } from "../engine/imports.mts";
import { sdkPeerDependenciesOf } from "../engine/manifests.mts";
import { configRootOf, packageNameOf } from "../engine/paths.mts";
import type { Rules } from "../engine/rule.mts";

export const sdkRules = {
  "sdk-import-only-peer-dependencies": {
    in: ["packages/auth-client/src/**"],
    check: (report, context) =>
      importVisitors(
        (source) =>
          source.startsWith(".") ||
          sdkPeerDependenciesOf(configRootOf(dirname(context.filename))).includes(
            packageNameOf(source),
          )
            ? undefined
            : source,
        true,
        report,
      ),
    message:
      "SDK が import できる外部 package は packages/auth-client/package.json の peerDependencies だけ (型の import も .d.ts に出る)。consumer の framework (Next.js・React・Node) と transport に依存させない (ADR-0028)",
    bad: ['import "next/headers";', 'import type { Context } from "hono";'],
    ok: 'import { HttpApi } from "effect/http-api";',
  },
  "consumer-api-imports-only-effect": {
    in: ["packages/auth-client/src/consumer-api.ts"],
    anyImport: /^(?!effect(\/|$))/,
    message:
      "consumer の API 契約 (consumer-api.ts) が import できるのは effect だけ (型の import も .d.ts に出る)。consumer app が ./consumer-api を読む時に、SDK のほかの file を引き込ませない (ADR-0035)",
    bad: 'import type { O } from "./url-builder";',
  },
  "sdk-effect-only-in-consumer-api": {
    in: ["packages/auth-client/src/**"],
    by: ["packages/auth-client/src/consumer-api.ts", "packages/auth-client/src/__tests__/**"],
    anyImport: /^effect(\/|$)/,
    anyModule: ["packages/auth-client/src/consumer-api"],
    message:
      "SDK で effect に依存するのは consumer の API 契約 (./consumer-api) だけ。ほかの file が effect か ./consumer-api を import すると、effect を入れていない consumer の . などの subpath が読めなくなる (README の「consumer の API 契約だけが effect に依存する」)",
    bad: ['import { Option } from "effect";', 'import "./consumer-api";'],
    ok: 'import "x/effect";',
  },
  "consumer-api-openapi-only-in-checks": {
    in: ["packages/auth-client/src/**"],
    by: ["packages/auth-client/src/__tests__/**"],
    names: ["fromApi"],
    message:
      "consumer の API 契約から OpenAPI を出す code は packages/auth-client/checks/ に置く。SDK の src に置くと build と publish に入る。OpenAPI は api/ の写しで契約の差分を読むためだけに使う (ADR-0028 Decision 3)",
    bad: "export const spec = OpenApi.fromApi(api);",
  },
  "non-production-package-imports-sdk-only-as-types": {
    in: ["packages/auth-client-non-production/src/**"],
    valueImport: /^(?!\.)/,
    message:
      "本番以外の package は外部 package を値で import しない。peerDependencies の SDK のほかに依存を持たず、consumer の e2e が Node でそのまま読める。要る型は import type で取る (ADR-0028)",
    bad: 'import { buildMembersUrl } from "@taimei-code/auth-client";',
    ok: ['import type { Role } from "@taimei-code/auth-client";', 'export { X } from "./x.js";'],
  },
} satisfies Rules;
