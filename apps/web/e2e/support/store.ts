/**
 * The e2e suite's view of the test database, through Prisma (typed against
 * packages/db/prisma/schema.prisma, so a schema change breaks the build here
 * instead of silently drifting). Only the local *_test database is touched.
 */
import { PrismaClient, type Prisma } from "@prisma/client";
import { assertTestDatabaseUrl, seedTestDatabase } from "@tracker/db/test-seed";
import { TEST_DB } from "./env";
import { e2eDataset } from "./seed-data";

const CARD_INCLUDE = {
  job: true,
  events: { orderBy: [{ at: "asc" }, { id: "asc" }] },
} satisfies Prisma.ApplicationInclude;

/** A Tracker card: the application, its job row and its timeline events in order. */
export type TrackerCard = Prisma.ApplicationGetPayload<{ include: typeof CARD_INCLUDE }>;

export class Store {
  readonly prisma: PrismaClient;

  constructor() {
    assertTestDatabaseUrl(TEST_DB);
    this.prisma = new PrismaClient({ datasourceUrl: TEST_DB });
  }

  async seed(): Promise<void> {
    await seedTestDatabase(this.prisma, TEST_DB, e2eDataset());
  }

  async close(): Promise<void> {
    await this.prisma.$disconnect();
  }

  // ── Tracker cards ─────────────────────────────────────────────────────

  trackerJob(applicationId: string): Promise<TrackerCard | null> {
    return this.prisma.application.findUnique({ where: { id: applicationId }, include: CARD_INCLUDE });
  }

  trackerJobByExternalId(externalId: string): Promise<TrackerCard | null> {
    return this.prisma.application.findFirst({ where: { job: { externalId } }, include: CARD_INCLUDE });
  }

  trackerJobCount(): Promise<number> {
    return this.prisma.application.count();
  }

  /** Update the job row behind a Tracker card. */
  async setJobFields(applicationId: string, data: Prisma.JobUpdateInput): Promise<void> {
    const { jobId } = await this.prisma.application.findUniqueOrThrow({
      where: { id: applicationId },
      select: { jobId: true },
    });
    await this.prisma.job.update({ where: { id: jobId }, data });
  }

  /** Turn a card into a "Save Link Only" stub (no JD, AI pending). */
  makeLinkOnly(applicationId: string, link?: string): Promise<void> {
    return this.setJobFields(applicationId, {
      title: "(Link only) linkedin",
      company: "",
      location: "",
      description: "",
      detailsFetchedAt: null,
      analysisState: "pending",
      ...(link ? { source: "ats", link } : {}),
    });
  }

  /** Insert n extra Tracker cards (for pagination): Germany, LinkedIn, analysed. */
  async addExtraTrackerJobs(n: number, { location = "Berlin, Germany", status = "pending" as const } = {}) {
    const pad = (i: number) => String(i).padStart(20, "0");
    const jobs: Prisma.JobCreateManyInput[] = [];
    const applications: Prisma.ApplicationCreateManyInput[] = [];
    for (let i = 0; i < n; i++) {
      const jobId = `65e1${pad(i)}`;
      const externalId = String(4110000000 + i);
      jobs.push({
        id: jobId,
        source: "linkedin",
        externalId,
        title: `Extra Engineer ${i}`,
        company: `Corp ${i}`,
        location,
        link: `https://www.linkedin.com/jobs/view/${externalId}/`,
        description: "Node.js backend. ".repeat(20),
        analysisState: "done",
      });
      applications.push({ id: `65e2${pad(i)}`, jobId, status, origin: "pipeline", country: "germany" });
    }
    await this.prisma.job.createMany({ data: jobs });
    await this.prisma.application.createMany({ data: applications });
  }

  /** One of today's agent-push runs, so the Tracker banner has something to show. */
  async insertAgentPush({
    agent = "cursor",
    title = "Backend Engineer",
    company = "Acme",
    cardId = "65f000000000000000000001",
    url = "https://www.linkedin.com/jobs/view/4100000001/",
  } = {}): Promise<void> {
    const item = {
      outcome: "saved", url, title, company, open_path: `/?open=${cardId}`,
      match_score: null, match_gate: "", origin: "agent",
    };
    await this.prisma.agentPushRun.create({
      data: { agent, received: 1, saved: 1, skipped: 0, failed: 0, failures: [], needsLinkJobs: [], items: [item] },
    });
  }

  // ── Scraped jobs and timeouts ─────────────────────────────────────────

  scrapedJob(externalId: string, source?: string) {
    return this.prisma.job.findFirst({ where: { externalId, ...(source ? { source } : {}) } });
  }

  scrapedJobCount(externalId: string): Promise<number> {
    return this.prisma.job.count({ where: { externalId } });
  }

  timeoutJob(id: string) {
    return this.prisma.scrapeTimeout.findUnique({ where: { id } });
  }
}

/** Timeline steps of a card, in order. */
export const steps = (card: TrackerCard | null) => (card?.events ?? []).map((e) => e.step);
