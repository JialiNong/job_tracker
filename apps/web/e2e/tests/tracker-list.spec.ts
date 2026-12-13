/** Tracker Jobs list: chips, search, filters, layout, select helpers, tabs. */
import { APPLIED_ID, DELETE_ID, PENDING_ID } from "../support/env";
import { apiJob, expect, openCard, test } from "../support/fixtures";

test.describe("Tracker list", () => {
  test("shows only the seeded jobs", async ({ page }) => {
    // Also proves the server is on the throwaway DB, not your real one
    await page.goto("/");
    await expect(page.locator("#jobGrid .card")).toHaveCount(3);
    await expect(page.locator(`#card-${PENDING_ID} .row-title`)).toHaveText("Backend Engineer");
    await expect(page.locator(`#card-${PENDING_ID} .card-row .score-ring`)).toBeVisible();
    await expect(page.locator(`#card-${PENDING_ID} .row-sub`)).toBeVisible();
    await expect(page.locator(`#card-${PENDING_ID} .row-applicants`)).toHaveText("first 25");
    await expect(page.locator(`#card-${APPLIED_ID} .row-applicants`)).toHaveText("#12 at apply");
    await expect(page.locator(`#card-${DELETE_ID} .row-applicants`)).toHaveText("200+ applicants");
  });

  test("status chip filters the list", async ({ page }) => {
    await page.goto("/");
    await expect(page.locator("#jobGrid .card")).toHaveCount(3);
    await page.locator('.stat-chip[data-status="pending"]').click();
    await expect(page.locator("#jobGrid .card")).toHaveCount(2);
    await expect(page.locator(`#card-${PENDING_ID}`)).toHaveCount(1);
    await expect(page.locator(`#card-${APPLIED_ID}`)).toHaveCount(0);
    await expect(page.locator('.stat-chip[data-status="pending"].active')).toBeVisible();
    await page.locator('.stat-chip[data-status="applied"]').click();
    await expect(page.locator("#jobGrid .card")).toHaveCount(1);
    await expect(page.locator(`#card-${APPLIED_ID}`)).toHaveCount(1);
  });

  test("search filters the list", async ({ page, store }) => {
    await page.goto("/");
    await page.fill("#searchInput", "Acme");
    await expect(page.locator("#jobGrid .card")).toHaveCount(1);
    await expect(page.locator(`#card-${PENDING_ID}`)).toHaveCount(1);
    await page.fill("#searchInput", "zzzz-no-such-job");
    await expect(page.locator("#jobGrid .card")).toHaveCount(0);
    await expect(page.getByText("No Matched Jobs")).toBeVisible();
    expect(await store.trackerJobCount(), "search must not delete jobs").toBe(3);
  });

  test("company link filters to that company", async ({ page }) => {
    await openCard(page, PENDING_ID);
    await page.locator(`#card-${PENDING_ID} .company-link`).click();
    await expect(page.locator("#jobGrid .card")).toHaveCount(1);
    await expect(page.locator(`#card-${PENDING_ID}`)).toHaveCount(1);
    await expect(page.locator(".search-chip .cfc-name")).toHaveText("Acme");
  });

  test("source filter hides LinkedIn when Indeed is picked", async ({ page }) => {
    await page.goto("/");
    await page.click("#filterBtn");
    await page.selectOption("#sourceFilter", "indeed");
    await expect(page.locator("#jobGrid .card")).toHaveCount(0);
    await expect(page.getByText("No Matched Jobs")).toBeVisible();
  });

  test("country Europe excludes Berlin jobs", async ({ page }) => {
    await page.goto("/");
    await expect(page.locator("#jobGrid .card")).toHaveCount(3);
    await page.click("#filterBtn");
    await page.selectOption("#countryFilter", "europe");
    await expect(page.locator("#jobGrid .card")).toHaveCount(0);
  });

  test("applied= URL shows that day's application", async ({ page }) => {
    // The URL and the filter use Berlin calendar days (same string the card API shows).
    const applied = String((await apiJob(page, APPLIED_ID)).applied_at ?? "");
    const day = applied.slice(0, 10);
    expect(day, `expected a Berlin date, got ${applied}`).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    await page.goto(`/?applied=${day}`);
    await expect(page.locator("#jobGrid .card")).toHaveCount(1);
    await expect(page.locator(`#card-${APPLIED_ID}`)).toHaveCount(1);
    await expect(page.locator("#appliedFilterChip")).toContainText(day);
  });

  test("layout toggle keeps the cards and switches class", async ({ page }) => {
    await page.goto("/");
    const grid = page.locator("#jobGrid");
    await expect(grid).toHaveClass(/\blayout-compact\b/);
    await page.locator('#layoutToggle [data-layout="cards"]').click();
    await expect(grid).toHaveClass(/\blayout-cards\b/);
    await expect(grid.locator(".card")).toHaveCount(3);
  });

  test("select all, then clear the selection", async ({ page }) => {
    await page.goto("/");
    // The list loads after the page: "select all visible" before it selects nothing
    await expect(page.locator("#jobGrid .card")).toHaveCount(3);
    await page.click("#selectModeBtn");
    await expect(page.locator("#selectModeBtn")).toContainText("Done selecting");
    await page.click("#selectAllVisibleBtn");
    await expect(page.locator("#batchFetchMeta")).toContainText("3 selected");
    await page.click("#clearFetchSelectBtn");
    await expect(page.locator("#batchFetchMeta")).toContainText("0 selected");
  });

  test("select missing AI when every card already has a score", async ({ page }) => {
    await page.goto("/");
    await expect(page.locator("#jobGrid .card")).toHaveCount(3);
    await page.click("#selectModeBtn");
    await page.click("#selectMissingAiBtn");
    await expect(page.locator("#toast")).toContainText("No missing-AI");
    await expect(page.locator("#batchFetchMeta")).toContainText("0 selected");
  });

  test("select missing AI picks a pending stub", async ({ page, store }) => {
    await store.makeLinkOnly(PENDING_ID);
    await page.goto("/");
    await expect(page.locator("#jobGrid .card")).toHaveCount(3);
    await page.click("#selectModeBtn");
    await page.click("#selectMissingAiBtn");
    await expect(page.locator("#toast")).toContainText("missing-AI");
    await expect(page.locator(`#card-${PENDING_ID} .card-select`)).toBeChecked();
    await expect(page.locator("#batchFetchMeta")).toContainText("1 selected");
  });

  test("pagination next and previous", async ({ page, store }) => {
    await store.addExtraTrackerJobs(18);
    await page.goto("/");
    await expect(page.locator("#jobGrid .card")).toHaveCount(20);
    await expect(page.locator("#countLabel")).toContainText("Page 1 of 2 (21 total)");
    const pager = page.locator("#pagination");
    await expect(pager).toBeVisible();
    await pager.getByRole("button", { name: "Next" }).click();
    await expect(page.locator("#jobGrid .card")).toHaveCount(1);
    await expect(page.locator("#countLabel")).toContainText("Page 2 of 2");
    await pager.getByRole("button", { name: "Previous" }).click();
    await expect(page.locator("#jobGrid .card")).toHaveCount(20);
    await expect(page.locator("#countLabel")).toContainText("Page 1 of 2");
  });

  test("Overview and Stacks tabs load", async ({ page }) => {
    await page.goto("/");
    await page.click("#tabOverview");
    const overview = page.locator("#overviewView");
    await expect(overview).toBeVisible();
    await expect(overview.locator("#calSection")).toBeVisible();
    await expect(page.locator("#statsBar")).toBeHidden();
    await page.click("#tabStacks");
    const stacks = page.locator("#stacksView");
    await expect(stacks).toBeVisible();
    await expect(stacks.locator("#stacksTotals")).toBeVisible();
    await page.click("#tabJobs");
    await expect(page.locator("#jobsView")).toBeVisible();
    await expect(page.locator("#jobGrid .card")).toHaveCount(3);
    await expect(page.locator("#statsBar")).toBeVisible();
  });

  test("refresh reloads the list", async ({ page }) => {
    await page.goto("/");
    await expect(page.locator("#jobGrid .card")).toHaveCount(3);
    await page.click("#refreshBtn");
    await expect(page.locator("#jobGrid .card")).toHaveCount(3);
  });

  test("origin filter hides scraper jobs when Manual is picked", async ({ page }) => {
    await page.goto("/");
    await page.click("#filterBtn");
    await page.selectOption("#originFilter", "manual");
    await expect(page.locator("#jobGrid .card")).toHaveCount(0);
    await expect(page.getByText("No Matched Jobs")).toBeVisible();
    await expect(page.locator("#filterBtn")).toContainText("Filters (1)");
  });

  test("custom date range can empty the list", async ({ page }) => {
    await page.goto("/");
    await page.click("#filterBtn");
    await page.selectOption("#timePreset", "custom");
    await expect(page.locator("#filterPop")).toBeVisible();
    await page.fill("#dateFrom", "2020-01-01");
    await page.fill("#dateTo", "2020-01-02");
    await expect(page.locator("#jobGrid .card")).toHaveCount(0);
  });

  test("removing the company chip clears the company filter", async ({ page }) => {
    await openCard(page, PENDING_ID);
    await page.locator(`#card-${PENDING_ID} .company-link`).click();
    await expect(page.locator("#jobGrid .card")).toHaveCount(1);
    await page.locator('.search-chip button[aria-label="Remove Acme"]').click();
    await expect(page.locator("#jobGrid .card")).toHaveCount(3);
  });

  test("filter popover closes after picking a source", async ({ page }) => {
    await page.goto("/");
    await page.click("#filterBtn");
    await expect(page.locator("#filterPop")).toBeVisible();
    await page.selectOption("#sourceFilter", "linkedin");
    await expect(page.locator("#filterPop")).toBeHidden();
    await expect(page.locator("#jobGrid .card")).toHaveCount(3);
  });

  test("show more statuses reveals the side chips", async ({ page }) => {
    await page.goto("/");
    await page.locator(".stats-more-toggle").click();
    await expect(page.locator('.stat-chip[data-status="unsuitable"]')).toBeVisible();
    await page.locator('.stat-chip[data-status="unsuitable"]').click();
    await expect(page.locator("#jobGrid .card")).toHaveCount(0);
  });

  test("date group header collapses that day", async ({ page }) => {
    await page.goto("/");
    await page.locator(".date-group-header").first().click();
    await expect(page.locator(".date-group-header").first()).toHaveClass(/\bcollapsed\b/);
    await expect(page.locator(".date-group-cards.hidden .card")).not.toHaveCount(0);
  });
});
