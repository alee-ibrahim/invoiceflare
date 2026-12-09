import { defineConfig, devices } from "@playwright/test"

/**
 * Layout checks on phones, against `pnpm dev` with the fictional seed data
 * (`pnpm db:migrate:local && pnpm db:seed:local`). See e2e/layout.spec.ts.
 */
export default defineConfig({
  testDir: "e2e",
  timeout: 120_000,
  fullyParallel: false,
  workers: 1,
  reporter: process.env.CI ? [["list"], ["github"]] : "list",
  use: {
    baseURL: "http://localhost:3000",
    ...devices["Pixel 7"],
    browserName: "chromium",
  },
  webServer: {
    command: "pnpm dev",
    url: "http://localhost:3000",
    reuseExistingServer: !process.env.CI,
    timeout: 180_000,
  },
})
