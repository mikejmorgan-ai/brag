import js from "@eslint/js";
import next from "eslint-config-next/core-web-vitals";
import ts from "typescript-eslint";
export default ts.config(
  { ignores: ["**/.next/**", "**/node_modules/**", "**/next-env.d.ts", "packages/contracts/src/database.types.ts", "**/test-results/**", "**/.tmp/**"] },
  js.configs.recommended, ...ts.configs.recommended,
  ...next.map((c) => ({ ...c, files: ["apps/web/**/*.{ts,tsx}"], settings: { ...c.settings, next: { rootDir: "apps/web" }, react: { version: "19" } } })),
  { rules: { "@typescript-eslint/no-unused-vars": ["error", { argsIgnorePattern: "^_" }], "no-undef": "off", "react/no-unescaped-entities": "off" } },
);
