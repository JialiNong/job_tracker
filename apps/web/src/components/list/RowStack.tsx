/**
 * Main tech stack of a job row (Tracker and Unmatched): one quiet pill, frontend
 * names then backend names. From jobs.tech_stack (agent push or a stored JD).
 * Rendered twice: in the row's right-hand meta on wide rows, under the company
 * on narrow rows and in Cards layout (job_list.css picks one).
 */
import type { TechStack } from "@/lib/tracker/types";

export function RowStack({ stack, where }: { stack: TechStack | null | undefined; where: "meta" | "sub" }) {
  const names = [...(stack?.frontend ?? []), ...(stack?.backend ?? [])];
  if (!names.length) return null;
  return <span className={`row-stack rs-${where}`}>{names.join(" · ")}</span>;
}
