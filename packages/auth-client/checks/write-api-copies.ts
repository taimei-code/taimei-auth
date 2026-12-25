import { join } from "node:path";
import { Predicate, Schema } from "effect";
import { OpenApi } from "effect/http-api";
import { API, SymbolFlags } from "typescript/unstable/async";
import { ConsumerApi } from "../src/consumer-api";
import { EXPORT_LIST, OPENAPI_COPY, REPO_ROOT } from "./compare-api-copies";

const PackageJson = Schema.fromJsonString(
  Schema.Struct({
    exports: Schema.Record(Schema.String, Schema.Struct({ types: Schema.String })),
  }),
);

export const consumerApiOpenApi = () =>
  `${JSON.stringify(OpenApi.fromApi(ConsumerApi), null, 2)}\n`;

type Project = NonNullable<ReturnType<Awaited<ReturnType<API["updateSnapshot"]>>["getProject"]>>;

const valueNamesOf = async (file: string) => {
  const loaded: unknown = await import(file);
  if (!Predicate.isObject(loaded)) throw new Error(`${file} が module object でない`);
  return Object.keys(loaded);
};

const typeNamesOf = async ({ program, checker }: Project, file: string) => {
  const source = await program.getSourceFile(file);
  const module = source && (await checker.getSymbolAtLocation(source));
  if (module === undefined) throw new Error(`${file} を module として読めない`);
  const names: string[] = [];
  for (const exported of await checker.getExportsOfModule(module)) {
    const isAlias = (exported.flags & SymbolFlags.Alias) !== 0;
    const declared = isAlias ? await checker.getAliasedSymbol(exported) : exported;
    if (await checker.isUnknownSymbol(declared)) {
      throw new Error(`${file} の ${exported.name} の宣言を辿れない`);
    }
    if ((declared.flags & (SymbolFlags.Type | SymbolFlags.Namespace)) !== 0) {
      names.push(exported.name);
    }
  }
  return names;
};

export const exportListOf = async (root: string) => {
  const { exports } = Schema.decodeUnknownSync(PackageJson)(
    await Bun.file(join(root, "package.json")).text(),
  );
  const tsconfig = join(root, "tsconfig.json");
  const api = new API({ cwd: root });
  try {
    const project = (await api.updateSnapshot({ openProjects: [tsconfig] })).getProject(tsconfig);
    if (project === undefined) throw new Error(`${tsconfig} を project として開けない`);
    const lines: string[] = [];
    for (const [subpath, { types }] of Object.entries(exports)) {
      const file = join(root, "src", types.replace(/^\.\/dist\/(.+)\.d\.ts$/, "$1.ts"));
      lines.push(
        ...(await valueNamesOf(file)).map((name) => `${subpath} ${name} value`),
        ...(await typeNamesOf(project, file)).map((name) => `${subpath} ${name} type`),
      );
    }
    return `${lines.toSorted().join("\n")}\n`;
  } finally {
    await api.close();
  }
};

if (import.meta.main) {
  await Bun.write(join(REPO_ROOT, OPENAPI_COPY), consumerApiOpenApi());
  await Bun.write(
    join(REPO_ROOT, EXPORT_LIST),
    await exportListOf(join(REPO_ROOT, "packages/auth-client")),
  );
}
