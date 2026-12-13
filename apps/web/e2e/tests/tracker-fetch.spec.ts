/**
 * Fetch details, Run AI, and batch select actions on the Tracker.
 * Run AI talks to the fake OpenAI (support/fake-openai.ts); Fetch details runs
 * the fake scraper (fakes/fake_scrape_job_page.py), both set up by the scripts.
 */
import { APPLIED_ID, DELETE_ID, PENDING_ID } from "../support/env";
import { FAKE_AI_SUMMARY } from "../support/fake-openai";
import { apiJob, confirmModal, expect, openCard, test, waitFor } from "../support/fixtures";

const FETCHED_TITLE = "E2E Fetched Backend Engineer";

test.describe("Tracker fetch", () => {
  test("Run AI scores a card from its stored JD", async ({ page }) => {
    await openCard(page, PENDING_ID);
    const card = page.locator(`#card-${PENDING_ID}`);
    await card.locator(".btn-run-ai").click();
    await expect(page.locator("#toast")).toContainText("AI done score");
    expect((await apiJob(page, PENDING_ID)).summary).toBe(FAKE_AI_SUMMARY);
    await expect(card.locator(".card-summary").first()).toContainText(FAKE_AI_SUMMARY);
  });

  test("Fetch details saves the scraped fields", async ({ page, store }) => {
    // Regression: on localhost the app answered "Playwright not available … run locally".
    // An applied card with no JD, like the one that hit it.
    await store.makeLinkOnly(APPLIED_ID);
    await openCard(page, APPLIED_ID);
    const card = page.locator(`#card-${APPLIED_ID}`);
    await card.locator(".btn-fetch-details").click();
    await expect(page.locator("#toast")).toContainText("Details fetched");
    await waitFor(async () => (await store.trackerJob(APPLIED_ID))?.job.detailsFetchedAt, "details saved");
    const saved = (await store.trackerJob(APPLIED_ID))!;
    expect(saved.job.title).toBe(FETCHED_TITLE);
    expect(saved.job.company).toBe("E2E Fetched GmbH");
    expect(saved.job.location).toBe("Hamburg, Germany");
    expect(saved.job.description).toContain("E2E fetched description");
    expect(saved.status, "fetching details must not touch the status").toBe("applied");
    expect(saved.events, "nor the timeline").toHaveLength(1);
    await expect(card.locator(".row-title")).toHaveText(FETCHED_TITLE);
    await expect(card.locator(".btn-fetch-details")).toHaveCount(0);
  });

  test("Fetch details failure shows the error and keeps the card", async ({ page, store }) => {
    await store.makeLinkOnly(PENDING_ID, "https://jobs.example.com/scrape-fails/1");
    await openCard(page, PENDING_ID);
    await page.locator(`#card-${PENDING_ID} .btn-fetch-details`).click();
    await expect(page.locator("#toast")).toContainText("E2E fake scrape failure");
    const job = (await store.trackerJob(PENDING_ID))!.job;
    expect(job.title).toBe("(Link only) linkedin");
    expect(job.detailsFetchedAt).toBeNull();
  });

  test("batch Fetch details for the selected cards", async ({ page, store }) => {
    await store.makeLinkOnly(PENDING_ID);
    await store.makeLinkOnly(DELETE_ID);
    await page.goto("/");
    await page.click("#selectModeBtn");
    await page.click("#selectMissingBtn");
    await expect(page.locator("#batchFetchMeta")).toContainText("2 selected");
    await page.click("#fetchSelectedBtn");
    await expect(page.locator("#batchFetchBanner")).toContainText("Fetch details finished — 2 updated");
    for (const id of [PENDING_ID, DELETE_ID]) {
      expect((await store.trackerJob(id))?.job.title).toBe(FETCHED_TITLE);
    }
  });

  test("batch Run AI for the selected cards", async ({ page }) => {
    await page.goto("/");
    await page.click("#selectModeBtn");
    await page.locator(`#card-${PENDING_ID} .card-select`).check();
    await expect(page.locator("#batchFetchMeta")).toContainText("1 selected");
    await page.click("#runAiSelectedBtn");
    await expect(page.locator("#batchFetchBanner")).toContainText("Run AI finished — 1 updated");
    expect((await apiJob(page, PENDING_ID)).summary).toBe(FAKE_AI_SUMMARY);
  });

  test("select missing details includes applied untagged stubs", async ({ page, store }) => {
    // Applied Save-Link-Only cards with no recommended_by used to be skipped.
    await store.makeLinkOnly(APPLIED_ID);
    await page.goto("/");
    await page.click("#selectModeBtn");
    await page.click("#selectMissingBtn");
    await expect(page.locator("#toast")).toContainText("missing-details");
    await expect(page.locator(`#card-${APPLIED_ID}`)).toHaveClass(/\bfetch-selected\b/);
    await expect(page.locator(`#card-${APPLIED_ID} .card-select`)).toBeChecked();
    await page.click("#fetchSelectedBtn");
    await expect(page.locator("#batchFetchBanner")).toContainText("updated");
    const saved = await store.trackerJob(APPLIED_ID);
    expect(saved?.job.title).toBe(FETCHED_TITLE);
    expect(saved?.status).toBe("applied");
  });

  test("batch delete the selected cards", async ({ page, store }) => {
    await page.goto("/");
    await page.click("#selectModeBtn");
    await page.locator(`#card-${DELETE_ID} .card-select`).check();
    await expect(page.locator("#batchFetchMeta")).toContainText("1 selected");
    await page.click("#deleteSelectedBtn");
    await confirmModal(page);
    await expect(page.locator(`#card-${DELETE_ID}`)).toHaveCount(0);
    await waitFor(async () => (await store.trackerJob(DELETE_ID)) === null, "selected job deleted");
    expect(await store.trackerJob(PENDING_ID), "other cards must stay").not.toBeNull();
    expect(await store.trackerJob(APPLIED_ID)).not.toBeNull();
  });
});
