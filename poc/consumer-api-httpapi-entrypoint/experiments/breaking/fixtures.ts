export type Edit = {
  readonly file: "contract.ts" | "handlers.ts";
  readonly from: string;
  readonly to: string;
};

export type Fixture = { readonly name: string; readonly edits: ReadonlyArray<Edit> };

const contract = (from: string, to: string): Edit => ({ file: "contract.ts", from, to });
const handlers = (from: string, to: string): Edit => ({ file: "handlers.ts", from, to });

export const FIXTURES: ReadonlyArray<Fixture> = [
  { name: "identical", edits: [] },
  {
    name: "response-optional-field-added",
    edits: [
      contract(
        "  justSignedUp: Schema.Boolean,",
        "  justSignedUp: Schema.Boolean,\n  locale: Schema.optional(Schema.String),",
      ),
      handlers("  justSignedUp: false,", '  justSignedUp: false,\n  locale: "ja",'),
    ],
  },
  {
    name: "response-field-removed",
    edits: [
      contract("  justSignedUp: Schema.Boolean,\n", ""),
      handlers("  justSignedUp: false,\n", ""),
    ],
  },
  {
    name: "response-field-type-changed",
    edits: [
      contract("  justSignedUp: Schema.Boolean,", "  justSignedUp: Schema.String,"),
      handlers("  justSignedUp: false,", '  justSignedUp: "no",'),
    ],
  },
  {
    name: "request-required-field-added",
    edits: [
      contract(
        "userIds: Schema.Array(Schema.String) }),",
        "userIds: Schema.Array(Schema.String), requestedBy: Schema.String }),",
      ),
    ],
  },
  {
    name: "request-optional-field-added",
    edits: [
      contract(
        "userIds: Schema.Array(Schema.String) }),",
        "userIds: Schema.Array(Schema.String), note: Schema.optional(Schema.String) }),",
      ),
    ],
  },
  {
    name: "request-header-made-required",
    edits: [contract("cookie: Schema.optional(Schema.String)", "cookie: Schema.String")],
  },
  {
    name: "request-constraint-tightened",
    edits: [
      contract(
        "userIds: Schema.Array(Schema.String) }),",
        "userIds: Schema.Array(Schema.String).check(Schema.isMaxLength(1)) }),",
      ),
    ],
  },
  {
    name: "declared-failure-status-changed",
    edits: [contract("{ httpApiStatus: 401 }", "{ httpApiStatus: 403 }")],
  },
  {
    name: "role-literal-added",
    edits: [
      contract('["OWNER", "ADMIN", "MEMBER"]', '["OWNER", "ADMIN", "MEMBER", "VIEWER"]'),
      handlers('role: "MEMBER" as const', 'role: "VIEWER" as const'),
    ],
  },
  {
    name: "union-variant-added",
    edits: [
      contract(
        '  Schema.TaggedStruct("NotFound", {}),',
        '  Schema.TaggedStruct("NotFound", {}),\n  Schema.TaggedStruct("Suspended", {}),',
      ),
      handlers('{ _tag: "Deleted" as const }', '{ _tag: "Suspended" as const }'),
    ],
  },
  {
    name: "union-variant-removed",
    edits: [
      contract('  Schema.TaggedStruct("NotFound", {}),\n', ""),
      handlers('{ _tag: "NotFound" as const }', '{ _tag: "Deleted" as const }'),
    ],
  },
  {
    name: "declared-failure-added",
    edits: [
      contract(
        "const Member = ",
        'export class AccountLocked extends Schema.TaggedError<AccountLocked>()(\n  "AccountLocked",\n  {},\n  { httpApiStatus: 423 },\n) {}\n\nconst Member = ',
      ),
      contract("error: NotSignedIn,", "error: [NotSignedIn, AccountLocked],"),
      handlers(
        "import { CompanyId, ConsumerApi, NotSignedIn }",
        "import { AccountLocked, CompanyId, ConsumerApi, NotSignedIn }",
      ),
      handlers(
        "if (headers.cookie !== SIGNED_IN_COOKIE) return yield* new NotSignedIn();",
        'if (headers.cookie === "other=1") return yield* new AccountLocked();\n        if (headers.cookie !== SIGNED_IN_COOKIE) return yield* new NotSignedIn();',
      ),
    ],
  },
  {
    name: "declared-failure-field-added",
    edits: [
      contract('"NotSignedIn",\n  {},', '"NotSignedIn",\n  { hint: Schema.String },'),
      handlers("new NotSignedIn()", 'new NotSignedIn({ hint: "sign in" })'),
    ],
  },
  {
    name: "declared-failure-tag-renamed",
    edits: [contract('"NotSignedIn",\n  {},', '"SignedOut",\n  {},')],
  },
  {
    name: "company-id-pattern-loosened",
    edits: [
      contract("{24}$/", "{24,32}$/"),
      handlers("CompanyId.make(ACTIVE_COMPANY)", 'CompanyId.make(ACTIVE_COMPANY + "extra")'),
    ],
  },
  {
    name: "company-id-pattern-tightened",
    edits: [contract("/^cmp_[A-Za-z0-9_-]{24}$/", "/^cmp_[a-z0-9]{24}$/")],
  },
  {
    name: "endpoint-path-renamed",
    edits: [contract('"/consumer-api/session"', '"/consumer-api/sessions"')],
  },
  {
    name: "endpoint-added",
    edits: [
      contract(
        'HttpApiEndpoint.post("checkMemberships"',
        '    HttpApiEndpoint.get("ping", "/consumer-api/ping", { success: Schema.Struct({ ok: Schema.Boolean }) }),\n    HttpApiEndpoint.post("checkMemberships"',
      ),
      handlers(
        '.handle("checkMemberships"',
        '    .handle("ping", () => Effect.succeed({ ok: true }))\n    .handle("checkMemberships"',
      ),
    ],
  },
];
