/** Unmatched page: list chrome, search, Can apply, close card, filters. */
import { UNMATCHED_ID } from "../support/env";
import { expect, test, waitFor } from "../support/fixtures";

test.describe("Unmatched", () => {
  test("card uses the shared list chrome", async ({ page }) => {
    await page.goto("/unmatched");
    const card = page.locator(`#card-${UNMATCHED_ID}`);
    await expect(card.locator(".card-row .score-ring")).toBeVisible();
    await expect(card.locator(".row-sub .row-company")).toHaveText("Umbrella");
    await expect(card.locator(".row-applicants")).toHaveText("80 applicants");
    await expect(card.locator(".card-row .channel-chip")).toBeVisible();
    await expect(card.locator(".card-body")).toBeHidden();
    await card.locator(".card-row").click();
    await expect(card.locator(".card-body")).toBeVisible();
    await expect(card.locator(".reason-box")).toContainText("Java backend required");
    await expect(card.locator(".card-body .score-ring.score-lg")).toBeVisible();
  });

  test("search filters the list", async ({ page, store }) => {
    await page.goto("/unmatched");
    await expect(page.locator("#jobGrid .card")).toHaveCount(1);
    await page.fill("#searchInput", "Java");
    await expect(page.locator(`#card-${UNMATCHED_ID}`)).toHaveCount(1);
    await page.fill("#searchInput", "zzzz-no-such-job");
    await expect(page.locator("#jobGrid .card")).toHaveCount(0);
    await expect(page.getByText("No Unmatched Jobs")).toBeVisible();
    expect(await store.scrapedJobCount("4200000001"), "search must not delete the unmatched job").toBe(1);
  });

  test("Can apply copies the job to the Tracker", async ({ page, store }) => {
    await page.goto(`/unmatched?open=${UNMATCHED_ID}`);
    await page.selectOption(`select.status-select[data-id='${UNMATCHED_ID}']`, "watchlist");
    await waitFor(() => store.trackerJobByExternalId("4200000001"), "unmatched job copied to the Tracker");
    const copied = await store.trackerJobByExternalId("4200000001");
    expect(copied?.status).toBe("pending");
    await page.goto("/");
    await expect(page.locator(`#card-${copied?.id} .row-title`)).toHaveText("Java Engineer");
  });

  test("Escape hides the inline body", async ({ page }) => {
    // List layout opens the JD inline (no drawer ×). Click the row again, or Esc.
    await page.goto(`/unmatched?open=${UNMATCHED_ID}`);
    const card = page.locator(`#card-${UNMATCHED_ID}`);
    await expect(card.locator(".card-body")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(card.locator(".card-body")).toHaveCount(0);
  });

  test("cards layout close button", async ({ page }) => {
    await page.goto("/unmatched");
    await page.locator('#layoutToggle [data-layout="cards"]').click();
    const card = page.locator(`#card-${UNMATCHED_ID}`);
    await card.locator(".card-row").click();
    await expect(card.locator(".card-body")).toBeVisible();
    await card.locator(".panel-close").click();
    await expect(card.locator(".card-body")).toHaveCount(0);
    await page.locator('#layoutToggle [data-layout="compact"]').click();
  });

  test("watchlist chip filters to Can apply", async ({ page, store }) => {
    await page.goto(`/unmatched?open=${UNMATCHED_ID}`);
    await page.selectOption(`select.status-select[data-id='${UNMATCHED_ID}']`, "watchlist");
    await waitFor(() => store.trackerJobByExternalId("4200000001"), "copied to the Tracker");
    await page.locator(".watchlist-chip").first().click();
    await expect(page.locator("#jobGrid .card")).toHaveCount(1);
    await expect(page.locator(`#card-${UNMATCHED_ID}`)).toHaveCount(1);
  });

  test("gate filter can empty the list", async ({ page }) => {
    await page.goto("/unmatched");
    await expect(page.locator("#jobGrid .card")).toHaveCount(1);
    await page.click("#filterBtn");
    await page.selectOption("#gateFilter", "german");
    await expect(page.locator("#jobGrid .card")).toHaveCount(0);
  });

  test("source filter hides LinkedIn when Indeed is picked", async ({ page }) => {
    await page.goto("/unmatched");
    await page.click("#filterBtn");
    await page.selectOption("#sourceFilter", "indeed");
    await expect(page.locator("#jobGrid .card")).toHaveCount(0);
    await expect(page.getByText("No Unmatched Jobs")).toBeVisible();
  });

  test("score filter Hard reject hides a 4", async ({ page }) => {
    await page.goto("/unmatched");
    await page.click("#filterBtn");
    await page.selectOption("#scorePreset", "0-3");
    await expect(page.locator("#jobGrid .card")).toHaveCount(0);
  });

  test("agent chip can empty the list", async ({ page }) => {
    await page.goto("/unmatched");
    await page.locator(".agent-chip").click();
    await expect(page.locator("#jobGrid .card")).toHaveCount(0);
    await expect(page.locator(".agent-chip")).toHaveClass(/\bactive\b/);
  });

  test("layout toggle", async ({ page }) => {
    await page.goto("/unmatched");
    const grid = page.locator("#jobGrid");
    await page.locator('#layoutToggle [data-layout="cards"]').click();
    await expect(grid).toHaveClass(/\blayout-cards\b/);
    await expect(grid.locator(".card")).toHaveCount(1);
    await page.locator('#layoutToggle [data-layout="compact"]').click();
  });
});
