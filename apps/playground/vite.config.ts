import react from "@vitejs/plugin-react";
import { defineConfig, lazyPlugins } from "vite-plus";

// https://vite.dev/config/
export default defineConfig({
  // Subpath hosting (e.g. GitHub Pages under /kakeizu/) if ever needed.
  base: process.env.GITHUB_PAGES ? "/kakeizu/" : "/",
  resolve: {
    alias: {
      // Develop against the library source; the published playground build
      // bundles the same code. The dependency direction is playground ->
      // library only, enforced by the library having no dependencies.
      kakeizu: new URL("../../packages/kakeizu/src/index.ts", import.meta.url).pathname,
    },
  },
  staged: {
    "*": "vp check --fix",
  },
  fmt: {},
  lint: {
    plugins: ["react", "typescript", "oxc"],
    rules: {
      "react/rules-of-hooks": "error",
      "react/only-export-components": [
        "warn",
        {
          allowConstantExport: true,
        },
      ],
      "vite-plus/prefer-vite-plus-imports": "error",
    },
    options: {
      typeAware: true,
      typeCheck: true,
    },
    jsPlugins: [
      {
        name: "vite-plus",
        specifier: "vite-plus/oxlint-plugin",
      },
    ],
  },
  plugins: lazyPlugins(() => [react()]),
});
