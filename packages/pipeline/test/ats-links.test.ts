/** Unit tests for ATS boards read from Tracker links (no DB, no network). */
import type { PrismaClient } from "@tracker/db/client";
import { describe, expect, it } from "vitest";
import { boardFromLink, loadBoards, newBoardsFromLinks, trackerBoards } from "../src/ats-links.js";
import { readWatchlist } from "../src/sources/ats.js";

const row = (company: string, link: string, externalUrl: string | null = null) => ({ company, link, externalUrl });
const ID = "0b0d1c2e-1111-2222-3333-444455556666";

describe("boardFromLink", () => {
  it.each([
    ["https://boards.greenhouse.io/acme/jobs/123", { provider: "greenhouse", slug: "acme" }],
    ["https://job-boards.greenhouse.io/acme/jobs/123?gh_src=x", { provider: "greenhouse", slug: "acme" }],
    ["https://job-boards.eu.greenhouse.io/acme/jobs/123", { provider: "greenhouse", slug: "acme" }],
    ["https://boards.greenhouse.io/embed/job_app?for=acme&token=123", { provider: "greenhouse", slug: "acme" }],
    [`https://jobs.lever.co/acme/${ID}`, { provider: "lever", slug: "acme" }],
    [`https://jobs.eu.lever.co/acme/${ID}`, { provider: "lever_eu", slug: "acme" }],
    [`https://jobs.ashbyhq.com/Acme%20Inc/${ID}/application`, { provider: "ashby", slug: "Acme Inc" }],
    ["https://apply.workable.com/acme/j/ABC123/", { provider: "workable", slug: "acme" }],
    ["https://acme.workable.com/j/ABC123", { provider: "workable", slug: "acme" }],
    ["https://acme.recruitee.com/o/frontend", { provider: "recruitee", slug: "acme" }],
    ["https://acme.jobs.personio.de/job/1?language=en", { provider: "personio", slug: "acme" }],
    ["https://acme.jobs.personio.com/job/1", { provider: "personio", slug: "acme", host: "jobs.personio.com" }],
  ])("%s", (link, board) => expect(boardFromLink(link)).toEqual(board));

  it.each([
    [null],
    [""],
    ["not a url"],
    ["https://www.linkedin.com/jobs/view/123/"],
    ["https://acme.com/careers?gh_jid=123"], // own domain: no slug
    ["https://boards.greenhouse.io/embed/job_app?token=123"],
    ["https://apply.workable.com/j/ABC123"], // short job link: no company in it
    ["https://jobs.ashbyhq.com/"],
    ["https://jobs.ashbyhq.com/%E0%A4%A/x"], // malformed escape
    ["https://jobs.ashbyhq.com/..%2Fadmin/x"], // must not reach another API path
    ["https://jobs.ashbyhq.com/acme%3Fx=1/x"],
    ["https://jobs.ashbyhq.com.evil.com/acme/x"],
    ["https://a.b.recruitee.com/o/x"],
    ["ftp://acme.recruitee.com/o/x"],
  ])("no board: %s", (link) => expect(boardFromLink(link)).toBeNull());
});

describe("newBoardsFromLinks", () => {
  it("adds each unknown board once, under the first row's name, ignoring slug case", () => {
    const rows = [
      row("Acme GmbH", `https://jobs.ashbyhq.com/Acme/${ID}`),
      row("Acme", `https://jobs.ashbyhq.com/acme/${ID}`),
      row("Beta", "https://www.linkedin.com/jobs/view/1/", "https://beta.recruitee.com/o/x"),
      row("", "https://gamma.recruitee.com/o/x"),
    ];
    expect(newBoardsFromLinks(rows, [])).toEqual([
      { company: "Acme GmbH", provider: "ashby", slug: "Acme" },
      { company: "Beta", provider: "recruitee", slug: "beta" },
      { company: "gamma", provider: "recruitee", slug: "gamma" },
    ]);
  });
  it("leaves out boards the file lists, also when they are switched off there", () => {
    const rows = [row("Acme", `https://jobs.ashbyhq.com/acme/${ID}`), row("Beta", "https://beta.recruitee.com/o/x")];
    const watchlist = [
      { company: "Acme", provider: "ashby", slug: "Acme" },
      { company: "Beta", provider: "recruitee", slug: "beta", enabled: false },
    ];
    expect(newBoardsFromLinks(rows, watchlist)).toEqual([]);
  });
  it("leaves out recruiters and blocked companies, by name or slug", () => {
    const rows = [
      row("Harvey Nash", "https://harveynash.recruitee.com/o/x"),
      row("Alignerr", "https://boards.greenhouse.io/labeling/jobs/1"),
      row("Some Client", "https://toptalent.recruitee.com/o/x"),
    ];
    expect(newBoardsFromLinks(rows, [])).toEqual([]);
  });
});

describe("trackerBoards / loadBoards", () => {
  const fakePrisma = (rows: unknown[], calls: any[] = []) =>
    ({ job: { findMany: async (args: unknown) => { calls.push(args); return rows; } } }) as unknown as PrismaClient;

  it("reads only jobs that are on the Tracker", async () => {
    const calls: any[] = [];
    await trackerBoards(fakePrisma([], calls), []);
    expect(calls[0].where).toEqual({ application: { isNot: null } });
  });
  it("falls back to the file when the Tracker query fails", async () => {
    const logs: string[] = [];
    const prisma = { job: { findMany: async () => { throw new Error("timeout"); } } } as unknown as PrismaClient;
    const boards = await loadBoards(prisma, (m) => logs.push(m));
    expect(boards).toEqual((await readWatchlist()).filter((e) => e.enabled !== false));
    expect(logs[0]).toContain("using the watchlist file only — timeout");
  });
  it("merges the enabled file entries with the new boards and logs what was added", async () => {
    const logs: string[] = [];
    const boards = await loadBoards(
      fakePrisma([
        row("Zzz Test", `https://jobs.ashbyhq.com/zzz-test/${ID}`),
        row("Clera", `https://jobs.ashbyhq.com/clera/${ID}`),
      ]),
      (m) => logs.push(m),
    );
    const enabled = (await readWatchlist()).filter((e) => e.enabled !== false);
    expect(boards).toEqual([...enabled, { company: "Zzz Test", provider: "ashby", slug: "zzz-test" }]);
    expect(logs).toEqual(["ATS: 1 board(s) added from Tracker links: Zzz Test (ashby:zzz-test)"]);
  });
});
