/**
 * Pure unit tests for the ATS discovery logic (no DB, no network):
 * fetchBoard / fetchJson are injected fakes.
 */
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  SKIP_TRACKER_COMPANY,
  bestHits,
  boardName,
  countGermanyOrRemote,
  discover,
  namesMatch,
  probeBoard,
  probeKnownBoards,
  revalidateBoards,
  slugCandidates,
  trackerCompanyNames,
  writeWatchlist,
  type AtsHit,
  type FetchBoard,
} from "../src/discover-ats.js";
import type { SourceJob } from "../src/sources/types.js";

const job = (location: string): SourceJob => ({
  source: "ats",
  jobId: `ats:test:${location}`,
  title: "Frontend Engineer",
  company: "Acme",
  location,
  link: "https://example.com/jobs/1",
});

const board =
  (locations: string[]): FetchBoard =>
  async () =>
    locations.map(job);

const hit = (over: Partial<AtsHit> = {}): AtsHit => ({
  company: "Acme",
  provider: "greenhouse",
  slug: "acme",
  openRoles: 3,
  germanyOrRemoteRoles: 2,
  boardName: "Acme",
  ...over,
});

describe("slugCandidates", () => {
  it("guesses joined, hyphenated, first-word (≥4 chars), and raw alphanumeric", () => {
    expect(slugCandidates("Buying Labs GmbH")).toEqual(["buyinglabs", "buying-labs", "buying", "buyinglabsgmbh"]);
  });
  it("dedupes a single-word name and expands umlauts", () => {
    expect(slugCandidates("n8n")).toEqual(["n8n"]);
    expect(slugCandidates("Müller")).toEqual(["mueller", "mller"]); // raw slug keeps no umlaut expansion, like Python
  });
  it("skips a short first word and slugs under 2 chars", () => {
    expect(slugCandidates("AB CD")).toEqual(["abcd", "ab-cd"]);
    expect(slugCandidates("A")).toEqual([]);
  });
});

describe("namesMatch", () => {
  it("matches on substring either way, ignoring legal suffixes", () => {
    expect(namesMatch("Acme GmbH", "Acme")).toBe(true);
    expect(namesMatch("Acme", "Acme Corp")).toBe(true);
  });
  it("rejects the Scalable collision: reported name belongs to another company", () => {
    expect(namesMatch("The Scalable Company", "Scalable Capital")).toBe(false);
  });
});

describe("boardName", () => {
  it("reads the reported name for Greenhouse / Workable / Recruitee", async () => {
    const fetchJson = async (url: string) => {
      if (url.includes("greenhouse")) return { name: "Acme" };
      if (url.includes("workable")) return { name: "Acme Ltd" };
      return { offers: [{ company_name: "Acme" }] };
    };
    await expect(boardName("greenhouse", "acme", fetchJson)).resolves.toBe("Acme");
    await expect(boardName("workable", "acme", fetchJson)).resolves.toBe("Acme Ltd");
    await expect(boardName("recruitee", "acme", fetchJson)).resolves.toBe("Acme");
  });
  it("returns null for other providers, empty offers, and fetch errors", async () => {
    await expect(boardName("ashby", "acme", async () => ({ jobs: [] }))).resolves.toBeNull();
    await expect(boardName("recruitee", "acme", async () => ({ offers: [] }))).resolves.toBeNull();
    await expect(boardName("greenhouse", "acme", async () => { throw new Error("boom"); })).resolves.toBeNull();
  });
});

describe("countGermanyOrRemote", () => {
  it("uses the lenient check: empty location counts, foreign locations do not", () => {
    expect(countGermanyOrRemote([job(""), job("Berlin, Germany"), job("Remote"), job("New York, US")])).toBe(3);
  });
});

describe("probeBoard", () => {
  it("returns a hit for a full-slug board with roles", async () => {
    await expect(probeBoard("Acme", "ashby", "acme", { fetchBoard: board(["Berlin", ""]) })).resolves.toEqual(
      hit({ provider: "ashby", openRoles: 2, germanyOrRemoteRoles: 2, boardName: "" }),
    );
  });
  it("never counts an empty board as a hit", async () => {
    await expect(probeBoard("Acme", "ashby", "acme", { fetchBoard: board([]) })).resolves.toBeNull();
  });
  it("rejects a board whose reported name belongs to another company", async () => {
    const fetchJson = async () => ({ name: "The Scalable Company" });
    await expect(
      probeBoard("Scalable Capital", "greenhouse", "scalable", { fetchBoard: board(["Berlin"]), fetchJson }),
    ).resolves.toBeNull();
  });
  it("needs a reported matching name for a first-word-only guess", async () => {
    const fetchJson = async () => ({ name: "Buying Labs" });
    await expect(
      probeBoard("Buying Labs GmbH", "greenhouse", "buying", { fetchBoard: board(["Berlin"]), fetchJson }),
    ).resolves.toEqual(
      hit({ company: "Buying Labs GmbH", slug: "buying", openRoles: 1, germanyOrRemoteRoles: 1, boardName: "Buying Labs" }),
    );
    await expect(
      probeBoard("Buying Labs GmbH", "ashby", "buying", { fetchBoard: board(["Berlin"]) }),
    ).resolves.toBeNull();
  });
  it("returns null on a fetch error", async () => {
    const fetchBoard: FetchBoard = async () => { throw new Error("boom"); };
    await expect(probeBoard("Acme", "ashby", "acme", { fetchBoard })).resolves.toBeNull();
  });
});

