"use client";
/**
 * Effective applications: every application minus German JDs, backends
 * without Node.js and repeat applications to one company. Sits under the
 * pipeline rail. Collapsed it shows the number and the bar; open, the rules
 * and one list per reason, where a row can be counted or excluded by hand.
 */
import { useState } from "react";
import type { EffectiveItem, EffectiveOverride } from "@tracker/core";
import { useEffective, useEffectiveOverride } from "@/lib/tracker/queries";
import type { EffectiveStats } from "@/lib/tracker/types";

const PREVIEW_ROWS = 8;
const fmt = (n: number) => n.toLocaleString("en-US");
const day = (iso: string | null) =>
  iso ? new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "Europe/Berlin" }) : "–";
const pct = (n: number, of: number) => (of ? `${Math.round((n / of) * 100)}%` : "0%");
const width = (n: number, of: number) => (of ? `${(n / of) * 100}%` : "0%");

type Setter = (id: string, override: EffectiveOverride | null) => void;

export function EffectiveBoard({ open: tabOpen }: { open: boolean }) {
  const { data, isError, error } = useEffective(tabOpen);
  const override = useEffectiveOverride();
  const [expanded, setExpanded] = useState(false);
  const set: Setter = (id, value) => override.mutate({ id, override: value });
  const busyId = override.isPending ? override.variables?.id : undefined;

  const total = data?.total ?? 0;
  const r = data?.removed;
  return (
    <section className="eff panel" id="effectiveBoard" aria-labelledby="effTitle">
      <div className="eff-head">
        <div className="eff-head-text">
          <h2 className="eff-title" id="effTitle">Effective applications</h2>
          <div className="eff-total">
            <span className="eff-num" id="effNum">{data ? fmt(data.effective) : "–"}</span>
            <span className="eff-of">
              {data ? <>of <b>{fmt(total)}</b> applications count · {pct(data.effective, total)}</> : isError ? (error?.message || "Could not load") : "Reading the JDs…"}
            </span>
          </div>
        </div>
        <button
          type="button" className="ui-btn eff-toggle" id="effToggle"
          aria-expanded={expanded} aria-controls="effBody" onClick={() => setExpanded(!expanded)}
        >
          <Chevron open={expanded} />{expanded ? "Hide details" : "Show details"}
        </button>
      </div>

      {data && r ? (
        <>
          <div
            className="eff-bar" role="img"
            aria-label={`${data.effective} effective, ${r.same_company} same company, ${r.non_node} backend without Node.js, ${r.german} not in English${r.manual ? `, ${r.manual} excluded by hand` : ""}`}
          >
            <Seg cls="eff-seg-ok" n={data.effective} of={total} label={`${fmt(data.effective)} effective`} />
            <Seg cls="eff-seg-co" n={r.same_company} of={total} label={`−${r.same_company} same company`} />
            <Seg cls="eff-seg-node" n={r.non_node} of={total} label={`−${r.non_node} non-Node`} />
            <Seg cls="eff-seg-de" n={r.german} of={total} label={`−${r.german}`} />
            <Seg cls="eff-seg-man" n={r.manual} of={total} label={`−${r.manual}`} />
          </div>
          <div className="eff-key">
            <span><i className="eff-seg-ok" />Effective {fmt(data.effective)}</span>
            <span><i className="eff-seg-co" />Same company, counted once −{r.same_company}</span>
            <span><i className="eff-seg-node" />Backend without Node.js −{r.non_node}</span>
            <span><i className="eff-seg-de" />Not in English −{r.german}</span>
            {r.manual ? <span><i className="eff-seg-man" />Excluded by hand −{r.manual}</span> : null}
          </div>
        </>
      ) : null}

      <div className="eff-body" id="effBody" hidden={!expanded}>
        {data ? <Details data={data} set={set} busyId={busyId} /> : null}
      </div>
    </section>
  );
}

function Seg({ cls, n, of, label }: { cls: string; n: number; of: number; label: string }) {
  if (!n) return null;
  return <div className={`eff-seg ${cls}`} style={{ width: width(n, of) }}><span>{label}</span></div>;
}

function Chevron({ open }: { open: boolean }) {
  return (
    <svg className={open ? "eff-chev is-open" : "eff-chev"} width="14" height="14" viewBox="0 0 24 24" fill="none"
      stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M6 9l6 6 6-6" />
    </svg>
  );
}

function Details({ data, set, busyId }: { data: EffectiveStats; set: Setter; busyId: string | undefined }) {
  const r = data.removed;
  const countedApps = data.counted.length;
  return (
    <>
      <div className="eff-rules">
        <Rule n={r.german} title="Not in English">
          JD written mostly in German. English JDs with a German benefits block or page chrome stay.
        </Rule>
        <Rule n={r.non_node} title="Backend without Node.js">
          Names Python, Java, Go, PHP, Kotlin, C#… and no Node.js or Node framework. Frontend roles and JDs naming no backend stay.
        </Rule>
        <Rule n={r.same_company} title="Same company, counted once">
          {data.same_company.length} companies applied to more than once{data.reapplied ? `, plus ${data.reapplied} reapplication${data.reapplied > 1 ? "s" : ""}` : ""}. Recruiting platforms count as one company.
        </Rule>
      </div>

      <Group title="Not in English" count={data.german.length} tone="de">
        <ItemTable items={data.german} kind="reason" set={set} busyId={busyId} />
      </Group>
      <Group title="Backend without Node.js" count={data.non_node.length} tone="node">
        <ItemTable items={data.non_node} kind="reason" set={set} busyId={busyId} />
      </Group>
      {data.manual.length ? (
        <Group title="Excluded by hand" count={data.manual.length} tone="man">
          <ItemTable items={data.manual} kind="reason" set={set} busyId={busyId} />
        </Group>
      ) : null}
      <Group title="Same company, counted once" count={r.same_company} tone="co">
        <CompanyTable data={data} />
      </Group>
      <Group title="Counted applications" count={countedApps} tone="ok" note={`${fmt(data.effective)} companies`}>
        <ItemTable items={data.counted} kind="counted" set={set} busyId={busyId} />
      </Group>
      <p className="eff-foot">Read from the JDs once on {day(data.computed_at)}. New applications are not added.</p>
    </>
  );
}

