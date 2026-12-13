/**
 * In-page measurements for the UI layout check (run with page.evaluate).
 * They read boxes and computed styles only; nothing here changes the page.
 */
import type { Page } from "@playwright/test";

export interface SelectStyle { h: number; pad: string; appearance: string; fontSize: string }

/** One snapshot of the overlays, drawers and controls the layout contracts care about. */
function readMetrics() {
  const $ = (id: string) => document.getElementById(id);
  const pop = $("filterPop");
  const fScrim = $("filterScrim");
  const pScrim = $("panelScrim");
  const body = document.querySelector<HTMLElement>(".card.expanded .card-body");
  const bar = document.querySelector<HTMLElement>(".batch-fetch-bar.select-mode");
  const tl = document.querySelector<HTMLElement>(".tl-modal-backdrop");
  const box = (el: HTMLElement | null) => (el && !el.hidden ? el.getBoundingClientRect().toJSON() as DOMRect : null);
  const inView = (b: DOMRect | null) =>
    !!b && b.left >= -1 && b.right <= innerWidth + 1 && b.top >= -1 && b.bottom <= innerHeight + 1
      && b.width > 0 && b.height > 0;
  const popBox = box(pop);
  const bodyBox = body ? body.getBoundingClientRect().toJSON() as DOMRect : null;
  const selectStyle = (sel: string) => {
    const el = document.querySelector(sel);
    if (!el) return null;
    const cs = getComputedStyle(el);
    return {
      h: Math.round(el.getBoundingClientRect().height),
      pad: cs.padding,
      appearance: cs.appearance || cs.getPropertyValue("-webkit-appearance"),
      fontSize: cs.fontSize,
    };
  };
  const insidePop = (groupId: string) => {
    const group = $(groupId);
    const [a, b] = group ? [...group.querySelectorAll("input")] : [];
    if (!pop || pop.hidden || !group || group.classList.contains("hidden-filter")) return null;
    const pb = pop.getBoundingClientRect();
    const inside = (el: Element | undefined) => {
      if (!el) return false;
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0
        && r.left >= pb.left - 1 && r.right <= pb.right + 1 && r.top >= pb.top - 1 && r.bottom <= pb.bottom + 1;
    };
    return inside(a) && inside(b) && inside(group) && pop.scrollWidth <= pop.clientWidth + 1;
  };
  const follows = (a: Element | null, b: Element | null) =>
    !!(a && b && (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING));

  return {
    vw: innerWidth, vh: innerHeight,
    scrollW: document.documentElement.scrollWidth,
    clientW: document.documentElement.clientWidth,
    lock: document.documentElement.classList.contains("ui-lock"),
    popHidden: !pop || pop.hidden,
    popPos: pop ? getComputedStyle(pop).position : null,
    popBox, popInView: inView(popBox),
    filterScrimHidden: !fScrim || fScrim.hidden,
    panelScrimHidden: !pScrim || pScrim.hidden,
    expanded: !!document.querySelector(".card.expanded"),
    bodyInView: inView(bodyBox),
    bodyTop: body ? getComputedStyle(body).top : null,
    bodyZ: body ? getComputedStyle(body).zIndex : null,
    filterBtn: $("filterBtn")?.textContent ?? "",
    customDateHidden: !$("customDateGroup") || $("customDateGroup")!.classList.contains("hidden-filter"),
    customScoreHidden: !$("customScoreGroup") || $("customScoreGroup")!.classList.contains("hidden-filter"),
    customDateInPop: insidePop("customDateGroup"),
    customScoreInPop: insidePop("customScoreGroup"),
    batchVisible: !!(bar && getComputedStyle(bar).display !== "none"),
    batchInView: inView(bar ? bar.getBoundingClientRect().toJSON() as DOMRect : null),
    tlVisible: !!tl,
    tlZ: tl ? getComputedStyle(tl).zIndex : null,
    jobStatus: selectStyle("#jobStatus"),
    recommendedBy: selectStyle("#recommendedBy"),
    timeoutsSelect: selectStyle(".toolbar select"),
    applicantPosInput: selectStyle(".card.expanded .applicant-pos-input"),
    replaceLinkInput: selectStyle(".card.expanded .replace-link-input"),
    headerScore: [...document.querySelectorAll(
      ".card.expanded .card-header .score-badge, .card.expanded .card-header .score-ring",
    )].filter((el) => getComputedStyle(el).display !== "none").length,
    localScore: document.querySelectorAll(".card.expanded .ai-local .score-ring").length,
    listRingBeforeTitle: (() => {
      const row = document.querySelector(".job-grid .card-row");
      if (!row) return false;
      return follows(row.querySelector(":scope > .score-ring"), row.querySelector(".row-title"));
    })(),
    statusOutline: (() => {
      const el = document.querySelector(".status-pill");
      if (!el) return null;
      const cs = getComputedStyle(el);
      return { bg: cs.backgroundColor, bw: cs.borderTopWidth };
    })(),
    countryInBody: document.querySelectorAll(".card.expanded .card-body .country-pill").length,
    applicantInProgress: (() => {
      const panel = document.querySelector(".card.expanded .progress-panel");
      if (!panel) return null;
      const ap = panel.querySelector(":scope > .applicant-pos-wrap");
      const notes = panel.querySelector(":scope > .notes-wrap");
      return {
        inPanel: !!ap,
        hasNotes: !!notes,
        apBeforeNotes: follows(ap, notes),
        inTrack: !!document.querySelector(".card.expanded .card-split-track .applicant-pos-wrap"),
      };
    })(),
    panelOrder: [...document.querySelectorAll(
      [".company-history", ".progress-panel", ".card-actions-row", ".recommend-reason", ".ai-local", ".job-description"]
        .map((c) => `.card.expanded .card-split-match > ${c}`).join(", "),
    )].map((el) => el.className.split(/\s+/)[0] ?? ""),
    panelApplied: !!document.querySelector(".card.expanded .card-actions-row .btn-applied"),
    summaryClamp: (() => {
      const el = document.querySelector(".card.expanded .ai-local-lead .card-summary");
      if (!el) return null;
      const cs = getComputedStyle(el);
      return { clamp: cs.getPropertyValue("-webkit-line-clamp"), overflow: cs.overflow };
    })(),
    companyChips: (() => {
      const field = document.querySelector(".search-field");
      const chips = [...document.querySelectorAll(".search-chip")];
      return {
        inSearch: chips.length > 0 && !!field && chips.every((c) => field.contains(c)),
        count: chips.length,
        toolbarOld: !!$("companyFilterChip"),
      };
    })(),
  };
}