describe("discover + bestHits", () => {
  it("keeps the best hit per (company, provider), collapsing lever / lever_eu", async () => {
    const fetchBoard: FetchBoard = async (entry) => {
      if (entry.provider === "lever") return [job("Berlin"), job("Remote")];
      if (entry.provider === "lever_eu") return [job("Berlin")];
      return [];
    };
    const hits = await discover(["Acme"], { fetchBoard });
    expect(hits).toHaveLength(1);
    expect(hits[0]).toMatchObject({ company: "Acme", provider: "lever", openRoles: 2 });
  });
  it("bestHits sorts by company then provider", () => {
    expect(bestHits([hit({ company: "Beta" }), hit({ company: "Acme", provider: "ashby" })]).map((h) => h.company)).toEqual([
      "Acme",
      "Beta",
    ]);
  });
});

describe("probeKnownBoards", () => {
  it("counts roles, keeps empty boards and the host, and reports errors as failed", async () => {
    const fetchBoard: FetchBoard = async (entry) => {
      if (entry.slug === "broken") throw new Error("HTTP 404");
      return entry.slug === "empty" ? [] : [job("Berlin"), job("New York, US")];
    };
    const { hits, failed } = await probeKnownBoards(
      [
        { company: "Live", provider: "personio", slug: "live", host: "jobs.personio.com" },
        { company: "Empty", provider: "ashby", slug: "empty" },
        { company: "Broken", provider: "ashby", slug: "broken" },
      ],
      { fetchBoard },
    );
    expect(hits).toMatchObject([
      { company: "Empty", openRoles: 0, germanyOrRemoteRoles: 0 },
      { company: "Live", openRoles: 2, germanyOrRemoteRoles: 1, host: "jobs.personio.com" },
    ]);
    expect(failed).toEqual([{ company: "Broken", provider: "ashby", slug: "broken", openRoles: 0, error: "HTTP 404" }]);
  });
});

describe("revalidateBoards", () => {
  it("reports empty boards as stale, errors as failed, live boards as neither", async () => {
    const fetchBoard: FetchBoard = async (entry) => {
      if (entry.slug === "dead") return [];
      if (entry.slug === "broken") throw new Error("HTTP 500");
      return [job("Berlin")];
    };
    const result = await revalidateBoards(
      [
        { company: "Dead Co", provider: "ashby", slug: "dead" },
        { company: "Broken Co", provider: "greenhouse", slug: "broken" },
        { company: "Live Co", provider: "ashby", slug: "live" },
      ],
      { fetchBoard },
    );
    expect(result).toEqual({
      checked: 3,
      stale: [{ company: "Dead Co", provider: "ashby", slug: "dead", openRoles: 0 }],
      failed: [{ company: "Broken Co", provider: "greenhouse", slug: "broken", openRoles: 0, error: "HTTP 500" }],
    });
  });
});

describe("trackerCompanyNames", () => {
  it("merges by normalised company, most jobs first, skipping recruiters and blocked companies", () => {
    const rows = [
      { company: "Acme GmbH", _count: { _all: 2 } },
      { company: "Acme (Berlin)", _count: { _all: 3 } },
      { company: "Instaffo", _count: { _all: 9 } },
      { company: "Alignerr", _count: { _all: 9 } },
      { company: "Michael Page", _count: { _all: 9 } },
      { company: "Beta", _count: { _all: 1 } },
      { company: "", _count: { _all: 5 } },
    ];
    expect(trackerCompanyNames(rows, 10)).toEqual(["Acme GmbH", "Beta"]);
    expect(SKIP_TRACKER_COMPANY.test("Michael Page")).toBe(true);
    expect(SKIP_TRACKER_COMPANY.test("Acme")).toBe(false);
  });
  it("respects the limit", () => {
    const rows = [
      { company: "Acme", _count: { _all: 2 } },
      { company: "Beta", _count: { _all: 1 } },
    ];
    expect(trackerCompanyNames(rows, 1)).toEqual(["Acme"]);
  });
});

describe("writeWatchlist", () => {
  it("skips existing boards and boards with no DE/remote roles, and sorts by company", async () => {
    const dir = await mkdtemp(join(tmpdir(), "discover-ats-"));
    try {
      const path = join(dir, "ats_companies.json");
      const added = await writeWatchlist(
        [
          hit({ company: "Beta", provider: "personio", slug: "beta", host: "jobs.personio.com" }),
          hit({ company: "Acme", provider: "greenhouse", slug: "acme", germanyOrRemoteRoles: 0 }),
          hit({ company: "Acme", provider: "greenhouse", slug: "acme", germanyOrRemoteRoles: 1 }),
        ],
        path,
      );
      expect(added).toBe(2);
      const data = JSON.parse(await readFile(path, "utf8"));
      expect(data.companies).toEqual([
        { company: "Acme", provider: "greenhouse", slug: "acme" },
        { company: "Beta", provider: "personio", slug: "beta", host: "jobs.personio.com" },
      ]);
      expect(await writeWatchlist([hit({ company: "Beta", provider: "personio", slug: "beta" })], path)).toBe(0);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
