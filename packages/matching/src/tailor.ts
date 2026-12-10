/**
 * Tailor CV: one model call that reads a JD and the candidate's CV and says
 * how to aim the CV at this job: the JD's must-haves and how well the CV
 * covers each, a rewritten summary, which bullets of the three most recent
 * roles to lead with, how to frame the company's business type, and the gaps.
 *
 * It only rearranges and rewords what the CV already says. A bullet the
 * model rewords is marked as such so the user checks it before using it.
 */
import { pySlice } from "./py.js";
import { type LlmClient, MAX_DESCRIPTION_CHARS, OutOfCreditsError } from "./llm.js";
import { stripHtml } from "./text.js";

export const COVERAGE = ["strong", "partial", "missing"] as const;
export type Coverage = (typeof COVERAGE)[number];

export interface TailorBullet { text: string; reworded: boolean; why: string }
export interface TailorRole { role: string; angle: string; lead_bullets: TailorBullet[]; move_down: string[] }
export interface CvTailoring {
  focus: string;
  must_haves: { requirement: string; coverage: Coverage; evidence: string }[];
  summary: { text: string; why: string };
  roles: TailorRole[];
  business_angle: string;
  gaps: { gap: string; suggestion: string }[];
  other_tips: string[];
}
/** What is stored on the card: the answer plus when and with which model. */
export type StoredCvTailoring = CvTailoring & { generated_at: string; model: string };

const str = { type: "string" };
const obj = (properties: Record<string, unknown>) => ({
  type: "object", properties, required: Object.keys(properties), additionalProperties: false,
});
const list = (items: unknown) => ({ type: "array", items });

export const TAILOR_SCHEMA = obj({
  focus: str,
  must_haves: list(obj({ requirement: str, coverage: { type: "string", enum: [...COVERAGE] }, evidence: str })),
  summary: obj({ text: str, why: str }),
  roles: list(obj({
    role: str, angle: str,
    lead_bullets: list(obj({ text: str, reworded: { type: "boolean" }, why: str })),
    move_down: list(str),
  })),
  business_angle: str,
  gaps: list(obj({ gap: str, suggestion: str })),
  other_tips: list(str),
});

export interface TailorInput {
  title: string;
  company: string;
  description: string;
  /** The company's business from company_profiles, when the AI match looked it up. */
  business?: { business: string; product_type: string; vertical: string } | null;
}

/** CV_TAILOR_MODEL, else the job model; a bit more reasoning than the screen, it writes. */
export function tailorModel(env: NodeJS.ProcessEnv = process.env) {
  return { model: env.CV_TAILOR_MODEL || env.MATCH_JOB_MODEL || "gpt-5.4-mini", effort: env.CV_TAILOR_REASONING || "medium" };
}

const INSTRUCTIONS = `You are an experienced tech recruiter helping one candidate aim her CV at one job.
Hard rules:
- Use only facts in her CV. Never invent a tool, number, product, domain, team size or responsibility.
- You may reorder bullets and reword them to put the JD's words first, but only when the CV's fact supports it
  (e.g. "Built ... in React" may lead with React; a Vue-only bullet may not become React). Set reworded=true
  whenever the text differs from the CV, and say in why what changed.
- Facts from the CV's "supplementary information not on the resume" part may be suggested, but say they are
  not on the resume yet.
- Write in English, plain and concrete, CV style (no "I", no buzzwords). Return the JSON schema.`;

