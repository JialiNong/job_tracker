## Matching source of truth

- The model only **labels** a job (`packages/matching`, rules in [`docs/matching_rules.md`](../../../../docs/matching_rules.md)) and looks up the company; **code** turns labels into a score with `MATCH_WEIGHTS` in `packages/matching/src/weights.ts`.
- Candidate CV lives in `docs/user_profile.md` (gitignored).
- Preference changes (e.g. "hardware lower") go into `MATCH_WEIGHTS`, not prompts. New label fields go into the matching schema **and** `matching_rules.md`.
- Backend policy: only explicit required / must / strong non-Node backend (`required_non_js`) fails; listed-only (`implied_non_js`) is a −1 gap; ideally / e.g. / duties / company stack pass.
- Validate rule or weight changes with `python3 scripts/tools/eval_matcher.py` (Tracker decisions) before shipping.
- Python `src/matching/evaluator.py` is the scrape-era port. Production ingest uses TypeScript. If you change weights or labels, keep both aligned until the Python path is gone.

## Pipeline mental model (do not confuse)

One-line funnel (must stay true in architecture + code):

> Title gates (exclude → TITLE_AUTO_PASS_KEYWORDS → AI title) → click detail → non-English JD discarded (even if completeness is incomplete) → English JD saved → matcher skips empty / incomplete / non-English desc → layer 1 model labels (hard fails quote the JD) → layer 2 company lookup (cached) → code score (`MATCH_WEIGHTS`) → ≥ threshold and company not in `MATCH_BLOCKED_COMPANIES` → tracker card.

### Two German-related gates

| Stage | Module | Question | Outcome |
|-------|--------|----------|---------|
| Scrape / ingest | `isNonEnglishJobDetail` (`packages/matching`) | Is the JD body non-English? | Do **not** save; count `german_filtered` |
| Match | layer 1 (`german_required` + quote) | Does an **English** JD require German as a must-have language? | Hard fail (score 1), `match_gate=german` |

Location / German company / “nice to have German” / plus / German-OR-English / basic German / “businesses speak German” in a since-clause must **not** fail the match gate.


## Updating docs/architecture.md

When a flow change lands: adjust the affected mermaid diagram(s) and tables, fix the one-line funnel summary at the bottom, keep Full vs Quick differences accurate, and keep the "two German-related gates" section accurate.
