"""
Per-run card counts for the Telegram scrape summary.

The scrapers bump a key at each decision for a card (title excluded,
already stored, saved, ...). At exit one machine-readable line is printed:

    RUN_SUMMARY {"cards": 184, "title_excluded": 104, ...}

`pnpm pipeline scrape` reads that line from the scraper log and sends the
numbers to Telegram (packages/pipeline/src/scrape-summary.ts). Keys must
stay in step with that file.
"""
from __future__ import annotations

import atexit
import json
from collections import Counter

SUMMARY_PREFIX = "RUN_SUMMARY "

KEYS = (
    "cards",           # cards read on result pages
    "no_id",           # no job id on the card
    "unreliable_id",   # id reused by another title (card not loaded), skipped
    "title_excluded",  # title blacklist / no target keyword
    "ai_unrelated",    # AI title check said unrelated
    "already_stored",  # job id already in the DB
    "clicked",         # opened the detail page
    "non_english",     # JD not English, not saved
    "detail_timeout",  # detail page did not load; saved to Timeouts
    "saved",           # new job saved
    "errors",          # other per-card errors
)

_counts: Counter[str] = Counter()


def bump(key: str) -> None:
    if key not in KEYS:
        raise ValueError(f"Unknown run summary key: {key}")
    _counts[key] += 1


def bump_title_skip(reason: str) -> None:
    """should_skip_title_before_click() reason -> ai_unrelated or title_excluded."""
    bump("ai_unrelated" if "AI judged unrelated" in reason else "title_excluded")


def counts() -> dict[str, int]:
    return dict(_counts)


def print_summary() -> None:
    print(SUMMARY_PREFIX + json.dumps(counts(), sort_keys=True), flush=True)


def install() -> None:
    """Call from a scraper's main(): print the line at exit, also after an uncaught error."""
    atexit.register(print_summary)
