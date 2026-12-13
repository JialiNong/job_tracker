/**
 * Settings shared by the Playwright config, global setup and fixtures.
 *
 * The server under test and its database come from the environment, set by
 * scripts/lib/next_test_server.sh (sourced by run_e2e_next.sh / check_ui.sh).
 * The credentials match apps/web/.env.contract (test-only, not production).
 */
import { tmpdir } from "node:os";
import { join } from "node:path";

export const USERNAME = "e2e";
export const PASSWORD = "e2e-password";
export const AGENT_TOKEN = "e2e-agent-token";

export const TEST_DB =
  process.env.E2E_PG_URL || "postgresql://tracker:tracker@127.0.0.1:54329/tracker_test";

export function baseUrl(): string {
  const url = (process.env.E2E_BASE_URL || "").trim().replace(/\/$/, "");
  if (!url) {
    throw new Error(
      "E2E_BASE_URL is not set: the e2e suite drives an already running server. " +
        "Run ./scripts/run_e2e_next.sh or ./scripts/check_ui.sh, which start Next.js on tracker_test.",
    );
  }
  return url;
}

/** Login cookies saved by global setup; one file per server port. */
export function authStatePath(): string {
  const port = new URL(process.env.E2E_BASE_URL || "http://127.0.0.1:0").port || "0";
  return join(tmpdir(), `tracker-e2e-auth-${port}.json`);
}

/**
 * Installed Google Chrome locally (no browser download); CI installs
 * Playwright's Chromium. E2E_BROWSER_CHANNEL overrides ("" = bundled Chromium).
 */
export function browserChannel(): string | undefined {
  const forced = process.env.E2E_BROWSER_CHANNEL;
  if (forced !== undefined) return forced.trim() || undefined;
  return process.env.CI ? undefined : "chrome";
}

/** Fixed ids so tests can address cards directly (#card-<id>). */
export const PENDING_ID = "65f000000000000000000001"; // Not Applied, no timeline
export const APPLIED_ID = "65f000000000000000000002"; // Applied yesterday
export const DELETE_ID = "65f000000000000000000003"; // Used by the delete tests
export const UNMATCHED_ID = "65f0000000000000000000a1"; // scraped job, score 4.0
export const TIMEOUT_ID = "65f0000000000000000000b1"; // scrape timeout
