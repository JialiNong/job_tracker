## Web UI (hard rule)

Apply whenever editing Tracker React (`apps/web/src/components`, `apps/web/src/app`) or `apps/web/public/static/css/*` — not only when the user mentions mobile.

Live UI is **React**. Styles still live in `apps/web/public/static/css/` (served as `/static/css/…`). Do not restyle with Tailwind or a new component library. TypeScript structure: [nextjs-typescript](../../nextjs-typescript/SKILL.md).

### Phone vs desktop interaction

Phones have **no hover**. Do not ship desktop-only affordances (`:hover` tooltips, hover-to-reveal detail, click-immediately-navigates) without a touch path.

| Desktop | Phone (default) |
|---------|-----------------|
| Hover shows detail / count / preview | Single tap shows the same detail |
| Click navigates or opens a filtered view | Double-tap (or an explicit link/button) navigates |
| Copy says “hover” | Copy says “tap” (`TOUCH_UI` / `POINT_VERB` / `[data-point-verb]`) |

Patterns already in the Tracker:

- Detect touch with `TOUCH_UI` / `@media (hover: none)` (not merely `max-width`)
- Dual hints: `.cal-hint-hover` / `.cal-hint-touch` (and similar) so copy matches the input mode
- Heatmap: tap → day panel; double-tap → that day’s applied filter; desktop keeps hover + click-to-open

When adding a new hover-driven control, implement the touch equivalent **in the same PR** and update visible hints.

### Unify control sizing (do not patch one button)

If the user points at one tall / short / uneven control on phone, **do not only fix that node**. Treat it as a density/token problem for the whole surface.

1. Prefer shared tokens — phone control height is `--phone-ctrl-h` in `apps/web/public/static/css/base.css` (currently `30px`).
2. Grep sibling controls on the same page and parallel pages (`/`, `/unmatched`, `/timeouts`, `/manual-apply`): toolbar buttons, selects, filter chips, Save/Add, close (×), batch bar, list row actions.
3. Remove one-off `min-height: 44px` (or similar) touch mins that fight the shared token unless there is an explicit a11y reason.
4. Verify ~375px width: controls should share one visual height rhythm, not a mix of “fixed this one” outliers.

Same idea for color/weight (e.g. pale Save buttons): match the established solid primary style across Save / Add / confirm actions, not only the button named in chat.

### UI chrome check (different layer from E2E)

`apps/web/e2e/tests` is for **data**: click a real Next.js flow, then assert Postgres. Do not put overlay / viewport / select-centering contracts there.

Run **`./scripts/check_ui.sh`** when the change can move pixels: `apps/web/public/static/css/**`, overlays / sheets / drawers / dropdowns, toolbar or filter layout, select styling, or React ids/classes the CSS targets. **Do not** run it for logic-only edits inside components (a new enum value, a label, a data field shown in an existing slot). It boots Next.js on the throwaway `tracker_test` Postgres (~30 s), never the real DB. CI also runs it on every push. It checks:

| Surface | Phone (~390×844) | Desktop (~1280×800) |
|---------|------------------|---------------------|
| Filters | fixed sheet in viewport, scrim, body lock, count label, custom date, Escape + tap-scrim close; selecting a preset closes the pop; Custom Time / Custom Score keep it open; date/score extras stay inside the panel | absolute dropdown, no scrim/lock, click-outside close; same select-closes / custom-stays-open / in-panel date contract |
| Job details | sheet in viewport, mask above it, tap scrim closes | side drawer (`top: 0`), no mask, page still scrolls |
| Log Job / Timeouts selects | shared `--phone-ctrl-h` recipe (appearance none, padding, 16px) | (phone recipe only) |
| Unmatched Filters | same sheet contract + custom score | — |
| Batch bar / timeline modal | bar stays on screen | datetime modal z-index above the drawer |
| Overview | Jobs status chips (`#statsBar`) hidden; they return on Jobs | same |

Look at the screenshots under the path the script prints (`/tmp/job-ui-chrome/` unless `UI_CHECK_OUT` is set). A green exit code is not a substitute for a visual miss (text sitting high, mask too faint).

If the script fails, fix the UI and re-run before finishing. Mention the result in the final report. A layout-only change does not need the page suite (`./scripts/run_tests.sh …`) locally; CI runs it on push.

The check drives the React app (Playwright project `ui`: `apps/web/e2e/ui/tracker-chrome.spec.ts`, in-page measurements in `metrics.ts`). Every contract is a soft assertion, so one run lists every failure. If you change ids/classes the CSS or the check depends on, update the check in the same change.

### First-load request order

On Tracker cold entry, **`/api/jobs` is critical path**. Chips (`/api/stats`) and Overview (journey / heatmap / locations / flow) load **after** the first job list. Do not reintroduce parallel `/api/stats` on init without a reason.

