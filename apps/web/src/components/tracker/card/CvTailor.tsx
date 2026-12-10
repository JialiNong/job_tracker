"use client";
/**
 * Tailor CV: one model call on the stored JD and the CV says what the job
 * must have, a summary for it, which bullets of the last three roles to lead
 * with, how to frame the business type, and the gaps. The latest answer is
 * kept on the card and loaded when the details open. The block starts folded
 * (the answer is long); the heading opens it, and a new run opens it too.
 */
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useToast } from "@/components/ui/Toast";
import { api } from "@/lib/tracker/api";
import { trackerKeys, useTrackerWrite } from "@/lib/tracker/queries";
import type { CvTailoring, Job } from "@/lib/tracker/types";

const COVERAGE_CLASS = { strong: "fit-ok", partial: "fit-warn", missing: "fit-gap" } as const;

export function CvTailor({ job }: { job: Job }) {
  const client = useQueryClient();
  const key = trackerKeys.cvTailoring(job._id);
  const stored = useQuery({ queryKey: key, queryFn: () => api.getCvTailoring(job._id), retry: false });
  const tailoring = stored.data?.tailoring ?? null;
  const [open, setOpen] = useState(false);
  const run = useTrackerWrite(async () => {
    const data = await api.tailorCv(job._id);
    client.setQueryData(key, data);
    return data;
  }, { success: "CV suggestions ready", failure: "Tailor CV failed", noRefetch: true });
  const bodyId = `cv-tailor-body-${job._id}`;

  return (
    <div className={`cv-tailor demo-hide-ai${open ? " is-open" : ""}`} onClick={(e) => e.stopPropagation()}>
      <div className="cv-tailor-head">
        <button
          type="button" className="cv-tailor-toggle" aria-expanded={open} aria-controls={bodyId}
          onClick={() => setOpen(!open)}
        >
          <span className="cv-tailor-chevron" aria-hidden="true">▸</span>
          <span className="panel-heading">Tailor CV</span>
        </button>
        {tailoring ? <span className="cv-tailor-meta">{tailoring.generated_at.slice(0, 10)}</span> : null}
        <button
          type="button" className="btn-tailor" disabled={run.isPending || stored.isLoading}
          onClick={() => run.mutate(undefined, { onSuccess: () => setOpen(true) })}
        >
          {run.isPending ? "⏳ Tailoring…" : tailoring ? "Re-tailor" : "Tailor CV to this job"}
        </button>
      </div>
      {open ? (
        <div id={bodyId}>
          {tailoring ? <TailorResult t={tailoring} /> : (
            <p className="cv-tailor-hint">
              Reads this JD and your CV: what the job must have, a summary for it, which bullets of your last three roles
              to lead with, and the gaps.
            </p>
          )}
        </div>
      ) : null}
    </div>
  );
}

function TailorResult({ t }: { t: CvTailoring }) {
  return (
    <div className="cv-tailor-body">
      {t.focus ? <p className="cv-tailor-focus">{t.focus}</p> : null}
      {t.must_haves.length ? (
        <Section title="Must-haves">
          <ul className="cv-list">
            {t.must_haves.map((m, i) => (
              <li key={i}>
                <span className={`fit-tag ${COVERAGE_CLASS[m.coverage]}`}>{m.coverage}</span> {m.requirement}
                {m.evidence ? <span className="cv-note"> — {m.evidence}</span> : null}
              </li>
            ))}
          </ul>
        </Section>
      ) : null}
      {t.summary.text ? (
        <Section title="Summary">
          <CopyBlock text={t.summary.text} />
          {t.summary.why ? <p className="cv-note">{t.summary.why}</p> : null}
        </Section>
      ) : null}
      {t.roles.map((role, i) => (
        <Section key={i} title={role.role}>
          {role.angle ? <p className="cv-note">{role.angle}</p> : null}
          <ol className="cv-list">
            {role.lead_bullets.map((b, j) => (
              <li key={j}>
                {b.text}
                {b.reworded ? <span className="cv-reworded" title={b.why}> reworded — check it</span> : null}
                {b.why && !b.reworded ? <span className="cv-note"> — {b.why}</span> : null}
              </li>
            ))}
          </ol>
          {role.move_down.length ? <p className="cv-note">Move down or cut: {role.move_down.join(" · ")}</p> : null}
        </Section>
      ))}
      {t.business_angle ? <Section title="Business angle"><p>{t.business_angle}</p></Section> : null}
      {t.gaps.length ? (
        <Section title="Gaps">
          <ul className="cv-list">
            {t.gaps.map((g, i) => <li key={i}><b>{g.gap}</b> — {g.suggestion}</li>)}
          </ul>
        </Section>
      ) : null}
      {t.other_tips.length ? (
        <Section title="Other tips">
          <ul className="cv-list">{t.other_tips.map((tip, i) => <li key={i}>{tip}</li>)}</ul>
        </Section>
      ) : null}
    </div>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="cv-section">
      <h4 className="cv-section-title">{title}</h4>
      {children}
    </section>
  );
}

function CopyBlock({ text }: { text: string }) {
  const toast = useToast();
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      toast("Copy failed: Clipboard blocked", "err");
    }
  };
  return (
    <div className="cv-copy">
      <p>{text}</p>
      <button type="button" className="btn-save" onClick={() => void copy()}>{copied ? "Copied ✓" : "Copy"}</button>
    </div>
  );
}
