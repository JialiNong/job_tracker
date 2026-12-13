/**
 * Playwright fixtures for the e2e suite:
 *   - `store`: Prisma on the test database (one per worker)
 *   - every test starts from a freshly seeded database
 *   - `page.goto` also waits for React hydration
 *   - a test fails if the page throws an uncaught JavaScript error
 */
import { test as base, expect, type Locator, type Page } from "@playwright/test";
import { Store } from "./store";

export { expect };

const HYDRATED_JS = `() => document.documentElement.dataset.hydrated === '1'
  || ['/login', '/logout'].includes(location.pathname)
  || document.contentType !== 'text/html'`;

/**
 * Make page.goto also wait until React has hydrated. A select changed before
 * hydration is reset by React, so a test that acts right after the HTML loads
 * is flaky on a slow machine (CI). The client apps set <html data-hydrated="1">
 * (useHydratedMarker); server-only pages skip it.
 */
export function waitForHydrationOnGoto(page: Page): void {
  const goto = page.goto.bind(page);
  page.goto = async (url, options) => {
    const response = await goto(url, options);
    await page.waitForFunction(HYDRATED_JS);
    return response;
  };
}

export const test = base.extend<{ seeded: void }, { store: Store }>({
  store: [
    async ({}, use) => {
      const store = new Store();
      await use(store);
      await store.close();
    },
    { scope: "worker" },
  ],
  seeded: [
    async ({ store }, use) => {
      await store.seed();
      await use();
    },
    { auto: true },
  ],
  page: async ({ page }, use) => {
    const errors: string[] = [];
    page.on("pageerror", (err) => errors.push(String(err)));
    waitForHydrationOnGoto(page);
    await use(page);
    expect(errors, "Uncaught JavaScript error on the page").toEqual([]);
  },
});

// ── Helpers shared by the spec files ────────────────────────────────────

/** Poll until check() is truthy (DB writes land after the click). */
export async function waitFor(check: () => Promise<unknown> | unknown, what: string, timeout = 10_000) {
  await expect.poll(async () => Boolean(await check()), { message: `Timed out waiting for: ${what}`, timeout })
    .toBe(true);
}

/** Deep-link to a Tracker card and wait until its body is visible. */
export async function openCard(page: Page, id: string): Promise<Locator> {
  await page.goto(`/?open=${id}`);
  const progress = page.locator(`#progress-${id}`);
  await progress.waitFor({ state: "visible" });
  return progress;
}

export const confirmModal = (page: Page) => page.click(".tl-modal .tl-confirm");
export const cancelModal = (page: Page) => page.click(".tl-modal .tl-cancel");

/** Save the datetime-local modal. value is YYYY-MM-DDTHH:MM (the input's value). */
export async function confirmTime(page: Page, value?: string) {
  const field = page.locator("#tlDatetimeInput");
  await field.waitFor({ state: "visible" });
  if (value) await field.fill(value);
  await page.click(".tl-modal .tl-confirm");
}

/** The JSON the Tracker card reads (highlights, Q&A, recommended_by, …). */
// any: the route's JSON is not typed for the browser side; tests read a few fields
export async function apiJob(page: Page, id: string): Promise<Record<string, any>> {
  const res = await page.request.get(`/api/jobs/${id}`);
  expect(res.ok(), `GET /api/jobs/${id}`).toBe(true);
  return res.json();
}

/**
 * Chip counts once the page agrees with the server. After a progress click
 * the page bumps chips optimistically, then reloads them from /api/stats.
 * Reading in between races that reload.
 */
export async function settledChipCounts(page: Page, ...statuses: string[]): Promise<Record<string, number>> {
  let settled: Record<string, number> = {};
  await waitFor(async () => {
    const stats = await (await page.request.get("/api/stats")).json();
    const want = Object.fromEntries(statuses.map((s) => [s, Number(stats.by_status?.[s] ?? 0)]));
    for (const s of statuses) {
      if ((await page.locator(`#cnt-${s}`).innerText()).trim() !== String(want[s])) return false;
    }
    settled = want;
    return true;
  }, `chips ${statuses.join(", ")} match /api/stats`);
  return settled;
}

/** The page's external stylesheet (public/static/css/*.css) loaded and has rules. */
export async function expectPageStyled(page: Page, path: string) {
  const rules = await page.evaluate(() =>
    [...document.styleSheets]
      .filter((s) => (s.href || "").includes("/static/css/"))
      .reduce((n, s) => n + s.cssRules.length, 0),
  );
  expect(rules, `${path}: static stylesheet missing or empty`).toBeGreaterThan(0);
}
