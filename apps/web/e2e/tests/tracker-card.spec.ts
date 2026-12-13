/** Tracker card body: timeline, notes, edit, highlights, Q&A, replace link, delete. */
import type { Page, Route } from "@playwright/test";
import { APPLIED_ID, DELETE_ID, PENDING_ID } from "../support/env";
import {
  apiJob, cancelModal, confirmModal, confirmTime, expect, openCard, settledChipCounts, test, waitFor,
} from "../support/fixtures";
import { steps, type Store } from "../support/store";

const progressOf = (page: Page, id: string) => page.locator(`#progress-${id}`);

/** Click a "+ Step" (or Undo) button on a card, confirm the modal, wait for the status. */
async function record(page: Page, store: Store, id: string, button: string, status: string) {
  await progressOf(page, id).getByRole("button", { name: button }).click();
  await confirmModal(page);
  await waitFor(async () => (await store.trackerJob(id))?.status === status, `status = ${status}`);
}

/** Click a "+ Step" button, confirm, wait until the timeline equals `want`. */
async function recordSteps(page: Page, store: Store, id: string, button: string, want: string[]) {
  await progressOf(page, id).getByRole("button", { name: button }).click();
  await confirmModal(page);
  await waitFor(
    async () => JSON.stringify(steps(await store.trackerJob(id))) === JSON.stringify(want),
    `timeline is ${want.join(" → ")}`,
  );
}

/** YYYY-MM-DDTHH:MM in the browser's (= this machine's) local time, as datetime-local takes it. */
function localDateTime(d: Date): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

