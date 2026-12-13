/** Timeouts page: add, dismiss, review-status and source filters. */
import type { Page } from "@playwright/test";
import { TIMEOUT_ID } from "../support/env";
import { expect, test, waitFor } from "../support/fixtures";
import type { Store } from "../support/store";

const card = (page: Page) => page.locator(`.card[data-id='${TIMEOUT_ID}']`);

async function reviewStatusIs(store: Store, status: string) {
  await waitFor(async () => (await store.timeoutJob(TIMEOUT_ID))?.reviewStatus === status, `timeout marked ${status}`);
}

test.describe("Timeouts", () => {
  test("add as Not Applied", async ({ page, store }) => {
    await page.goto("/timeouts");
    await card(page).getByRole("button", { name: "Add as Not Applied" }).click();
    await waitFor(() => store.trackerJobByExternalId("4300000001"), "timeout job on Tracker");
    await reviewStatusIs(store, "added");
  });

  test("dismiss hides it from Open", async ({ page, store }) => {
    await page.goto("/timeouts");
    await expect(card(page)).toBeVisible();
    await card(page).getByRole("button", { name: "Dismiss" }).click();
    await reviewStatusIs(store, "dismissed");
    await expect(card(page)).toHaveCount(0);
  });

  test("status filter shows dismissed", async ({ page, store }) => {
    await page.goto("/timeouts");
    await card(page).getByRole("button", { name: "Dismiss" }).click();
    await reviewStatusIs(store, "dismissed");
    await page.selectOption("#statusFilter", "dismissed");
    await expect(card(page)).toBeVisible();
    await expect(card(page)).toContainText("dismissed");
  });

  test("source filter hides LinkedIn when Indeed is picked", async ({ page }) => {
    await page.goto("/timeouts");
    await expect(card(page)).toBeVisible();
    await page.selectOption("#sourceFilter", "indeed");
    await expect(card(page)).toHaveCount(0);
    await expect(page.locator("#list")).toContainText("No timeout jobs");
  });

  test("Added filter after add", async ({ page, store }) => {
    await page.goto("/timeouts");
    await card(page).getByRole("button", { name: "Add as Not Applied" }).click();
    await reviewStatusIs(store, "added");
    await expect(card(page)).toHaveCount(0);
    await page.selectOption("#statusFilter", "added");
    await expect(card(page)).toBeVisible();
    await expect(card(page)).toContainText("added");
  });
});
