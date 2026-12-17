/**
 * UI chrome check: layout and overlay contracts on phone and desktop, not
 * database writes (those are in ../tests). Filters, job details, Log Job
 * selects and sibling pages must stay on screen and close the way a person
 * expects. Picking a filter that searches dismisses the pop; Custom Time /
 * Custom Score keep it open, and their fields stay inside the panel.
 *
 * Every check is a soft assertion, so one run lists every broken contract.
 * Screenshots for a human look go to UI_CHECK_OUT (default: <tmp>/job-ui-chrome).
 *
 *   ./scripts/check_ui.sh     boots Next.js on tracker_test, then runs this project
 */
import { mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Page } from "@playwright/test";
import { expect, test } from "../support/fixtures";
import {
  cardsFace, detailsTrack, metrics, navTargets, PHONE_CTRL_H, phoneSelectProblems, statusOutlined, summaryUnclamped,
} from "./metrics";

const OUT = process.env.UI_CHECK_OUT || join(tmpdir(), "job-ui-chrome");
mkdirSync(OUT, { recursive: true });

/** One named layout contract. Soft: the run goes on and reports every failure at the end. */
function check(name: string, ok: unknown, detail: unknown = "") {
  const why = typeof detail === "string" ? detail : JSON.stringify(detail);
  expect.soft(Boolean(ok), `${name}${why ? `  ${why}` : ""}`).toBe(true);
}

const shot = (page: Page, name: string) => page.screenshot({ path: join(OUT, name), fullPage: false });

async function waitCards(page: Page) {
  await page.locator(".card-row").first().waitFor({ state: "visible" });
  await page.waitForTimeout(200);
}

async function openFilters(page: Page) {
  await page.click("#filterBtn");
  await page.waitForTimeout(200);
}

async function tapScrimTop(page: Page, scrimId: string) {
  const scrim = page.locator(`#${scrimId}`);
  await scrim.waitFor({ state: "visible" });
  await scrim.click({ position: { x: 16, y: 12 }, force: true });
  await page.waitForTimeout(200);
}

const sameTab = (nav: Record<string, string>, ...paths: string[]) => paths.every((p) => nav[p] === "");

/** A searching select applies and dismisses the pop; Custom Time keeps it open. */
async function checkFilterSelectCloses(page: Page, prefix: string) {
  await openFilters(page);
  await page.selectOption("#sourceFilter", "linkedin");
  await page.waitForTimeout(150);
  let m = await metrics(page);
  check(`${prefix} filters: selecting a filter closes the pop`, m.popHidden, `hidden=${m.popHidden}`);
  check(`${prefix} filters: count label`, m.filterBtn.trim() === "Filters (1)", `text=${m.filterBtn}`);

  await openFilters(page);
  await page.selectOption("#timePreset", "custom");
  await page.waitForTimeout(150);
  m = await metrics(page);
  await shot(page, `${prefix.toLowerCase().replace(/ /g, "-")}-filters-custom-date.png`);
  check(`${prefix} filters: Custom Time keeps the pop open`, !m.popHidden && !m.customDateHidden,
    `hidden=${m.popHidden} dateHidden=${m.customDateHidden}`);
  check(`${prefix} filters: custom date stays in viewport`, m.popInView, { box: m.popBox });
  check(`${prefix} filters: custom date stays inside the panel`, m.customDateInPop === true,
    { inPop: m.customDateInPop, box: m.popBox });
}

/** Tap a status chip, see it activate, go back to Active. */
async function checkChip(page: Page, prefix: string, status: string, label: string) {
  const chip = page.locator(`.stat-chip[data-status="${status}"]`);
  check(`${prefix}: ${label} chip is visible`, await chip.isVisible());
  await chip.click();
  await page.waitForTimeout(150);
  const cls = (await chip.getAttribute("class")) || "";
  check(`${prefix}: ${label} chip activates on tap`, cls.includes("active"), `class=${cls}`);
  await page.locator('.stat-chip[data-status="active"]').click();
  await waitCards(page);
}