test.describe("Tracker card", () => {
  test("Tailor CV starts folded", async ({ page }) => {
    await openCard(page, PENDING_ID);
    const card = page.locator(`#card-${PENDING_ID}`);
    const toggle = card.locator(".cv-tailor-toggle");
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    await expect(card.locator(".cv-tailor-hint")).toHaveCount(0);
    await expect(card.locator(".btn-tailor")).toBeVisible();
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-expanded", "true");
    await expect(card.locator(".cv-tailor-hint")).toBeVisible();
  });

  test("record Applied, then Screening, then Submitted", async ({ page, store }) => {
    await openCard(page, PENDING_ID);
    await record(page, store, PENDING_ID, "+ Applied", "applied");
    await record(page, store, PENDING_ID, "+ Screening", "screening");
    expect(steps(await store.trackerJob(PENDING_ID))).toEqual(["applied", "screening"]);
    const progress = progressOf(page, PENDING_ID);
    await expect(progress.locator(".progress-node")).toHaveCount(2);
    await expect(progress.getByRole("button", { name: "+ Submitted" })).toBeVisible();

    await recordSteps(page, store, PENDING_ID, "+ Submitted", ["applied", "screening", "screening_done"]);
    expect((await store.trackerJob(PENDING_ID))?.status).toBe("screening");
    await expect(progress.locator(".progress-node")).toHaveCount(3);
    await expect(progress.getByRole("button", { name: "+ Invite" })).toBeVisible();
  });

  test("recording Applied and Rejected updates the status chips", async ({ page, store }) => {
    await openCard(page, PENDING_ID);
    await page.waitForFunction(() =>
      ["applied", "pending", "rejected"].every((s) => /^\d+$/.test(document.getElementById(`cnt-${s}`)?.textContent ?? "")),
    );
    const count = async (s: string) => Number(await page.locator(`#cnt-${s}`).innerText());
    const beforeApplied = await count("applied");
    const beforePending = await count("pending");
    const beforeRejected = await count("rejected");

    await record(page, store, PENDING_ID, "+ Applied", "applied");
    await expect(page.locator("#cnt-applied")).toHaveText(String(beforeApplied + 1));
    expect(await count("pending")).toBe(beforePending - 1);

    await record(page, store, PENDING_ID, "+ Rejected", "rejected");
    await expect(page.locator("#cnt-rejected")).toHaveText(String(beforeRejected + 1));
    expect(await count("applied")).toBe(beforeApplied);
    const job = await store.trackerJob(PENDING_ID);
    expect(steps(job)).toEqual(["applied", "rejected"]);
    expect(job?.appliedAt, "+ Rejected must keep the Applied record").not.toBeNull();
    await expect(page.locator(`#card-${PENDING_ID} .status-pill`)).toHaveText("Rejected");
    const progress = progressOf(page, PENDING_ID);
    await expect(progress.locator(".progress-node")).toHaveCount(2);
    await expect(progress.locator(".node-label").nth(1)).toHaveText("Rejected");
  });

  test("Rejected survives an Undo click while the save is in flight", async ({ page, store }) => {
    // + Rejected on an already-applied card: a leftover Undo after Save must not wipe to Not applied.
    const progress = await openCard(page, APPLIED_ID);
    const held: Route[] = [];
    await page.route("**/api/jobs/*/timeline", async (route) => {
      if (route.request().method() !== "PATCH") return route.continue();
      held.push(route);
    });
    await progress.getByRole("button", { name: "+ Rejected" }).click();
    await page.locator(".tl-modal").waitFor({ state: "visible" });
    // Undo is still enabled under the time modal; the write lock must ignore this.
    await progress.locator("button.btn-undo").dispatchEvent("click");
    await confirmModal(page);
    await expect.poll(() => held.length, { message: "rejected PATCH did not start" }).toBeGreaterThan(0);
    await page.waitForTimeout(300); // give a stray second PATCH the chance to show up
    expect(held, "Undo must not send a second timeline PATCH").toHaveLength(1);
    const payload = JSON.parse(held[0]!.request().postData() || "{}") as { timeline?: { step: string }[] };
    expect((payload.timeline ?? []).map((e) => e.step)).toEqual(["applied", "rejected"]);
    for (const route of held) await route.continue();
    await page.unroute("**/api/jobs/*/timeline");

    await waitFor(async () => (await store.trackerJob(APPLIED_ID))?.status === "rejected", "status = rejected");
    const job = await store.trackerJob(APPLIED_ID);
    expect(steps(job)).toEqual(["applied", "rejected"]);
    expect(job?.appliedAt).not.toBeNull();
    await expect(page.locator(`#card-${APPLIED_ID} .status-pill`)).toHaveText("Rejected");
    await expect(page.locator(`#progress-${APPLIED_ID} .progress-node`)).toHaveCount(2);
  });

  test("Invite then Cancelled keeps Got interview", async ({ page, store }) => {
    await openCard(page, PENDING_ID);
    await record(page, store, PENDING_ID, "+ Applied", "applied");
    await record(page, store, PENDING_ID, "+ Invite", "interview");
    const before = await settledChipCounts(page, "got_interview", "interview", "interview_cancelled");

    await record(page, store, PENDING_ID, "+ Cancelled", "interview_cancelled");
    expect(steps(await store.trackerJob(PENDING_ID))).toEqual(["applied", "interview_invite", "interview_cancelled"]);
    const after = await settledChipCounts(page, "got_interview", "interview", "interview_cancelled");
    expect(after.interview_cancelled).toBe(before.interview_cancelled! + 1);
    expect(after.got_interview).toBe(before.got_interview);
    expect(after.interview).toBe(before.interview! - 1);
  });

  test("record Applied, then Invite", async ({ page, store }) => {
    await openCard(page, PENDING_ID);
    await record(page, store, PENDING_ID, "+ Applied", "applied");
    expect((await store.trackerJob(PENDING_ID))?.appliedAt).not.toBeNull();
    await record(page, store, PENDING_ID, "+ Invite", "interview");
    expect(steps(await store.trackerJob(PENDING_ID))).toEqual(["applied", "interview_invite"]);
    await expect(progressOf(page, PENDING_ID).locator(".progress-node")).toHaveCount(2);
  });

  test("backfill Screening and Submitted after Invite", async ({ page, store }) => {
    await openCard(page, PENDING_ID);
    await record(page, store, PENDING_ID, "+ Applied", "applied");
    await record(page, store, PENDING_ID, "+ Invite", "interview");
    const progress = progressOf(page, PENDING_ID);
    await expect(progress.getByRole("button", { name: "+ Screening" })).toBeVisible();
    await expect(progress.getByRole("button", { name: "+ Submitted" })).toBeVisible();

    await recordSteps(page, store, PENDING_ID, "+ Screening", ["applied", "screening", "interview_invite"]);
    expect((await store.trackerJob(PENDING_ID))?.status).toBe("interview");
    await expect(progress.locator(".progress-node")).toHaveCount(3);

    // Submitted sits before Invite
    await recordSteps(page, store, PENDING_ID, "+ Submitted",
      ["applied", "screening", "screening_done", "interview_invite"]);
    expect((await store.trackerJob(PENDING_ID))?.status).toBe("interview");
    await expect(progress.locator(".progress-node")).toHaveCount(4);
  });

  test("Undo Applied resets to Not applied", async ({ page, store }) => {
    await openCard(page, APPLIED_ID);
    await record(page, store, APPLIED_ID, "↩ Undo", "pending");
    const job = await store.trackerJob(APPLIED_ID);
    expect(steps(job)).toEqual([]);
    expect(job?.appliedAt).toBeNull();
  });

  test("Undo Applied, Cancel keeps the record", async ({ page, store }) => {
    const progress = await openCard(page, APPLIED_ID);
    await progress.getByRole("button", { name: "↩ Undo" }).click();
    await cancelModal(page);
    await page.locator(".tl-modal").waitFor({ state: "hidden" });
    const job = await store.trackerJob(APPLIED_ID);
    expect(job?.status).toBe("applied");
    expect(steps(job)).toEqual(["applied"]);
    expect(job?.appliedAt).not.toBeNull();
  });

  test("Undo a later step asks, and keeps Applied", async ({ page, store }) => {
    await openCard(page, APPLIED_ID);
    await record(page, store, APPLIED_ID, "+ Rejected", "rejected");
    await record(page, store, APPLIED_ID, "↩ Undo", "applied");
    const job = await store.trackerJob(APPLIED_ID);
    expect(steps(job)).toEqual(["applied"]);
    expect(job?.appliedAt, "undoing Rejected must keep Applied").not.toBeNull();
    await expect(progressOf(page, APPLIED_ID).locator(".progress-node")).toHaveCount(1);
    await expect(page.locator(`#card-${APPLIED_ID} .status-pill`)).toHaveText("Applied");
  });

  test("Undo a later step, Cancel keeps the step", async ({ page, store }) => {
    await openCard(page, APPLIED_ID);
    await record(page, store, APPLIED_ID, "+ Rejected", "rejected");
    await progressOf(page, APPLIED_ID).getByRole("button", { name: "↩ Undo" }).click();
    await cancelModal(page);
    await page.locator(".tl-modal").waitFor({ state: "hidden" });
    const job = await store.trackerJob(APPLIED_ID);
    expect(job?.status).toBe("rejected");
    expect(steps(job)).toEqual(["applied", "rejected"]);
    expect(job?.appliedAt).not.toBeNull();
    await expect(progressOf(page, APPLIED_ID).locator(".progress-node")).toHaveCount(2);
  });

  test("side status keeps the application record", async ({ page, store }) => {
    await openCard(page, APPLIED_ID);
    await page.selectOption(`.status-side-select[data-id='${APPLIED_ID}']`, "unsuitable");
    await waitFor(async () => (await store.trackerJob(APPLIED_ID))?.status === "unsuitable", "status = unsuitable");
    const job = await store.trackerJob(APPLIED_ID);
    expect(job?.appliedAt, "side status must not wipe applied_at").not.toBeNull();
    expect(steps(job)).toEqual(["applied"]);
  });

  test("side status Reset to Not applied clears the record", async ({ page, store }) => {
    await openCard(page, APPLIED_ID);
    await page.selectOption(`.status-side-select[data-id='${APPLIED_ID}']`, "closed");
    await waitFor(async () => (await store.trackerJob(APPLIED_ID))?.status === "closed", "status = closed");
    await page.selectOption(`.status-side-select[data-id='${APPLIED_ID}']`, "pending");
    await confirmModal(page);
    await waitFor(async () => (await store.trackerJob(APPLIED_ID))?.status === "pending", "reset to not applied");
    const job = await store.trackerJob(APPLIED_ID);
    expect(steps(job)).toEqual([]);
    expect(job?.appliedAt).toBeNull();
  });

  test("Reset to Not applied, Cancel keeps the record", async ({ page, store }) => {
    await openCard(page, APPLIED_ID);
    await page.selectOption(`.status-side-select[data-id='${APPLIED_ID}']`, "pending");
    await cancelModal(page);
    await page.locator(".tl-modal").waitFor({ state: "hidden" });
    const job = await store.trackerJob(APPLIED_ID);
    expect(job?.status).toBe("applied");
    expect(steps(job)).toEqual(["applied"]);
    expect(job?.appliedAt).not.toBeNull();
  });

  test("save notes", async ({ page, store }) => {
    await openCard(page, PENDING_ID);
    await page.fill(`textarea.notes-textarea[data-id='${PENDING_ID}']`, "Recruiter call on Friday");
    await page.click(`button.btn-save[data-id='${PENDING_ID}']`);
    await waitFor(async () => (await store.trackerJob(PENDING_ID))?.notes === "Recruiter call on Friday", "notes saved");
  });

  test("save applicant position", async ({ page, store }) => {
    await openCard(page, APPLIED_ID);
    await page.fill(`#card-${APPLIED_ID} .applicant-pos-input`, "25");
    await page.click(`#card-${APPLIED_ID} .applicant-pos-wrap .btn-save`);
    await waitFor(async () => (await store.trackerJob(APPLIED_ID))?.applicantPosition === 25, "applicant # saved");
  });

  test("save application Q&A", async ({ page }) => {
    await openCard(page, PENDING_ID);
    const card = page.locator(`#card-${PENDING_ID}`);
    await card.locator(".qa-question").first().fill("Visa sponsorship?");
    await card.locator(".qa-answer").first().fill("Yes, I have a Blue Card");
    await card.locator(".qa-actions .btn-save").click();
    await waitFor(
      async () => (await apiJob(page, PENDING_ID)).application_qa?.[0]?.question === "Visa sponsorship?",
      "Q&A saved",
    );
    expect((await apiJob(page, PENDING_ID)).application_qa[0].answer).toBe("Yes, I have a Blue Card");
  });

  test("highlight, then filter by highlights", async ({ page }) => {
    await openCard(page, PENDING_ID);
    await page.locator(`#card-${PENDING_ID}`).getByRole("button", { name: "Leipzig", exact: true }).click();
    await waitFor(async () => ((await apiJob(page, PENDING_ID)).highlights ?? []).includes("Leipzig"), "highlight saved");
    await page.locator(`#card-${PENDING_ID} .panel-close`).click();
    await page.click("#highlightsFilter");
    await expect(page.locator("#jobGrid .card")).toHaveCount(1);
    await expect(page.locator(`#card-${PENDING_ID}`)).toHaveCount(1);
  });

  test("edit the original description", async ({ page, store }) => {
    await openCard(page, PENDING_ID);
    const card = page.locator(`#card-${PENDING_ID}`);
    const pasted = "Pasted from the company-page modal. ".repeat(12);
    await card.locator(".jd-edit-btn").click();
    await card.locator(".jd-edit-textarea").waitFor({ state: "visible" });
    await card.locator(".jd-edit-textarea").fill(pasted);
    await card.locator(".jd-save-btn").click();
    await waitFor(
      async () => ((await store.trackerJob(PENDING_ID))?.job.description ?? "").startsWith("Pasted from the company-page modal."),
      "original description saved",
    );
    expect((await store.trackerJob(PENDING_ID))?.job.manualFields).toContain("description");
    await expect(card.locator(".job-description-body")).toContainText("Pasted from the company-page modal.");
  });

  test("edit job info", async ({ page, store }) => {
    await openCard(page, PENDING_ID);
    const card = page.locator(`#card-${PENDING_ID}`);
    await card.locator(".edit-info-btn").click();
    await card.locator(".info-input[data-field='title']").fill("Senior Backend Engineer");
    await card.locator(".info-input[data-field='company']").fill("Acme Labs");
    await card.locator(".info-input[data-field='location']").fill("Leipzig, Germany");
    await card.locator(".info-save-btn:not(.jd-save-btn)").click();
    await waitFor(async () => (await store.trackerJob(PENDING_ID))?.job.title === "Senior Backend Engineer", "title saved");
    const job = (await store.trackerJob(PENDING_ID))?.job;
    expect(job?.company).toBe("Acme Labs");
    expect(job?.location).toBe("Leipzig, Germany");
  });

  test("replace the posting link", async ({ page, store }) => {
    // In Postgres the Tracker card and its posting are one row (docs/pg-schema.md, D1).
    await openCard(page, PENDING_ID);
    const newUrl = "https://jobs.ashbyhq.com/acme/0f1e2d3c-4b5a-6978-8a9b-0c1d2e3f4a5b";
    const card = page.locator(`#card-${PENDING_ID}`);
    await card.locator(".replace-link-input").fill(newUrl);
    await card.locator(".replace-link-wrap .btn-save").click();
    await waitFor(async () => (await store.trackerJob(PENDING_ID))?.job.source === "manual", "source = manual");
    const job = (await store.trackerJob(PENDING_ID))!.job;
    expect(job.link).toBe(newUrl);
    expect(job.linkReplacedAt).not.toBeNull();
    expect(job.postingKey).toBe("ashby:0f1e2d3c-4b5a-6978-8a9b-0c1d2e3f4a5b");
    expect((await store.scrapedJob(job.externalId, "manual"))?.link).toBe(newUrl);
    await expect(card.locator(".btn-apply")).toHaveAttribute("href", newUrl);
    await expect(card.locator(".btn-fetch-details")).toBeVisible();
  });

  test("close button hides the body", async ({ page }) => {
    await openCard(page, PENDING_ID);
    const card = page.locator(`#card-${PENDING_ID}`);
    await expect(card.locator(".card-body")).toBeVisible();
    await card.locator(".panel-close").click();
    await expect(card.locator(".card-body")).toHaveCount(0);
  });

  test("Escape closes the open card", async ({ page }) => {
    await openCard(page, PENDING_ID);
    await expect(page.locator(`#card-${PENDING_ID} .card-body`)).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.locator(`#card-${PENDING_ID} .card-body`)).toHaveCount(0);
  });

  test("delete removes the card and its job row", async ({ page, store }) => {
    await openCard(page, DELETE_ID);
    await page.click(`#card-${DELETE_ID} .delete-job-btn`);
    await confirmModal(page);
    await expect(page.locator(`#card-${DELETE_ID}`)).toHaveCount(0);
    await waitFor(async () => (await store.trackerJob(DELETE_ID)) === null, "card deleted");
    expect(await store.scrapedJob("4100000003")).toBeNull();
    expect(await store.trackerJob(PENDING_ID), "other cards must stay").not.toBeNull();
  });

  test("edit the Applied date and time", async ({ page }) => {
    const progress = await openCard(page, APPLIED_ID);
    await progress.locator(".progress-node").first().click();
    await confirmTime(page, "2026-01-15T14:30");
    await waitFor(
      async () => String((await apiJob(page, APPLIED_ID)).application_timeline?.[0]?.at ?? "").startsWith("2026-01-15 14:30"),
      "applied time is 2026-01-15 14:30",
    );
    expect(String((await apiJob(page, APPLIED_ID)).applied_at).slice(0, 16)).toBe("2026-01-15 14:30");
    await expect(progress.locator(".node-time")).toContainText("01-15");
    await expect(progress.locator(".node-time")).toContainText("14:30");
  });

  test("Reapplied after Rejected", async ({ page, store }) => {
    await openCard(page, APPLIED_ID);
    await record(page, store, APPLIED_ID, "+ Rejected", "rejected");
    const progress = progressOf(page, APPLIED_ID);
    await expect(progress.getByRole("button", { name: "+ Reapplied" })).toBeVisible();
    await progress.getByRole("button", { name: "+ Reapplied" }).click();
    // Same-minute timestamps sort Reapplied before Rejected; pick a later wall clock.
    await confirmTime(page, localDateTime(new Date(Date.now() + 24 * 60 * 60 * 1000)));
    await waitFor(
      async () => JSON.stringify(steps(await store.trackerJob(APPLIED_ID))) === JSON.stringify(["applied", "rejected", "reapplied"]),
      "timeline includes reapplied",
    );
    expect((await store.trackerJob(APPLIED_ID))?.status).toBe("applied");
    await expect(progress.locator(".progress-node")).toHaveCount(3);
  });

  test("Offer after Round 1", async ({ page, store }) => {
    await openCard(page, PENDING_ID);
    await record(page, store, PENDING_ID, "+ Applied", "applied");
    await record(page, store, PENDING_ID, "+ Invite", "interview");
    await recordSteps(page, store, PENDING_ID, "+ Round 1", ["applied", "interview_invite", "interview_1"]);
    const progress = progressOf(page, PENDING_ID);
    await expect(progress.getByRole("button", { name: "+ Offer" })).toBeVisible();
    await record(page, store, PENDING_ID, "+ Offer", "offer");
    expect(steps(await store.trackerJob(PENDING_ID))).toEqual(["applied", "interview_invite", "interview_1", "offer"]);
    await expect(progress.locator(".progress-node")).toHaveCount(4);
  });

  test("a stored javascript: link and HTML title stay inert", async ({ page, store }) => {
    // A link / title saved before ingest validation, or from a third-party API,
    // must not run script on the Tracker. (LinkedIn links are rebuilt from
    // job_id by the server, so use an ATS job.)
    await store.setJobFields(PENDING_ID, {
      source: "ats",
      link: "javascript://%0Awindow.__xss=1",
      title: '<img src=x onerror="window.__xss=1">',
    });
    await openCard(page, PENDING_ID);
    const card = page.locator(`#card-${PENDING_ID}`);
    await expect(card.locator(".btn-apply")).toHaveAttribute("href", "#");
    await expect(card.locator(".row-title")).toHaveText('<img src=x onerror="window.__xss=1">');
    expect(await page.evaluate(() => (window as unknown as { __xss?: number }).__xss)).toBeUndefined();
  });
});
