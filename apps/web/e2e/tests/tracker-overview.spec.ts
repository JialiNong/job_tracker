/** Tracker Overview / Stacks tabs: panels render from the seeded cards. */
import type { Page } from "@playwright/test";
import { APPLIED_ID, PENDING_ID } from "../support/env";
import { confirmModal, expect, openCard, test, waitFor } from "../support/fixtures";
import type { Store } from "../support/store";

async function recordStep(page: Page, store: Store, button: string, status: string) {
  await page.locator(`#progress-${PENDING_ID}`).getByRole("button", { name: button }).click();
  await confirmModal(page);
  await waitFor(async () => (await store.trackerJob(PENDING_ID))?.status === status, `status = ${status}`);
}

test.describe("Tracker Overview", () => {
  test("Overview panels render", async ({ page }) => {
    await page.goto("/");
    await page.click("#tabOverview");
    const overview = page.locator("#overviewView");
    await expect(overview).toBeVisible();
    await expect(overview.locator("#railBar")).toBeVisible();
    await expect(overview.locator("#calSection")).toBeVisible();
    await expect(overview.locator("#journeySection")).toBeVisible();
    await expect(overview.locator("#locSection")).toBeVisible();
    await expect(page.locator("#statsBar")).toBeHidden();
  });

  test("heatmap applied day opens that day's jobs in a new tab", async ({ page }) => {
    await page.goto("/");
    await page.click("#tabOverview");
    const cell = page.locator("#calSection .cal-cell.has-applied").first();
    await expect(cell).toBeVisible();
    const [jobs] = await Promise.all([page.context().waitForEvent("page"), cell.click()]);
    await jobs.waitForLoadState("domcontentloaded");
    await expect(jobs.locator("#appliedFilterChip")).toBeVisible();
    await expect(jobs.locator("#jobGrid .card")).toHaveCount(1);
    await jobs.close();
  });

  test("Stacks totals render", async ({ page }) => {
    await page.goto("/");
    await page.click("#tabStacks");
    const stacks = page.locator("#stacksView");
    await expect(stacks).toBeVisible();
    await expect(stacks.locator("#stacksTotals")).toBeVisible();
    await expect(page.locator("#statsBar")).toBeHidden();
    await page.click("#tabJobs");
    await expect(page.locator("#statsBar")).toBeVisible();
  });

  test("agent push banner lists today's saved job", async ({ page, store }) => {
    await store.insertAgentPush({ agent: "cursor", title: "Backend Engineer", company: "Acme", cardId: PENDING_ID });
    await page.goto("/");
    const banner = page.locator(".agent-push-banner");
    await expect(banner).toBeVisible();
    await expect(banner).toContainText("Agent pushes today");
    await expect(banner).toContainText("Cursor");
    await expect(banner).toContainText("Saved");
    await expect(banner).toContainText("Backend Engineer");
    // The fold toggle is phone-only: desktop never folds the lists
    await expect(banner.locator(".apb-toggle")).toHaveCount(0);
    await banner.getByRole("link", { name: "Open card" }).click();
    await expect(page.locator(`#progress-${PENDING_ID}`)).toBeVisible();
  });

  test("Berlin bubble opens after two applications", async ({ page, store }) => {
    await openCard(page, PENDING_ID);
    await recordStep(page, store, "+ Applied", "applied");
    await page.click("#tabOverview");
    const bubble = page.locator(".loc-bubble");
    await expect(bubble).toBeVisible();
    await expect(bubble).toHaveAttribute("aria-label", /Berlin: 2/);
    await bubble.click();
    await expect(bubble).toHaveClass(/\bis-open\b/);
    await bubble.click();
    await expect(bubble).not.toHaveClass(/\bis-open\b/);
  });

  test("journey info opens the company popover", async ({ page, store }) => {
    await openCard(page, PENDING_ID);
    await recordStep(page, store, "+ Applied", "applied");
    await recordStep(page, store, "+ Invite", "interview");
    await page.click("#tabOverview");
    await expect(page.locator(".jt-info")).toBeVisible();
    await page.locator(".jt-info").click();
    const pop = page.locator("#jtCompanyPop");
    await expect(pop).toBeVisible();
    await expect(pop).toContainText("Acme");
    await expect(pop).toContainText("Backend Engineer");
  });

  test("phone heatmap double-tap filters that day in the same tab", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.addInitScript(() => {
      const orig = window.matchMedia.bind(window);
      window.matchMedia = (query: string) => {
        const forced = query === "(hover: none)" ? true
          : query.includes("max-width: 768px") ? true
          : query.includes("min-width: 901px") ? false
          : orig(query).matches;
        return {
          matches: forced, media: query, onchange: null,
          addEventListener() {}, removeEventListener() {},
          addListener() {}, removeListener() {},
          dispatchEvent() { return false; },
        } as MediaQueryList;
      };
    });
    const popups: Page[] = [];
    page.context().on("page", (p) => popups.push(p));
    await page.goto("/");
    await page.click("#tabOverview");
    const cell = page.locator("#calSection .cal-cell.has-applied").first();
    await expect(cell).toBeVisible();
    await expect(cell).toHaveAttribute("title", /double-tap/);
    // Two clicks in one turn so the 400ms double-tap window cannot miss.
    await cell.evaluate((el: HTMLElement) => { el.click(); el.click(); });
    await expect(page.locator("#jobsView")).toBeVisible();
    await expect(page.locator("#appliedFilterChip")).toBeVisible();
    await expect(page.locator("#jobGrid .card")).toHaveCount(1);
    await expect(page.locator(`#card-${APPLIED_ID}`)).toHaveCount(1);
    expect(popups, "phone double-tap must not open a new tab").toEqual([]);
  });
});
