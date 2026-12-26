import { defineConfig } from "oxlint";
import plugin from "./lint/oxlint-plugin.mts";

export default defineConfig({
  plugins: ["typescript", "unicorn", "oxc", "import"],
  jsPlugins: [{ name: "taimei", specifier: "./lint/oxlint-plugin.mts" }],
  categories: { correctness: "error" },
  ignorePatterns: [
    ".claude/**",
    "packages/auth-client/dist/**",
    "web/dist/**",
    "drizzle/**",
    "worker-configuration.d.ts",
    "packages/*/api/**",
  ],
  rules: {
    "no-unused-vars": [
      "error",
      { argsIgnorePattern: "^_", varsIgnorePattern: "^_", caughtErrorsIgnorePattern: "^_" },
    ],
    "no-template-curly-in-string": "error",
    "unicorn/no-useless-spread": "off",
    eqeqeq: "error",
    "no-fallthrough": "error",
    radix: "error",
    "import/no-commonjs": "error",
    "typescript/no-misused-promises": "error",
    "typescript/return-await": "error",
    "typescript/no-unsafe-enum-comparison": "error",
    "typescript/no-mixed-enums": "error",
    "typescript/restrict-plus-operands": "error",
    "typescript/no-unsafe-type-assertion": "error",
    "typescript/no-unsafe-assignment": "error",
    "typescript/no-unsafe-argument": "error",
    "typescript/no-unsafe-return": "error",
    "typescript/no-unsafe-member-access": "error",
    "typescript/no-unsafe-call": "error",
    "typescript/unbound-method": "off",
    "typescript/no-useless-default-assignment": "off",
    ...Object.fromEntries(
      Object.keys(plugin.rules).map((name) => [`taimei/${name}`, "error" as const]),
    ),
  },
  overrides: [
    {
      files: ["web/src/**"],
      excludeFiles: ["web/src/**/__tests__/**"],
      rules: {
        "no-restricted-globals": [
          "error",
          {
            name: "URLSearchParams",
            message:
              "search は app/*/route.ts の route の parser で読む (docs/adr/0036-web-effect-ui.md)",
          },
        ],
      },
    },
    {
      files: ["web/src/**", "web/non-production/**"],
      excludeFiles: ["web/src/**/__tests__/**", "web/non-production/**/__tests__/**"],
      rules: {
        "typescript/consistent-type-assertions": ["error", { assertionStyle: "never" }],
      },
    },
    {
      files: ["src/**"],
      excludeFiles: ["src/**/__tests__/**"],
      rules: { "typescript/no-floating-promises": ["error", { ignoreVoid: false }] },
    },
    { files: ["web/src/**", "web/non-production/**"], rules: { curly: ["error", "all"] } },
    { files: ["**/__tests__/**"], rules: { "typescript/await-thenable": "off" } },
  ],
});
