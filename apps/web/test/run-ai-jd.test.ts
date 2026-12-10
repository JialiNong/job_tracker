import { describe, expect, it } from "vitest";
import { NEEDS_LOCAL_SCRAPE, storedJdBlocker } from "@/server/run-ai";

const LONG_JD = `Acme Robotics is hiring a TypeScript Engineer to build our fleet dashboard. ${"You will ship Node.js services and React screens with a small team. ".repeat(8)}`;
const base = {
  title: "TypeScript Engineer", company: "Acme Robotics", description: LONG_JD, manualFields: [] as string[],
  detailsFetchedAt: new Date("2026-12-01T10:00:00Z") as Date | null, linkReplacedAt: null as Date | null,
};

describe("storedJdBlocker", () => {
  it("passes a complete scraped JD", () => {
    expect(storedJdBlocker(base)).toBeNull();
  });

  it("asks for a scrape when there is no description", () => {
    expect(storedJdBlocker({ ...base, description: "  ", detailsFetchedAt: null })).toEqual({ error: NEEDS_LOCAL_SCRAPE, needsScrape: true });
  });

  it("lets a fetched JD under a link-only title run (the title is inferred)", () => {
    expect(storedJdBlocker({ ...base, title: "(Link only) boringremote.com" })).toBeNull();
  });

  it("still blocks a link-only card that was never fetched or pasted", () => {
    expect(storedJdBlocker({ ...base, title: "(Link only) x", detailsFetchedAt: null })?.needsScrape).toBe(true);
  });

  it("names the quality reason instead of asking for another fetch", () => {
    const out = storedJdBlocker({ ...base, description: "Short TypeScript Engineer role at Acme Robotics, remote." });
    expect(out?.needsScrape).toBe(false);
    expect(out?.error).toMatch(/too short/i);
    expect(out?.error).not.toBe(NEEDS_LOCAL_SCRAPE);
  });

  it("trusts a pasted JD unless it is nearly empty", () => {
    const short = "Short TypeScript Engineer role at Acme Robotics, remote, Node.js.";
    expect(storedJdBlocker({ ...base, description: short, manualFields: ["description"] })).toBeNull();
    expect(storedJdBlocker({ ...base, description: "tiny", manualFields: ["description"] })?.error).toMatch(/too-short/i);
  });

  it("lets a pasted JD under a link-only title run without a fetch", () => {
    expect(storedJdBlocker({ ...base, title: "(Link only) x", detailsFetchedAt: null, manualFields: ["description"] })).toBeNull();
  });

  it("asks for a refetch after the link was replaced", () => {
    const out = storedJdBlocker({ ...base, linkReplacedAt: new Date("2026-12-02T10:00:00Z") });
    expect(out?.needsScrape).toBe(true);
    expect(out?.error).toMatch(/replaced/);
  });
});
