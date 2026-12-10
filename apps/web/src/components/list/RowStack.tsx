/**
 * Main tech stack of a job row (Tracker and Unmatched): frontend names then
 * backend names, from jobs.tech_stack (agent push or a stored JD). Sits right
 * after the location in the company line and looks like the location pill.
 */
import type { TechStack } from "@/lib/tracker/types";

export function RowStack({ stack }: { stack: TechStack | null | undefined }) {
  const names = [...(stack?.frontend ?? []), ...(stack?.backend ?? [])];
  if (!names.length) return null;
  const text = names.join(" · ");
  return <span className="row-stack" title={text}>{text}</span>;
}