function prompt(input: TailorInput, cv: string): string {
  const description = pySlice(stripHtml(input.description), MAX_DESCRIPTION_CHARS);
  const biz = input.business && (input.business.business || input.business.product_type)
    ? `\nCompany business (researched): ${input.business.business || "unknown"} · type: ${input.business.product_type || "unknown"} · vertical: ${input.business.vertical || "unknown"}\n`
    : "";
  return `## Candidate CV
${cv}

## Job posting
Title: ${input.title || "N/A"}
Company: ${input.company || "N/A"}
${biz}
${description || "(no description)"}

## What to return
- focus: one line, what this role mostly wants (main framework, frontend / full-stack balance, domain), e.g.
  "React-heavy frontend in B2B SaaS".
- must_haves: only the JD's required or clearly central asks (not nice-to-haves), max 8. coverage:
  strong (the CV shows it clearly), partial (related or only briefly), missing. evidence: where in the CV, or
  what is missing.
- summary: a rewritten top summary (2-3 sentences, max ~60 words) that leads with what this job wants and
  is true for her; why: what you changed and why.
- roles: exactly the three most recent roles in the CV, newest first. role: as the CV names it
  ("Title - Company"). angle: one line on what this role should show for this job. lead_bullets: the 3-5
  bullets to put first, most relevant first, from that role only. move_down: bullets of that role that do not
  help here (short quotes), to move down or cut.
- business_angle: how to make her matching business background visible (e.g. B2B SaaS, e-commerce,
  marketplace) given the company's business, in the summary or a role line; say plainly if there is no match.
- gaps: must-haves that are missing or partial, each with an honest suggestion (mention a related skill,
  the personal project, or prepare to explain it in the interview). Never suggest claiming it.
- other_tips: at most 3 other changes worth making for this job (skills order, keywords to mirror, what to
  drop). Empty when nothing important.`;
}

/** The model's answer with every field present and lists capped, or null when it is not usable. */
export function normalizeTailoring(raw: unknown): CvTailoring | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const text = (v: unknown) => (typeof v === "string" ? v.trim() : "");
  const arr = (v: unknown) => (Array.isArray(v) ? v.filter((x) => x && typeof x === "object") as Record<string, unknown>[] : []);
  const summary = (r.summary ?? {}) as Record<string, unknown>;
  const out: CvTailoring = {
    focus: text(r.focus),
    must_haves: arr(r.must_haves).slice(0, 10).map((m) => ({
      requirement: text(m.requirement),
      coverage: (COVERAGE as readonly string[]).includes(m.coverage as string) ? m.coverage as Coverage : "partial",
      evidence: text(m.evidence),
    })).filter((m) => m.requirement),
    summary: { text: text(summary.text), why: text(summary.why) },
    roles: arr(r.roles).slice(0, 3).map((role) => ({
      role: text(role.role),
      angle: text(role.angle),
      lead_bullets: arr(role.lead_bullets).slice(0, 6)
        .map((b) => ({ text: text(b.text), reworded: b.reworded === true, why: text(b.why) })).filter((b) => b.text),
      move_down: (Array.isArray(role.move_down) ? role.move_down : []).map(text).filter(Boolean).slice(0, 8),
    })).filter((role) => role.role),
    business_angle: text(r.business_angle),
    gaps: arr(r.gaps).slice(0, 8).map((g) => ({ gap: text(g.gap), suggestion: text(g.suggestion) })).filter((g) => g.gap),
    other_tips: (Array.isArray(r.other_tips) ? r.other_tips : []).map(text).filter(Boolean).slice(0, 3),
  };
  return out.summary.text || out.roles.length || out.must_haves.length ? out : null;
}

/** Ask the model; throws OutOfCreditsError, or an Error with a short reason. */
export async function tailorCv(
  client: LlmClient, input: TailorInput, cv: string, env: NodeJS.ProcessEnv = process.env,
): Promise<{ tailoring: CvTailoring; model: string }> {
  const { model, effort } = tailorModel(env);
  let output: string;
  try {
    const resp = await client.responses.create({
      model,
      instructions: INSTRUCTIONS,
      input: prompt(input, cv),
      text: { format: { type: "json_schema", name: "cv_tailoring", schema: TAILOR_SCHEMA, strict: true } },
      ...(/^(gpt-5|gpt-6|o)/.test(model) ? { reasoning: { effort: effort as "medium" } } : {}),
    });
    output = resp.output_text;
  } catch (err) {
    const message = String((err as Error)?.message ?? err);
    if (message.includes("insufficient_quota") || message.includes("credit_balance_exhausted")) throw new OutOfCreditsError();
    throw new Error(`The model call failed: ${message}`, { cause: err });
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(output);
  } catch (err) {
    throw new Error("The model did not answer in JSON", { cause: err });
  }
  const tailoring = normalizeTailoring(parsed);
  if (!tailoring) throw new Error("The model's answer was empty");
  return { tailoring, model };
}
