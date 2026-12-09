import { cloudflare } from "@cloudflare/vite-plugin"
import tailwindcss from "@tailwindcss/vite"
import { tanstackStart } from "@tanstack/react-start/plugin/vite"
import viteReact from "@vitejs/plugin-react"
import { defineConfig, lazyPlugins } from "vite-plus"

/**
 * Files that must stay byte-for-byte as their generator wrote them: shadcn
 * registry components are never edited, and the rest are regenerated.
 */
const GENERATED = [
  "src/components/ui/**",
  "src/hooks/use-mobile.ts",
  "src/routeTree.gen.ts",
  "worker-configuration.d.ts",
]

export default defineConfig({
  resolve: { tsconfigPaths: true },
  // No CORS in dev either: the Worker never grants it, and dev should not hide that.
  server: { port: 3000, strictPort: true, cors: false },
  // `vp test` runs the source modules in Node, with Miniflare's D1 and R2
  // standing in for the bindings. The Cloudflare plugin would take over
  // Vitest's runner, so no app plugin loads under Vitest.
  plugins: lazyPlugins(() =>
    process.env.VITEST
      ? []
      : [
          cloudflare({ viteEnvironment: { name: "ssr" } }),
          tailwindcss(),
          tanstackStart(),
          viteReact(),
        ]
  ),

  test: {
    include: ["test/**/*.test.ts"],
  },

  staged: {
    "*": "vp check --fix",
  },

  fmt: {
    endOfLine: "lf",
    semi: false,
    singleQuote: false,
    tabWidth: 2,
    trailingComma: "es5",
    printWidth: 100,
    sortPackageJson: false,
    sortTailwindcss: {
      stylesheet: "src/styles.css",
      functions: ["cn", "cva"],
    },
    ignorePatterns: [...GENERATED, "pnpm-lock.yaml", "migrations/**"],
  },

  lint: {
    plugins: ["oxc", "typescript", "unicorn", "import", "react"],
    categories: { correctness: "error" },
    options: { typeAware: true, typeCheck: true },
    env: { builtin: true, browser: true, es2024: true },
    ignorePatterns: [...GENERATED, "dist/**", ".wrangler/**"],
    jsPlugins: [{ name: "vite-plus", specifier: "vite-plus/oxlint-plugin" }],
    rules: {
      "vite-plus/prefer-vite-plus-imports": "error",
      "no-shadow": "warn",
      "no-var": "error",
      "prefer-const": "error",
      "import/first": "error",
      "import/no-duplicates": "error",
      "import/no-commonjs": "error",
      "typescript/array-type": ["error", { default: "generic", readonly: "generic" }],
      "typescript/consistent-type-imports": ["error", { prefer: "type-imports" }],
      "typescript/no-unnecessary-condition": "error",
      "typescript/no-unnecessary-type-assertion": "error",
      "typescript/no-floating-promises": "error",
      "typescript/require-await": "warn",
      "react/rules-of-hooks": "error",
      "react/exhaustive-deps": "warn",
    },
  },
})