async function checkFunnelRail(page: Page, prefix: string, expectH: number) {
  await page.click("#tabOverview");
  await page.waitForTimeout(250);
  const h = await page.locator("#railBar").evaluate((el) => Math.round(el.getBoundingClientRect().height));
  check(`${prefix}: pipeline rail height`, Math.abs(h - expectH) <= 2, `h=${h} want ${expectH}`);
  check(`${prefix}: offer slot is in the pipeline rail`, (await page.locator("#f-offer").count()) === 1);
  check(`${prefix}: got-interview slot is in the pipeline rail`, (await page.locator("#f-interview").count()) === 1);
  check(`${prefix}: application flow board is on Overview`, await page.locator("#flowSection").isVisible());
  check(`${prefix}: weekly applications board is on Overview`, await page.locator("#weeklySection").isVisible());
  check(`${prefix}: Jobs status chips are hidden on Overview`, !(await page.locator("#statsBar").isVisible()));
  check(`${prefix}: Active chip is not on Overview`,
    !(await page.locator('.stat-chip[data-status="active"]').isVisible()));
  const pct = (seg: string) => `#railBar .seg-${seg} > .seg-label .funnel-pct`;
  await page.waitForFunction(
    ([a, b]) => [a, b].every((sel) => (document.querySelector(sel!)?.textContent ?? "").includes("of applied")),
    [pct("interview"), pct("offer")],
    { timeout: 8000 },
  );
  for (const [seg, label] of [["interview", "Got interview"], ["offer", "Offer"]] as const) {
    const text = await page.locator(pct(seg)).textContent() ?? "";
    check(`${prefix}: ${label} rate is of applied`, text.includes("of applied") && !text.includes("of opened"),
      `text=${text}`);
  }
  await shot(page, `${prefix.split(" ")[0]}-overview.png`);
  await page.click("#tabJobs");
  await page.waitForTimeout(150);
  check(`${prefix}: Jobs status chips return after leaving Overview`, await page.locator("#statsBar").isVisible());
  check(`${prefix}: Active chip returns on Jobs`, await page.locator('.stat-chip[data-status="active"]').isVisible());
}

async function checkCompanySearchChips(page: Page, label: string) {
  await page.goto("/?company=Acme");
  await waitCards(page);
  let info = (await metrics(page)).companyChips;
  await shot(page, `${label.split(" ")[0]}-company-search.png`);
  check(`${label} search: company filter is a chip inside the search box`,
    info.inSearch && info.count === 1 && !info.toolbarOld, info);
  await page.locator(".search-chip button").click();
  await page.waitForTimeout(250);
  info = (await metrics(page)).companyChips;
  check(`${label} search: chip × removes that company`, info.count === 0, info);
}

test.use({ reducedMotion: "reduce", actionTimeout: 12_000 });
// Overview charts animate on first paint; reduced motion freezes them so
// screenshots and height checks see the finished layout.

