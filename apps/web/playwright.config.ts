/**
 * Browser tests against the Next.js app on the throwaway tracker_test Postgres.
 * Do not run `playwright test` directly: the scripts boot the server first.
 *
 *   ./scripts/run_e2e_next.sh     project "e2e": click through pages, assert DB writes
 *   ./scripts/check_ui.sh         project "ui": phone + desktop layout / overlay contracts
 *
 * One worker: every test re-seeds the one shared test database.
 */
import { defineConfig } from "@playwright/test";
import { authStatePath, browserChannel } from "./e2e/support/env";

export default defineConfig({
  testDir: "./e2e",
  globalSetup: "./e2e/support/global-setup.ts",
  workers: 1,
  fullyParallel: false,
  retries: 0,
  forbidOnly: !!process.env.CI,
  timeout: 60_000,
  reporter: [["list"]],
  outputDir: process.env.E2E_OUTPUT_DIR || "test-results",
  use: {
    baseURL: process.env.E2E_BASE_URL,
    channel: browserChannel(),
    headless: true,
    storageState: authStatePath(),
    actionTimeout: 10_000,
    navigationTimeout: 15_000,
    trace: "retain-on-failure",
  },
  projects: [
    { name: "e2e", testDir: "./e2e/tests" },
    { name: "ui", testDir: "./e2e/ui", timeout: 180_000 },
  ],
});
