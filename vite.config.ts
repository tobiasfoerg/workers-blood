import { defineConfig } from "vite-plus"

const generated = ["**/build/**", "**/out/**", "**/.wrangler/**", "**/.blood/**", "pnpm-lock.yaml"]

export default defineConfig({
  fmt: {
    singleQuote: false,
    semi: false,
    printWidth: 100,
    sortPackageJson: false,
    ignorePatterns: generated,
  },
  lint: { ignorePatterns: generated },
  staged: {
    "*.{js,mjs,cjs,jsx,ts,mts,cts,tsx}": ["vp fmt --check", "vp lint"],
    "*.{json,jsonc,yml,yaml,md,css,html}": "vp fmt --check --no-error-on-unmatched-pattern",
    "*.{blood,blood.in}": () => "sh .vite-hooks/check-blood.sh",
  },
  test: { include: ["pkg/web_sys/tests/**/*.test.{js,mjs,ts}"] },
})