export type Metrics = ReturnType<typeof readMetrics>;
export const metrics = (page: Page): Promise<Metrics> => page.evaluate(readMetrics);

/** The first card of the "Cards" board layout: what its face shows, and how it opens. */
function readCardsFace() {
  const vis = (el: Element | null) => {
    if (!el) return false;
    const cs = getComputedStyle(el);
    if (cs.display === "none" || cs.visibility === "hidden") return false;
    const r = el.getBoundingClientRect();
    return r.width > 1 && r.height > 1;
  };
  const card = document.querySelector(".job-grid.layout-cards .card");
  if (!card) return { hasCard: false } as const;
  const title = card.querySelector(".card-row .row-title") || card.querySelector(".card-title");
  const body = card.querySelector(".card-body");
  return {
    hasCard: true,
    expanded: card.classList.contains("expanded"),
    rowRing: vis(card.querySelector(".card-row .score-ring")),
    title: vis(title),
    titleSize: title ? parseFloat(getComputedStyle(title).fontSize) : 0,
    company: vis(card.querySelector(".row-company, .card-company")),
    locInSub: vis(card.querySelector(".card-row .row-sub .row-loc")),
    locInMeta: vis(card.querySelector(".card-row .row-meta .row-loc")),
    apply: vis(card.querySelector(".card-actions-row, a.btn-apply")),
    extra: vis(card.querySelector(".progress-panel, .reason-box, .card-meta")),
    rowVisible: vis(card.querySelector(".card-row")),
    drawer: body ? getComputedStyle(body).position === "fixed" : false,
    closer: vis(card.querySelector(".panel-close")),
    bodyTop: body ? getComputedStyle(body).top : null,
  };
}

export type CardsFace = Partial<Exclude<ReturnType<typeof readCardsFace>, { hasCard: false }>> & { hasCard: boolean };
export const cardsFace = (page: Page): Promise<CardsFace> => page.evaluate(readCardsFace);

/** Nav link href → target ("" = same tab). */
export const navTargets = (page: Page): Promise<Record<string, string>> =>
  page.evaluate(() => {
    const map: Record<string, string> = {};
    document.querySelectorAll(".nav a").forEach((a) => {
      map[a.getAttribute("href") ?? ""] = a.getAttribute("target") || "";
    });
    return map;
  });

/** Fit tags and the order of the details track (desktop drawer). */
export const detailsTrack = (page: Page) =>
  page.evaluate(() => {
    const body = document.querySelector(".card.expanded .card-body");
    const t = body?.querySelector(".fit-tags") ?? null;
    const desc = body?.querySelector(".job-description") ?? null;
    const track = body?.querySelector(".card-split-track");
    const kids = track ? [...track.children].map((el) => el.className) : [];
    if (t) t.scrollIntoView({ block: "center" });
    return {
      ok: t ? t.querySelectorAll(".fit-ok").length : 0,
      gap: t ? t.querySelectorAll(".fit-gap").length : 0,
      biz: t ? t.querySelectorAll(".fit-biz").length : 0,
      beforeDesc: !!(t && desc && (t.compareDocumentPosition(desc) & Node.DOCUMENT_POSITION_FOLLOWING)),
      replaceIdx: kids.findIndex((c) => c.includes("replace-link-wrap")),
      highlightsIdx: kids.findIndex((c) => c.includes("highlights-wrap")),
      dangerIdx: kids.findIndex((c) => c.includes("card-danger-row")),
    };
  });

export const PHONE_SELECT_PAD = "2px 32px 0px 8px";
export const PHONE_CTRL_H = 30;

/** The phone select recipe: --phone-ctrl-h tall, custom arrow padding, no native look, 16px (no iOS zoom). */
export function phoneSelectProblems(style: SelectStyle | null): string {
  if (!style) return "missing";
  const reasons: string[] = [];
  if (style.h !== PHONE_CTRL_H) reasons.push(`height ${style.h}px`);
  if (style.pad !== PHONE_SELECT_PAD) reasons.push(`padding ${style.pad}`);
  if (style.appearance !== "none") reasons.push(`appearance ${style.appearance}`);
  if (style.fontSize !== "16px") reasons.push(`font ${style.fontSize}`);
  return reasons.join(", ");
}

export function statusOutlined(info: Metrics["statusOutline"]): boolean {
  if (!info) return false;
  const bg = (info.bg || "").replace(/ /g, "");
  const bw = parseFloat(String(info.bw || "0")) || 0;
  return ["transparent", "rgba(0,0,0,0)", "rgb(0,0,0,0)"].includes(bg) && bw >= 1;
}

export function summaryUnclamped(info: Metrics["summaryClamp"]): boolean {
  if (!info) return false;
  return ["none", "unset", ""].includes(String(info.clamp || "").trim().toLowerCase());
}
