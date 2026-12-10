"use client";
/**
 * "Applicant # when I applied" (LinkedIn shows the count right after you
 * apply). Saving one on a Not applied card also records Applied now.
 */
import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/tracker/api";
import { updateCachedJob, useTrackerWrite } from "@/lib/tracker/queries";
import type { Job } from "@/lib/tracker/types";
import { useSavedFlash } from "./useSavedFlash";

export function ApplicantPosition({ job }: { job: Job }) {
  const [value, setValue] = useState(job.applicant_position ? String(job.applicant_position) : "");
  const [saved, flash] = useSavedFlash();
  const client = useQueryClient();
  const write = useTrackerWrite(async (raw: string) => {
    const data = await api.setApplicantPosition(job._id, raw);
    updateCachedJob(client, job._id, (row) => ({
      ...row,
      applicant_position: data.applicant_position,
      ...(data.status ? { status: data.status, applied_at: data.applied_at ?? null, application_timeline: data.application_timeline ?? [] } : {}),
    }));
    return data;
  }, {
    success: (data) => {
      if (!data.applicant_position) return "Applicant # cleared";
      return `Saved: applicant #${data.applicant_position}${data.status ? " · marked Applied" : ""}`;
    },
    failure: "Not saved",
  });
  if (job.source.toLowerCase() !== "linkedin" && !job.applicant_position) return null;
  // Same rule as the server: only a Not applied card with no progress gets Applied
  const notApplied = job.status === "pending" && !job.application_timeline?.length;
  const save = () => write.mutate(value.trim(), { onSuccess: flash });

  return (
    <div className="applicant-pos-wrap" onClick={(e) => e.stopPropagation()}>
      <div className="panel-heading">Applicant # when I applied</div>
      <div className="ap-row">
        <input
          type="number" min={1} step={1} inputMode="numeric" className="applicant-pos-input"
          aria-label="Applicant number when I applied" placeholder="e.g. 25" value={value}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); save(); } }}
        />
        <button type="button" className="btn-save" onClick={save}>{saved ? "Saved ✓" : "Save"}</button>
      </div>
      <span className="ap-hint">
        {job.applicants ? `When scraped: ${job.applicants}. ` : ""}Read the LinkedIn applicant count right after you apply.{notApplied ? " Saving it marks the job Applied." : ""}
      </span>
    </div>
  );
}
