/** Log Job page: lookup, Save Link Only, Scrape & Log, Clear, and the agent API. */
import { AGENT_TOKEN, PENDING_ID } from "../support/env";
import { FAKE_AI_SUMMARY } from "../support/fake-openai";
import { apiJob, expect, test, waitFor } from "../support/fixtures";

const SCRAPE_TIMEOUT = { timeout: 30_000 };
const agentHeaders = { Authorization: `Bearer ${AGENT_TOKEN}` };

test.describe("Log Job", () => {
  test("lookup finds an existing Tracker card", async ({ page, store }) => {
    await page.goto("/manual-apply");
    await page.fill("#urlBox", "https://www.linkedin.com/jobs/view/4100000001/");
    await expect(page.getByText("Already on Tracker").first()).toBeVisible();
    await expect(page.getByText("Backend Engineer")).toBeVisible();
    expect(await store.trackerJobCount()).toBe(3);
  });

  test("Save Link Only", async ({ page, store }) => {
    await page.goto("/manual-apply");
    await page.fill("#urlBox", "https://www.linkedin.com/jobs/view/4400000001/");
    await page.fill("#jobTitle", "Data Engineer");
    await page.fill("#jobCompany", "Wayne Enterprises");
    await page.click("#linkOnlyBtn");
    await waitFor(() => store.trackerJobByExternalId("4400000001"), "link-only job saved");
    const saved = (await store.trackerJobByExternalId("4400000001"))!;
    expect(saved.job.title).toBe("Data Engineer");
    expect(saved.job.company).toBe("Wayne Enterprises");
    expect(saved.status).toBe("pending");
    await expect(page.locator("#logCounter")).toHaveText("1 saved, 0 skipped, 0 failed");
    await expect(page.locator("#statusBanner")).toContainText("1 saved as Not Applied");
    await expect(page.locator("#logBody")).toContainText(/Saved to (matched_jobs|the Tracker)/);
  });

  test("Clear empties the form", async ({ page }) => {
    await page.goto("/manual-apply");
    await page.fill("#urlBox", "https://www.linkedin.com/jobs/view/4400000001/");
    await page.fill("#jobTitle", "Data Engineer");
    await page.fill("#jobCompany", "Wayne");
    await page.fill("#jobLocation", "Berlin");
    await page.selectOption("#recommendedBy", "cursor");
    await page.selectOption("#jobStatus", "applied");
    await page.click("#clearBtn");
    for (const id of ["#urlBox", "#jobTitle", "#jobCompany", "#jobLocation", "#recommendedBy"]) {
      await expect(page.locator(id)).toHaveValue("");
    }
    await expect(page.locator("#jobStatus")).toHaveValue("pending");
  });

  test("Save Link Only with Recommended by", async ({ page, store }) => {
    await page.goto("/manual-apply");
    await page.fill("#urlBox", "https://www.linkedin.com/jobs/view/4400000002/");
    await page.fill("#jobTitle", "ML Engineer");
    await page.selectOption("#recommendedBy", "cursor");
    await page.click("#linkOnlyBtn");
    await waitFor(() => store.trackerJobByExternalId("4400000002"), "link-only job saved");
    const saved = (await store.trackerJobByExternalId("4400000002"))!;
    expect((await apiJob(page, saved.id)).recommended_by).toBe("cursor");
  });

  test("Scrape & Log saves details and runs AI", async ({ page, store }) => {
    await page.goto("/manual-apply");
    await page.fill("#urlBox", "https://www.linkedin.com/jobs/view/4400000001/");
    await page.selectOption("#jobStatus", "applied");
    await page.click("#submitBtn");
    await expect(page.locator("#statusBanner")).toContainText("1 saved as Applied", SCRAPE_TIMEOUT);
    const saved = (await store.trackerJobByExternalId("4400000001"))!;
    expect(saved.job.title).toBe("E2E Fetched Backend Engineer");
    expect(saved.job.company).toBe("E2E Fetched GmbH");
    expect(saved.status).toBe("applied");
    expect(saved.job.detailsFetchedAt).not.toBeNull();
    expect((await apiJob(page, saved.id)).summary).toBe(FAKE_AI_SUMMARY);
    await expect(page.locator("#logBody")).toContainText("AI score");
  });

  test("Scrape & Log refreshes an existing link-only card", async ({ page, store }) => {
    await store.makeLinkOnly(PENDING_ID);
    const url = (await store.trackerJob(PENDING_ID))!.job.link;
    await page.goto("/manual-apply");
    await page.fill("#urlBox", url);
    await page.click("#submitBtn");
    await expect(page.locator("#statusBanner")).toContainText("1 saved", SCRAPE_TIMEOUT);
    expect((await store.trackerJob(PENDING_ID))?.job.title).toBe("E2E Fetched Backend Engineer");
    expect(await store.trackerJobCount(), "refreshes the card, never a second one").toBe(3);
  });

  test("Scrape & Log failure keeps a link-only card, AI pending", async ({ page, store }) => {
    await page.goto("/manual-apply");
    await page.fill("#urlBox", "https://jobs.example.com/scrape-fails/42");
    await page.click("#submitBtn");
    await expect(page.locator("#statusBanner")).toContainText("1 saved", SCRAPE_TIMEOUT);
    await expect(page.locator("#logBody")).toContainText("E2E fake scrape failure");
    await expect(page.locator("#statusBanner")).toContainText("1 still AI pending");
    await expect(page.locator("#logBody")).not.toContainText("no scrape, no AI");
    expect(await store.trackerJobCount(), "the link is still saved, AI pending").toBe(4);
  });

  test("Scrape & Log failure on a scored card is not AI pending", async ({ page, store }) => {
    // An existing card with an AI result but no JD: the re-scrape fails, the score stays
    const url = "https://jobs.example.com/scrape-fails/9";
    const lookup = await page.request.post("/api/manual-apply/lookup", { data: { url } });
    const looked = (await lookup.json()).results[0] as { source: string; job_id: string };
    await store.makeLinkOnly(PENDING_ID, url);
    await store.setJobFields(PENDING_ID, { analysisState: "done", source: looked.source, externalId: looked.job_id });
    expect((await apiJob(page, PENDING_ID)).match_score, "fixture card is scored").not.toBeNull();
    await page.goto("/manual-apply");
    await page.fill("#urlBox", url);
    await page.click("#submitBtn");
    await expect(page.locator("#logBody")).toContainText("E2E fake scrape failure", SCRAPE_TIMEOUT);
    await expect(page.locator("#statusBanner")).toContainText("1 URL(s) failed");
    await expect(page.locator("#statusBanner")).not.toContainText("AI pending");
  });

  test("Scrape & Log without a title still runs AI", async ({ page }) => {
    // A generic job site: the scrape finds a JD but no title, so the card keeps its link-only title
    await page.goto("/manual-apply");
    await page.fill("#urlBox", "https://jobs.example.com/no-title/77");
    await page.click("#submitBtn");
    await expect(page.locator("#statusBanner")).toContainText("1 saved", SCRAPE_TIMEOUT);
    await expect(page.locator("#logBody")).toContainText("AI score");
    await expect(page.locator("#statusBanner")).not.toContainText("AI pending");
  });

  test("Scrape & Log with a short JD names the reason", async ({ page }) => {
    await page.goto("/manual-apply");
    await page.fill("#urlBox", "https://jobs.example.com/short-jd/78");
    await page.click("#submitBtn");
    await expect(page.locator("#statusBanner")).toContainText("1 still AI pending", SCRAPE_TIMEOUT);
    await expect(page.locator("#logBody")).toContainText("too short");
    await expect(page.locator("#logBody")).not.toContainText("Run Fetch details on your computer first");
  });

  test("Save Link Only as Applied keeps the date and location", async ({ page, store }) => {
    await page.goto("/manual-apply");
    await page.selectOption("#jobStatus", "applied");
    await expect(page.locator("#appliedDateGroup")).toBeVisible();
    await page.fill("#appliedDate", "2026-03-10");
    await page.fill("#urlBox", "https://www.linkedin.com/jobs/view/4400000003/");
    await page.fill("#jobTitle", "Data Engineer");
    await page.fill("#jobCompany", "Wayne Enterprises");
    await page.fill("#jobLocation", "Leipzig, Germany");
    await page.click("#linkOnlyBtn");
    await waitFor(() => store.trackerJobByExternalId("4400000003"), "applied link-only job saved");
    const saved = (await store.trackerJobByExternalId("4400000003"))!;
    expect(saved.status).toBe("applied");
    expect(saved.job.location).toBe("Leipzig, Germany");
    expect(String((await apiJob(page, saved.id)).applied_at ?? "")).toMatch(/^2026-03-10/);
  });

  test("Save Link Only with two URLs", async ({ page, store }) => {
    await page.goto("/manual-apply");
    await page.fill(
      "#urlBox",
      "https://www.linkedin.com/jobs/view/4400000004/\nhttps://www.linkedin.com/jobs/view/4400000005/",
    );
    await page.click("#linkOnlyBtn");
    await expect(page.locator("#logCounter")).toHaveText("2 saved, 0 skipped, 0 failed");
    expect(await store.trackerJobByExternalId("4400000004")).not.toBeNull();
    expect(await store.trackerJobByExternalId("4400000005")).not.toBeNull();
  });

  test("skips a URL already on the Tracker", async ({ page, store }) => {
    await page.goto("/manual-apply");
    await page.fill("#urlBox", "https://www.linkedin.com/jobs/view/4100000001/");
    await expect(page.getByText("Already on Tracker").first()).toBeVisible();
    await page.click("#linkOnlyBtn");
    expect(await store.trackerJobCount(), "existing Tracker cards must not duplicate").toBe(3);
  });

  test("agent API requires the token and saves", async ({ page, store }) => {
    const url = "https://www.linkedin.com/jobs/view/4500000001/";
    const bad = await page.request.post("/api/agent/jobs", {
      data: { jobs: [url] }, headers: { Authorization: "Bearer nope" },
    });
    expect(bad.status()).toBe(401);
    const ok = await page.request.post("/api/agent/jobs", {
      data: { jobs: [{ url, title: "ML Engineer", reason: "fits" }] }, headers: agentHeaders,
    });
    expect(ok.status(), await ok.text()).toBe(200);
    expect((await ok.json()).saved).toBe(1);
    expect(await store.trackerJobByExternalId("4500000001")).not.toBeNull();
  });

  test("agent API tech stack shows on the card and is not overwritten", async ({ page, store }) => {
    const url = "https://www.linkedin.com/jobs/view/4500000002/";
    const first = {
      url, title: "Frontend Engineer", company: "Acme",
      tech_stack: { frontend: ["React", "Next.js"], backend: "Node.js, Java" },
    };
    const ok = await page.request.post("/api/agent/jobs", { data: { jobs: [first] }, headers: agentHeaders });
    expect(ok.status(), await ok.text()).toBe(200);
    await waitFor(() => store.trackerJobByExternalId("4500000002"), "agent job saved");
    const saved = (await store.trackerJobByExternalId("4500000002"))!;
    const stack = { frontend: ["React", "Next.js"], backend: ["Node.js", "Java"] };
    expect((await apiJob(page, saved.id)).tech_stack).toEqual(stack);

    const again = { ...first, tech_stack: { frontend: ["Vue"], backend: ["Go"] } };
    const second = await page.request.post("/api/agent/jobs", { data: { jobs: [again] }, headers: agentHeaders });
    expect(second.status(), await second.text()).toBe(200);
    expect((await apiJob(page, saved.id)).tech_stack).toEqual(stack);

    await page.goto("/");
    await expect(page.locator(`#card-${saved.id} .row-sub .row-stack`)).toHaveText("React · Next.js · Node.js · Java");
  });
});