test.describe("phone", () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

  test("phone layout contracts", async ({ page }) => {
    await test.step("Tracker list and filters", async () => {
      await page.goto("/");
      await waitCards(page);
      const nav = await navTargets(page);
      check("phone tracker nav: sibling pages open in a new tab",
        nav["/manual-apply"] === "_blank" && nav["/timeouts"] === "_blank"
        && nav["/unmatched"] === "_blank" && nav["/"] === "", nav);

      await openFilters(page);
      let m = await metrics(page);
      await shot(page, "phone-filters.png");
      check("phone filters: sheet in viewport", m.popInView && m.popPos === "fixed", { pos: m.popPos, box: m.popBox });
      check("phone filters: no horizontal page overflow", m.scrollW <= m.clientW + 2,
        `scrollW=${m.scrollW} clientW=${m.clientW}`);
      check("phone filters: scrim + scroll lock", m.lock && !m.filterScrimHidden,
        `lock=${m.lock} scrimHidden=${m.filterScrimHidden}`);

      await page.keyboard.press("Escape");
      await page.waitForTimeout(200);
      await checkFilterSelectCloses(page, "phone");

      await page.keyboard.press("Escape");
      await page.waitForTimeout(200);
      m = await metrics(page);
      check("phone filters: Escape closes", m.popHidden && !m.lock, `hidden=${m.popHidden} lock=${m.lock}`);

      await openFilters(page);
      await tapScrimTop(page, "filterScrim");
      m = await metrics(page);
      check("phone filters: tap scrim closes", m.popHidden && !m.lock, `hidden=${m.popHidden} lock=${m.lock}`);

      await shot(page, "phone-list.png");
      check("phone list: score ring before title", m.listRingBeforeTitle);
      check("phone list: status pill is outlined", statusOutlined(m.statusOutline), m.statusOutline ?? "");
      await checkChip(page, "phone list", "got_interview", "Got interview");
      await checkChip(page, "phone list", "screening", "Screening");
      await checkChip(page, "phone list", "interview_cancelled", "Cancelled");
      await checkFunnelRail(page, "phone overview", 14);
    });

    await test.step("details sheet", async () => {
      await page.click(".card-row");
      await page.waitForTimeout(350);
      const m = await metrics(page);
      await shot(page, "phone-details.png");
      check("phone details: sheet in viewport", m.expanded && m.bodyInView, `expanded=${m.expanded} in=${m.bodyInView}`);
      check("phone details: scrim + scroll lock", m.lock && !m.panelScrimHidden,
        `lock=${m.lock} scrimHidden=${m.panelScrimHidden}`);
      // Filters over the details sheet: closing Filters must not unlock the page
      await page.evaluate(() => document.getElementById("filterBtn")?.click());
      await page.waitForTimeout(150);
      await page.keyboard.press("Escape");
      await page.waitForTimeout(150);
      const stacked = await metrics(page);
      check("phone details: page stays locked after Filters closes over it",
        stacked.popHidden && stacked.lock && stacked.expanded,
        `popHidden=${stacked.popHidden} lock=${stacked.lock} expanded=${stacked.expanded}`);
      check("phone details: mask band above the sheet", ![null, "0px", "auto"].includes(m.bodyTop), `top=${m.bodyTop}`);
      check("phone details: no country pill under the title", m.countryInBody === 0, `count=${m.countryInBody}`);
      check("phone details: score ring lives in AI match, not the title row",
        m.headerScore === 0 && m.localScore === 1, `header=${m.headerScore} local=${m.localScore}`);
      check("phone details: AI summary is not ellipsis-clamped", summaryUnclamped(m.summaryClamp), m.summaryClamp ?? "");
      const order = m.panelOrder;
      check("phone details: AI match before original description",
        order.includes("ai-local") && order.includes("job-description")
        && order.indexOf("ai-local") < order.indexOf("job-description"), { order });
      const ap = m.applicantInProgress;
      check("phone details: LinkedIn applicant # sits above notes in progress",
        ap?.inPanel && ap.apBeforeNotes && !ap.inTrack, ap ?? "");
      check("phone details: applicant # input uses --phone-ctrl-h",
        m.applicantPosInput?.h === PHONE_CTRL_H, m.applicantPosInput ?? "");
      check("phone details: replace-link input uses --phone-ctrl-h",
        m.replaceLinkInput?.h === PHONE_CTRL_H, m.replaceLinkInput ?? "");
      await page.locator(".card.expanded .ai-local").scrollIntoViewIfNeeded();
      await page.waitForTimeout(150);
      await shot(page, "phone-details-ai.png");

      await tapScrimTop(page, "panelScrim");
      const closed = await metrics(page);
      check("phone details: tap scrim closes", !closed.expanded && !closed.lock,
        `expanded=${closed.expanded} lock=${closed.lock}`);
    });

    await test.step("batch bar and company chip", async () => {
      await page.click("#selectModeBtn");
      await page.waitForTimeout(200);
      const m = await metrics(page);
      await shot(page, "phone-batch.png");
      check("phone batch bar: on screen", m.batchVisible && m.batchInView,
        `visible=${m.batchVisible} in=${m.batchInView}`);
      await page.click("#selectModeBtn");
      await checkCompanySearchChips(page, "phone");
    });

    await test.step("Log Job", async () => {
      await page.goto("/manual-apply");
      await page.locator("#jobStatus").waitFor({ state: "visible" });
      const nav = await navTargets(page);
      check("phone Log Job nav: sibling pages stay in this tab", sameTab(nav, "/timeouts", "/unmatched", "/"), nav);
      const m = await metrics(page);
      await shot(page, "phone-log-job.png");
      const status = phoneSelectProblems(m.jobStatus);
      check("phone Log Job: Status select recipe", !status, status);
      const rec = phoneSelectProblems(m.recommendedBy);
      check("phone Log Job: Recommended by select recipe", !rec, rec);
    });

    await test.step("Unmatched", async () => {
      await page.goto("/unmatched");
      await waitCards(page);
      const nav = await navTargets(page);
      check("phone unmatched nav: sibling pages stay in this tab", sameTab(nav, "/manual-apply", "/timeouts", "/"), nav);
      let m = await metrics(page);
      await shot(page, "phone-unmatched-list.png");
      check("phone Unmatched list: score ring before title", m.listRingBeforeTitle);
      await openFilters(page);
      await page.selectOption("#sourceFilter", "indeed");
      await page.waitForTimeout(150);
      m = await metrics(page);
      check("phone Unmatched filters: selecting a filter closes the pop", m.popHidden, `hidden=${m.popHidden}`);

      await openFilters(page);
      await page.selectOption("#timePreset", "custom");
      await page.waitForTimeout(150);
      m = await metrics(page);
      await shot(page, "phone-unmatched-filters-custom-date.png");
      check("phone Unmatched filters: Custom Time keeps the pop open", !m.popHidden && !m.customDateHidden,
        `hidden=${m.popHidden} dateHidden=${m.customDateHidden}`);
      check("phone Unmatched filters: custom date stays inside the panel", m.customDateInPop === true,
        { inPop: m.customDateInPop, box: m.popBox });

      await page.selectOption("#scorePreset", "custom");
      await page.waitForTimeout(150);
      m = await metrics(page);
      await shot(page, "phone-unmatched-filters.png");
      check("phone Unmatched filters: sheet in viewport",
        m.popInView && m.popPos === "fixed" && !m.customScoreHidden,
        `in=${m.popInView} pos=${m.popPos} scoreHidden=${m.customScoreHidden}`);
      check("phone Unmatched filters: custom score stays inside the panel", m.customScoreInPop === true,
        { inPop: m.customScoreInPop, box: m.popBox });
      check("phone Unmatched filters: lock + scrim", m.lock && !m.filterScrimHidden,
        `lock=${m.lock} scrimHidden=${m.filterScrimHidden}`);
      await tapScrimTop(page, "filterScrim");
    });

    await test.step("Timeouts", async () => {
      await page.goto("/timeouts");
      await page.locator(".toolbar select").first().waitFor({ state: "visible" });
      const nav = await navTargets(page);
      check("phone timeouts nav: sibling pages stay in this tab", sameTab(nav, "/manual-apply", "/unmatched", "/"), nav);
      const m = await metrics(page);
      await shot(page, "phone-timeouts.png");
      const why = phoneSelectProblems(m.timeoutsSelect);
      check("phone Timeouts: toolbar select recipe", !why, why);
    });
  });
});

