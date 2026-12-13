/**
 * The e2e dataset: three Tracker cards, one unmatched job, one scrape timeout.
 *
 * Written in the Mongo-era document shape because it is loaded through the
 * same transform as the real migration and `pnpm db contract:seed`
 * (@tracker/db/test-seed), so the rows match what production data looks like.
 */
import type { MongoSource } from "@tracker/db/test-seed";
import { APPLIED_ID, DELETE_ID, PENDING_ID, TIMEOUT_ID, UNMATCHED_ID } from "./env";

type Doc = Record<string, unknown>;

function matched(id: string, title: string, company: string, extra: Doc = {}): Doc {
  const externalId = String(parseInt(id.slice(-6), 16) + 4100000000);
  return {
    _id: id,
    title,
    company,
    location: "Berlin, Germany",
    link: `https://www.linkedin.com/jobs/view/${externalId}/`,
    job_id: externalId,
    source: "linkedin",
    description: "We build backend services in Node.js. ".repeat(20),
    match_score: 8.0,
    summary: `${title} summary`,
    status: "pending",
    matched_at: new Date(),
    applied_at: null,
    application_timeline: [],
    notes: "",
    application_qa: [],
    highlights: [],
    origin: "pipeline",
    job_labels: {
      stack: "Node.js, TypeScript",
      stack_matched: ["Node.js", "TypeScript"],
      stack_missing: ["Kafka"],
    },
    company_profile: {
      business: `${company} sells logistics software.`,
      vertical: "Logistics",
      product_type: "b2b_saas",
      markets: "europe",
    },
    ...extra,
  };
}

export function e2eDataset(): Partial<MongoSource> {
  const now = new Date();
  const yesterday = new Date(now.getTime() - 24 * 60 * 60 * 1000);
  return {
    matched_jobs: [
      matched(PENDING_ID, "Backend Engineer", "Acme", { applicants: "Be among the first 25 applicants" }),
      matched(APPLIED_ID, "Node.js Developer", "Globex", {
        status: "applied",
        applied_at: yesterday,
        application_timeline: [{ step: "applied", at: yesterday }],
        applicants: "47 applicants",
        applicant_position: 12,
      }),
      matched(DELETE_ID, "Platform Engineer", "Initech", { applicants: "Over 200 applicants" }),
    ],
    jobs: [
      { job_id: "4100000003", source: "linkedin", title: "Platform Engineer", company: "Initech" },
      {
        _id: UNMATCHED_ID,
        job_id: "4200000001",
        source: "linkedin",
        title: "Java Engineer",
        company: "Umbrella",
        location: "Munich, Germany",
        link: "https://www.linkedin.com/jobs/view/4200000001/",
        description: "Java and Spring required.",
        match_score: 4.0,
        matched_at: now,
        disqualification_reason: "Java backend required",
        summary: "Java role",
        applicants: "80 applicants",
      },
    ],
    timeout_jobs: [
      {
        _id: TIMEOUT_ID,
        job_id: "4300000001",
        source: "linkedin",
        title: "Frontend Engineer",
        company: "Hooli",
        location: "Hamburg, Germany",
        link: "https://www.linkedin.com/jobs/view/4300000001/",
        review_status: "open",
        timeout_count: 1,
        created_at: now,
      },
    ],
  };
}
