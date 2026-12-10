// ESLint for the TypeScript side (apps/web + packages/*). Python is not linted here.
// Only rules that catch bugs or enforce this repo's decisions; formatting is not ESLint's job.
import js from "@eslint/js";
import reactHooks from "eslint-plugin-react-hooks";
import tseslint from "typescript-eslint";

const noMemoHooks = {
  name: "react",
  importNames: ["useMemo", "useCallback"],
  message: "React Compiler is on (next.config.ts): it memoizes. Remove useMemo / useCallback.",
};

export default tseslint.config(
  {
    ignores: [
      "**/node_modules/**",
      "**/.next/**",
      "**/dist/**",
      "apps/web/public/**",
      "apps/web/next-env.d.ts",
      "**/*.generated.*",
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    rules: {
      "@typescript-eslint/no-unused-vars": ["error", { argsIgnorePattern: "^_", varsIgnorePattern: "^_" }],
      // Baseline: existing `any` (mostly external API JSON) warns; new code should use `unknown`
      "@typescript-eslint/no-explicit-any": "warn",
    },
  },
  // These files mirror Python's whitespace / URL rules on purpose (\x1c-\x1f, \x0b, U+FEFF)
  {
    files: ["packages/core/src/job-url.ts", "packages/core/src/pyurl.ts", "packages/matching/src/location.ts", "packages/matching/src/py.ts"],
    rules: { "no-control-regex": "off", "no-irregular-whitespace": "off" },
  },

  // React: hooks rules + React Compiler diagnostics (react-hooks v7 ships both).
  {
    files: ["apps/web/src/**/*.{ts,tsx}"],
    ...reactHooks.configs.flat.recommended,
  },
  {
    files: ["apps/web/src/**/*.{ts,tsx}"],
    rules: {
      "no-restricted-imports": ["error", { paths: [noMemoHooks] }],
      // Baseline: each hit means React Compiler skips that component. Warn until
      // the existing ones are refactored, then make these "error".
      "react-hooks/set-state-in-effect": "warn",
      "react-hooks/refs": "warn",
      "react-hooks/purity": "warn",
    },
  },

  // Layers: lower never imports higher (nextjs-typescript skill).
  {
    files: ["apps/web/src/components/**/*.{ts,tsx}", "apps/web/src/lib/**/*.{ts,tsx}"],
    rules: {
      "no-restricted-imports": ["error", {
        paths: [noMemoHooks, { name: "@tracker/db", message: "Client code must not touch Prisma: call /api through @/lib." }],
        patterns: [
          { group: ["@tracker/db/*", "@prisma/*"], message: "Client code must not touch Prisma: call /api through @/lib." },
          { group: ["@/server", "@/server/*"], message: "Client code must not import @/server: call /api through @/lib." },
        ],
      }],
    },
  },
  {
    files: ["packages/core/src/**/*.ts"],
    rules: {
      "no-restricted-imports": ["error", {
        patterns: [{ group: ["@tracker/db*", "@tracker/matching*", "@tracker/pipeline*", "next", "next/*", "@prisma/*"],
          message: "@tracker/core holds pure rules: no db, matching, pipeline or Next imports." }],
      }],
    },
  },
  {
    files: ["packages/matching/src/**/*.ts"],
    rules: {
      "no-restricted-imports": ["error", {
        patterns: [{ group: ["@tracker/db*", "@tracker/pipeline*", "@prisma/*"],
          message: "@tracker/matching may use @tracker/core only." }],
      }],
    },
  },
);