test.describe("desktop", () => {
  test.use({ viewport: { width: 1280, height: 800 } });

  test("desktop layout contracts", async ({ page }) => {
    await test.step("Tracker list and filters", async () => {
      await page.goto("/");
      await waitCards(page);
      const nav = await navTargets(page);
      check("desktop tracker nav: sibling pages open in a new tab",
        nav["/manual-apply"] === "_blank" && nav["/timeouts"] === "_blank"
        && nav["/unmatched"] === "_blank" && nav["/"] === "", nav);

      await openFilters(page);
      let m = await metrics(page);
      await shot(page, "desktop-filters.png");
      check("desktop filters: dropdown (not a sheet)",
        m.popPos === "absolute" && m.popInView && m.filterScrimHidden && !m.lock,
        `pos=${m.popPos} scrimHidden=${m.filterScrimHidden} lock=${m.lock}`);

      await page.locator(".brand").click();
      await waitCards(page);
      m = await metrics(page);
      check("desktop filters: click outside closes", m.popHidden, `hidden=${m.popHidden}`);

      await checkFilterSelectCloses(page, "desktop");
      await page.locator(".brand").click();
      await waitCards(page);

      m = await metrics(page);
      await shot(page, "desktop-list.png");
      check("desktop list: score ring before title", m.listRingBeforeTitle);
      check("desktop list: status pill is outlined", statusOutlined(m.statusOutline), m.statusOutline ?? "");
      await checkChip(page, "desktop list", "got_interview", "Got interview");
      await checkChip(page, "desktop list", "screening", "Screening");
      await checkChip(page, "desktop list", "interview_cancelled", "Cancelled");
      await checkFunnelRail(page, "desktop overview", 92);
    });

    await test.step("details drawer and timeline modal", async () => {
      await page.click(".card-row");
      await page.waitForTimeout(350);
      let m = await metrics(page);
      await shot(page, "desktop-details.png");
      const tags = await detailsTrack(page);
      await page.waitForTimeout(150);
      await shot(page, "desktop-fit-tags.png");
      check("desktop details: fit tags (green stack, red gap, business) above the JD",
        tags.ok === 2 && tags.gap === 1 && tags.biz === 3 && tags.beforeDesc, tags);
      check("desktop details: replace link sits after highlights, before Delete",
        tags.highlightsIdx >= 0 && tags.highlightsIdx < tags.replaceIdx && tags.replaceIdx < tags.dangerIdx, tags);
      check("desktop details: side drawer, no mask, page unlocked",
        m.expanded && m.bodyTop === "0px" && m.panelScrimHidden && !m.lock,
        `top=${m.bodyTop} scrimHidden=${m.panelScrimHidden} lock=${m.lock}`);
      check("desktop details: score ring lives in AI match, not the title row",
        m.headerScore === 0 && m.localScore === 1, `header=${m.headerScore} local=${m.localScore}`);
      check("desktop details: AI summary is not ellipsis-clamped", summaryUnclamped(m.summaryClamp), m.summaryClamp ?? "");
      // Not applied: AI match → Apply row → progress; applied: progress → View posting row → AI
      const order = m.panelOrder;
      const want = [...(m.panelApplied
        ? ["progress-panel", "card-actions-row", "ai-local"]
        : ["ai-local", "card-actions-row", "progress-panel"]), "job-description"];
      const idx = want.map((k) => order.indexOf(k));
      check("desktop details: AI first before applying, progress first after, description last",
        idx.every((i) => i >= 0) && idx.every((i, n) => n === 0 || i > idx[n - 1]!),
        { applied: m.panelApplied, order });
      const ap = m.applicantInProgress;
      check("desktop details: LinkedIn applicant # sits above notes in progress",
        ap?.inPanel && ap.apBeforeNotes && !ap.inTrack, ap ?? "");
      await page.locator(".card.expanded .ai-local").scrollIntoViewIfNeeded();
      await page.waitForTimeout(150);
      await shot(page, "desktop-details-ai.png");

      await page.getByRole("button", { name: "+ Applied" }).click();
      await page.locator(".tl-modal-backdrop").waitFor({ state: "visible" });
      m = await metrics(page);
      await shot(page, "desktop-timeline-modal.png");
      const tlZ = Number.parseInt(m.tlZ ?? "0", 10) || 0;
      const bodyZ = Number.parseInt(m.bodyZ ?? "0", 10) || 0;
      check("desktop timeline modal sits above the drawer", m.tlVisible && tlZ > bodyZ, `tlZ=${m.tlZ} bodyZ=${m.bodyZ}`);
      await page.click(".tl-modal .tl-cancel");

      await checkCompanySearchChips(page, "desktop");
    });

    await test.step("Cards board", async () => {
      const closer = page.locator(".card.expanded .panel-close");
      if (await closer.count()) await closer.click();
      await page.waitForTimeout(200);
      await page.getByRole("button", { name: "Cards" }).click();
      await page.waitForTimeout(250);
      await shot(page, "desktop-cards.png");
      let face = await cardsFace(page);
      check("desktop cards: collapsed to score, title, company, location",
        face.hasCard && face.rowRing && face.title && face.company && face.locInSub && !face.locInMeta
        && !face.expanded && !face.apply, face);
      check("desktop cards: title reads as a headline", (face.titleSize ?? 0) >= 22, `size=${face.titleSize}`);
      const height = (sel: string) => page.evaluate((s) => document.querySelector(s)!.getBoundingClientRect().height, sel);
      const beforeH = await height(".job-grid.layout-cards .card");
      await page.locator(".job-grid.layout-cards .card-row").first().click();
      await page.waitForTimeout(250);
      await shot(page, "desktop-cards-expanded.png");
      face = await cardsFace(page);
      const afterH = await height(".job-grid.layout-cards .card.expanded");
      check("desktop cards: click opens a side sheet",
        face.expanded && face.drawer && face.bodyTop === "0px" && face.closer && face.rowVisible, face);
      check("desktop cards: board card stays short", face.drawer && afterH < beforeH + 48,
        `before=${beforeH} after=${afterH}`);
      const m = await metrics(page);
      check("desktop cards: sheet score lives in AI match, not the title row",
        m.headerScore === 0 && m.localScore === 1, `header=${m.headerScore} local=${m.localScore}`);
      await page.locator(".job-grid.layout-cards .card.expanded .panel-close").click();
      await page.waitForTimeout(200);
      face = await cardsFace(page);
      check("desktop cards: Close returns to the board", !face.expanded && face.rowVisible && !face.apply, face);
    });

    await test.step("Unmatched in a new tab", async () => {
      const trackerUrl = page.url();
      const [um] = await Promise.all([
        page.waitForEvent("popup"),
        page.locator('.nav a[href="/unmatched"]').click(),
      ]);
      await um.waitForURL("**/unmatched");
      await waitCards(um);
      check("desktop tracker nav: Unmatched opens a new tab",
        um.url().includes("/unmatched") && page.url() === trackerUrl, `tracker=${page.url()} unmatched=${um.url()}`);
      const nav = await navTargets(um);
      check("desktop unmatched nav: sibling pages stay in this tab", sameTab(nav, "/manual-apply", "/timeouts", "/"), nav);
      await um.getByRole("button", { name: "Cards" }).click();
      await um.waitForTimeout(250);
      await shot(um, "desktop-unmatched-cards.png");
      let face = await cardsFace(um);
      check("desktop unmatched cards: collapsed to score, title, company, location",
        face.hasCard && face.rowRing && face.title && face.company && face.locInSub && !face.locInMeta
        && !face.expanded && !face.extra, face);
      const height = (sel: string) => um.evaluate((s) => document.querySelector(s)!.getBoundingClientRect().height, sel);
      const beforeH = await height(".job-grid.layout-cards .card");
      await um.locator(".job-grid.layout-cards .card-row").first().click();
      await um.waitForTimeout(250);
      await shot(um, "desktop-unmatched-cards-expanded.png");
      face = await cardsFace(um);
      const afterH = await height(".job-grid.layout-cards .card.expanded");
      check("desktop unmatched cards: click opens a side sheet",
        face.expanded && face.drawer && face.bodyTop === "0px" && face.closer && face.rowVisible, face);
      check("desktop unmatched cards: board card stays short", face.drawer && afterH < beforeH + 48,
        `before=${beforeH} after=${afterH}`);
      await um.locator(".job-grid.layout-cards .card.expanded .panel-close").click();
      await um.waitForTimeout(200);
      face = await cardsFace(um);
      check("desktop unmatched cards: Close returns to the board", !face.expanded && face.rowVisible, face);
      await um.close();
    });
  });

  // The check server does not run with TRACKER_DEMO=1, so put the demo shell on the page by hand.
  test("demo shell keeps the desktop sidebar pinned", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto("/");
    await waitCards(page);
    await page.evaluate(() => {
      document.body.dataset.demo = "1";
      const banner = document.createElement("div");
      banner.className = "demo-banner";
      banner.textContent = "Public demo";
      document.body.prepend(banner);
      document.querySelector<HTMLElement>(".main")!.style.minHeight = "3000px";
      window.scrollTo(0, 1200);
    });
    await page.waitForTimeout(200);
    const side = await page.locator(".side").evaluate((el) => {
      const r = el.getBoundingClientRect();
      return { scrollY: window.scrollY, top: Math.round(r.top), height: Math.round(r.height) };
    });
    await shot(page, "desktop-demo-scrolled.png");
    check("demo: page scrolled", side.scrollY === 1200, side);
    check("demo: sidebar stays at the top, one screen tall", side.top === 0 && side.height === 800, side);
  });
});