function Rule({ n, title, children }: { n: number; title: string; children: React.ReactNode }) {
  return (
    <div className="eff-rule">
      <span className="eff-rule-n">−{fmt(n)}</span>
      <span className="eff-rule-title">{title}</span>
      <span className="eff-rule-text">{children}</span>
    </div>
  );
}

function Group({ title, count, tone, note, children }: {
  title: string; count: number; tone: string; note?: string; children: React.ReactNode;
}) {
  const [open, setOpen] = useState(true);
  const id = `eff-g-${tone}`;
  return (
    <div className="eff-group">
      <h3 className="eff-group-head">
        <button type="button" aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)}>
          <Chevron open={open} />
          <span>{title}</span>
          <span className={`eff-count eff-count-${tone}`}>{fmt(count)}</span>
          {note ? <span className="eff-group-note">{note}</span> : null}
        </button>
      </h3>
      <div id={id} hidden={!open}>{children}</div>
    </div>
  );
}

/** First rows, then the rest behind "Show all". */
function useMore<T>(rows: T[]) {
  const [all, setAll] = useState(false);
  const shown = all ? rows : rows.slice(0, PREVIEW_ROWS);
  const more = rows.length > PREVIEW_ROWS
    ? (
      <button type="button" className="eff-more" onClick={() => setAll(!all)}>
        {all ? "Show fewer" : `Show all ${fmt(rows.length)}`}
      </button>
    )
    : null;
  return { shown, more };
}

function ItemTable({ items, kind, set, busyId }: {
  items: EffectiveItem[]; kind: "reason" | "counted"; set: Setter; busyId: string | undefined;
}) {
  const { shown, more } = useMore(items);
  if (!items.length) return <div className="eff-empty">None</div>;
  return (
    <div className="eff-table-box">
      <div className="eff-scroll">
        <table className="eff-table">
          <thead>
            <tr>
              <th scope="col" className="c-co">Company</th>
              <th scope="col">Role</th>
              <th scope="col" className="c-be">Backend named</th>
              <th scope="col" className="c-day">Applied</th>
              <th scope="col" className="c-act"><span className="eff-sr">Action</span></th>
            </tr>
          </thead>
          <tbody>
            {shown.map((it) => (
              <tr key={it.id} className={kind === "reason" && it.counted ? "is-counted" : undefined}>
                <th scope="row" className="c-co">{it.company || "–"}</th>
                <td>{it.title || "–"}</td>
                <td className="c-be">{it.backend.length ? <code>{it.backend.join(" · ")}</code> : <span className="eff-dim">–</span>}</td>
                <td className="c-day">{day(it.applied_at)}</td>
                <td className="c-act"><RowAction item={it} kind={kind} set={set} busy={busyId === it.id} disabled={!!busyId} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {more ? <div className="eff-table-foot">{more}</div> : null}
    </div>
  );
}

/** Lists of removed rows: Count it / Undo. Counted list: Exclude, or Undo for a hand change. */
function RowAction({ item, kind, set, busy, disabled }: {
  item: EffectiveItem; kind: "reason" | "counted"; set: Setter; busy: boolean; disabled: boolean;
}) {
  const label = `${item.company} – ${item.title}`;
  if (item.override) {
    const what = item.override === "count" ? "Counted by hand" : "Excluded by hand";
    return (
      <span className="eff-act">
        <span className="eff-tag">{what}</span>
        <button type="button" className="eff-act-btn" disabled={disabled} aria-label={`Undo: ${label}`} onClick={() => set(item.id, null)}>
          {busy ? "Saving…" : "Undo"}
        </button>
      </span>
    );
  }
  const next: EffectiveOverride = kind === "reason" ? "count" : "exclude";
  return (
    <button
      type="button" className="eff-act-btn" disabled={disabled}
      aria-label={`${next === "count" ? "Count it" : "Exclude"}: ${label}`} onClick={() => set(item.id, next)}
    >
      {busy ? "Saving…" : next === "count" ? "Count it" : "Exclude"}
    </button>
  );
}

function CompanyTable({ data }: { data: EffectiveStats }) {
  const { shown, more } = useMore(data.same_company);
  if (!data.same_company.length && !data.reapplied) return <div className="eff-empty">None</div>;
  return (
    <div className="eff-table-box">
      <div className="eff-scroll">
        <table className="eff-table">
          <thead>
            <tr>
              <th scope="col" className="c-co">Company</th>
              <th scope="col" className="c-n">Applied</th>
              <th scope="col" className="c-n">Removed</th>
              <th scope="col">Roles</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((g) => (
              <tr key={g.items[0]!.id}>
                <th scope="row" className="c-co">{g.company || "–"}</th>
                <td className="c-n">{g.applications}×</td>
                <td className="c-n eff-minus">−{g.removed}</td>
                <td className="eff-dim">{[...new Set(g.items.map((i) => i.title))].join(", ")}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {more || data.reapplied ? (
        <div className="eff-table-foot">
          {more ?? <span />}
          {data.reapplied ? <span className="eff-dim">+{data.reapplied} reapplication{data.reapplied > 1 ? "s" : ""} to the same posting</span> : null}
        </div>
      ) : null}
    </div>
  );
}
