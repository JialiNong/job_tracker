/**
 * Browser-side calls to the Tracker API. Every helper throws an Error with
 * the server's message on a non-2xx answer, so callers only handle one path.
 */
import type { DayStats, SankeyData, Week } from "./overview";
import type { EffectiveOverride } from "@tracker/core";
import type {
  AgentPushesToday, CvTailoring, EffectiveStats, Job, JobPage, Stats, StackStats, TimelineItem,
} from "./types";

export interface JourneyStep { step: string; label: string; at: string; date: string }
export interface Journey {
  start_date: string;
  end_date: string;
  today: string;
  duration_days: number;
  total_applied: number;
  tracks: { job_id: string; company: string; title: string; status: string; steps: JourneyStep[] }[];
}

export async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, { cache: "no-store", ...init });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || (data && data.ok === false)) {
    throw new Error((data && data.error) || `Request failed (HTTP ${res.status})`);
  }
  return data as T;
}

export const send = <T>(method: string, path: string, body?: unknown) =>
  request<T>(path, {
    method,
    headers: body === undefined ? undefined : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

/** POST /api/jobs/<id>/run-ai answer (also the body of a 4xx/5xx). */
export interface RunAiResult {
  ok: boolean;
  error: string | null;
  match_score: number | null;
  match_gate?: string;
  gate_reason?: string;
  used_stored_jd?: boolean;
  needs_local_scrape?: boolean;
  title?: string;
}

/** Like request(), but a failed run comes back as a result (batches report it per job, they do not stop). */
async function postForResult(path: string, label: string): Promise<RunAiResult> {
  try {
    const res = await fetch(path, { method: "POST", cache: "no-store" });
    const data = (await res.json().catch(() => ({}))) as Partial<RunAiResult>;
    if (res.ok && data.ok) return { match_score: null, ...data } as RunAiResult;
    return { ...data, ok: false, error: data.error || `${label} failed (HTTP ${res.status})`, match_score: null };
  } catch (err) {
    return { ok: false, error: (err as Error).message || "Network error", match_score: null };
  }
}

export const api = {
  listJobs: (params: URLSearchParams, signal?: AbortSignal) =>
    request<JobPage>(`/api/jobs?${params}`, { signal }),
  getJob: (id: string) => request<Job>(`/api/jobs/${id}`),
  runAi: (id: string) => postForResult(`/api/jobs/${id}/run-ai`, "Run AI"),
  /** Scrape in the local debug Chrome; a failure comes back as { ok: false, error }. */
  fetchDetails: (id: string) => postForResult(`/api/jobs/${id}/fetch-details`, "Fetch details"),
  /** Cards across all pages for the list filters: kind "missing" (no JD) or "missing_ai" (no AI result). */
  fetchTargets: (params: URLSearchParams, kind: "missing" | "missing_ai") => {
    const q = new URLSearchParams(params);
    q.delete("page");
    q.delete("page_size");
    q.set(kind, "1");
    return request<{ ids: string[]; total: number }>(`/api/fetch-details/ids?${q}`);
  },
  getDescription: (id: string) => request<{ description: string }>(`/api/jobs/${id}/description`),
  setDescription: (id: string, description: string) =>
    send<{ description: string }>("PATCH", `/api/jobs/${id}/description`, { description }),
  stats: () => request<Stats>("/api/stats"),
  agentPushes: () => request<AgentPushesToday>("/api/stats/agent-pushes"),
  daily: (days: number) => request<{ days: DayStats[] }>(`/api/stats/daily?days=${days}`),
  locations: () => request<{ total: number; locations: { name: string; count: number }[] }>("/api/stats/locations"),
  flow: () => request<{ sankey: SankeyData; weekly: { weeks: Week[]; totals: Omit<Week, "week_start"> } }>("/api/stats/flow"),
  journey: () => request<Journey>("/api/journey"),
  stacks: (refresh = false) => request<StackStats>(`/api/stats/stacks${refresh ? "?refresh=1" : ""}`),
  effective: () => request<EffectiveStats>("/api/stats/effective"),
  /** Count / exclude one application by hand; null: back to what its JD says. */
  setEffectiveOverride: (id: string, override: EffectiveOverride | null) =>
    send<EffectiveStats>("PATCH", "/api/stats/effective", { id, override }),

  setStatus: (id: string, status: string) =>
    send<{ status: string }>("PATCH", `/api/jobs/${id}/status`, { status }),
  setTimeline: (id: string, timeline: TimelineItem[]) =>
    send<{ status: string; applied_at: string | null; application_timeline: TimelineItem[] }>(
      "PATCH", `/api/jobs/${id}/timeline`, { timeline }),
  setNotes: (id: string, notes: string) => send("PATCH", `/api/jobs/${id}/notes`, { notes }),
  setHighlights: (id: string, highlights: string[]) =>
    send<{ highlights: string[] }>("PATCH", `/api/jobs/${id}/highlights`, { highlights }),
  setApplicationQa: (id: string, qa: { question: string; answer: string }[]) =>
    send<{ application_qa: { question: string; answer: string }[] }>(
      "PATCH", `/api/jobs/${id}/application-qa`, { application_qa: qa }),
  setApplicantPosition: (id: string, value: string) =>
    // A position saved on a Not applied card also records Applied (status + timeline come back)
    send<{ applicant_position: number | null; status?: string; applied_at?: string | null; application_timeline?: TimelineItem[] }>(
      "PATCH", `/api/jobs/${id}/applicant-position`, { applicant_position: value }),
  setInfo: (id: string, info: { title: string; company: string; location: string }) =>
    send("PATCH", `/api/jobs/${id}/info`, info),
  replaceLink: (id: string, link: string) =>
    send<{ unchanged: boolean }>("PATCH", `/api/jobs/${id}/link`, { link }),
  getCvTailoring: (id: string) => request<{ tailoring: CvTailoring | null }>(`/api/jobs/${id}/tailor-cv`),
  tailorCv: (id: string) => send<{ tailoring: CvTailoring }>("POST", `/api/jobs/${id}/tailor-cv`),
  deleteJob: (id: string) => send("DELETE", `/api/jobs/${id}`),
  batchDelete: (ids: string[]) => send<{ deleted: number; ids: string[] }>("POST", "/api/jobs/batch-delete", { ids }),
};
