import { describe, expect, it } from "vitest";
import { formatRunCounts, parseRunSummary, scrapeDoneMessage } from "../src/scrape-summary.js";
import { formatJobBlock } from "../src/digest.js";

describe("parseRunSummary", () => {
  it("takes the last RUN_SUMMARY line", () => {
    const out = 'Job 1: x\nRUN_SUMMARY {"cards": 1}\nmore\nRUN_SUMMARY {"cards": 184, "saved": 1}\n';
    expect(parseRunSummary(out)).toEqual({ cards: 184, saved: 1 });
  });
  it("is null without a line or with bad JSON", () => {
    expect(parseRunSummary("Done. Saved 1 new Indeed jobs")).toBeNull();
    expect(parseRunSummary("RUN_SUMMARY {oops")).toBeNull();
    expect(parseRunSummary("RUN_SUMMARY [1,2]")).toBeNull();
  });
  it("drops non-numeric values", () => {
    expect(parseRunSummary('RUN_SUMMARY {"cards": 3, "x": "y"}')).toEqual({ cards: 3 });
  });
});

describe("scrapeDoneMessage", () => {
  const counts = {
    cards: 184, title_excluded: 104, ai_unrelated: 31, already_stored: 8, clicked: 41,
    non_english: 24, detail_timeout: 3, saved: 1, unreliable_id: 2,
  };
  it("lists the numbers under the done line", () => {
    expect(scrapeDoneMessage("Indeed", 0, counts)).toBe([
      "🔍 Indeed scrape done — matching started.",
      "📥 184 cards read",
      "⏭ Skipped: 104 title excluded · 31 AI: unrelated title · 8 already stored · 2 card not loaded",
      "🔎 41 opened: 1 saved · 24 non-English JD · 3 detail timeout → Timeouts",
    ].join("\n"));
  });
  it("keeps the old one-liner without counts", () => {
    expect(scrapeDoneMessage("LinkedIn", 2, null)).toBe("⚠️ LinkedIn scrape failed (exit 2) — matching saved jobs anyway.");
  });
  it("handles an empty run", () => {
    expect(formatRunCounts({})).toEqual(["📥 0 cards read", "🔎 0 opened"]);
  });
});

describe("digest card company line", () => {
  const job = {
    title: "Senior Frontend Developer", location: "Düsseldorf", match_score: 8.4, source: "linkedin",
    link: "", job_id: "1", company: "Douglas", status: "applied", special_match: false,
  };
  it("shows the company on LinkedIn / Indeed cards", () => {
    expect(formatJobBlock(1, job)).toContain("\n🏢 Douglas\n");
    expect(formatJobBlock(1, { ...job, source: "indeed" })).toContain("\n🏢 Douglas\n");
  });
  it("omits the line when the company is blank", () => {
    expect(formatJobBlock(1, { ...job, company: "  " })).not.toContain("🏢");
  });
});
