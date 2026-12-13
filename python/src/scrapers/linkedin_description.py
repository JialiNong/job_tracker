"""
LinkedIn About-the-job (JD) extraction for the search panel and /jobs/view.

Split out of linkedin_scraper.py; that module re-exports these names.
"""
import re

from core.browser import pause, safe_text
from core.text import strip_html

_LINKEDIN_SEE_MORE = (
    'button:has-text("See more")',
    'button:has-text("Show more")',
    'button:has-text("Mehr anzeigen")',
    "button.show-more-less-html__button",
    'button[aria-label*="see more" i]',
    'button[aria-label*="Show more" i]',
    'button[aria-label*="Mehr anzeigen" i]',
    'button[aria-expanded="false"]',
)

_SIMILAR_JOBS_SPLIT = re.compile(
    r"(?:^|\n)\s*(?:Similar jobs|People also viewed|"
    r"Mehr ähnliche Jobs|Ähnliche Jobs)\s*(?:\n|$)",
    re.I,
)

# SDUI About-the-job heading text (English / German UI).
_ABOUT_THE_JOB_HEADINGS = (
    "About the job",
    "Info zum Job",
    "Über den Job",
    "Über die Stelle",
)

# Since 2026-12 the SDUI About-the-job block has a random UUID componentkey
# (JobDetails_AboutTheJob_{id} is gone). Anchor on the JD text box whose
# nearest preceding <h2> is the About-the-job heading. This skips the
# About-the-company text box, which uses the same data-testid.
LINKEDIN_ABOUT_THE_JOB_XPATH = (
    "xpath=//*[@data-testid='expandable-text-box']"
    "[preceding::h2[1]["
    + " or ".join(f"normalize-space()='{h}'" for h in _ABOUT_THE_JOB_HEADINGS)
    + "]]"
)

# Trailing "… more" / "… mehr" label of the inline expand button, which
# sits inside the expandable text box.
_EXPAND_LABEL_SUFFIX = re.compile(
    r"\s*…\s*(?:see\s+|show\s+)?(?:more|mehr(?:\s+anzeigen)?)\s*$", re.I
)


def linkedin_job_panel_selector(job_id: str) -> str:
    """Any per-job SDUI component (AboutTheCompany, PremiumInsights, ...)."""
    return f'[componentkey^="JobDetails"][componentkey$="_{job_id}"]'


def linkedin_description_selectors(job_id: str = "") -> list:
    """About-the-job selectors only — never the whole details column."""
    selectors = []
    if job_id:
        selectors.extend(
            [
                f'[componentkey="JobDetails_AboutTheJob_{job_id}"]',
                f"#JobDetails_AboutTheJob_jobs_{job_id}",
                f'[id="JobDetails_AboutTheJob_jobs_{job_id}"]',
            ]
        )
    selectors.extend(
        [
            LINKEDIN_ABOUT_THE_JOB_XPATH,
            '[componentkey*="JobDetails_AboutTheJob"]',
            "[id*='JobDetails_AboutTheJob']",
            ".jobs-description-content__text",
            ".jobs-description__content",
            ".jobs-box__html-content",
            "#job-details",
            # Public / logged-out /jobs/view pages
            ".show-more-less-html",
            ".show-more-less-html__markup",
            ".description__text",
            "section.description",
        ]
    )
    return selectors


def _trim_linkedin_sidebar(text: str) -> str:
    """Drop similar-jobs / people-also-viewed blocks after the posting."""
    if not text:
        return ""
    text = _SIMILAR_JOBS_SPLIT.split(text, maxsplit=1)[0].strip()
    return _EXPAND_LABEL_SUFFIX.sub("", text).strip()


def _locator_description_text(loc) -> str:
    text = (safe_text(loc, timeout=5000) or "").strip()
    if text:
        return _trim_linkedin_sidebar(text)
    try:
        html = loc.inner_html(timeout=5000) or ""
    except Exception:
        html = ""
    return _trim_linkedin_sidebar(strip_html(html).strip())


def expand_linkedin_see_more(page, job_id: str = "") -> bool:
    """
    Expand a collapsed About-the-job 'See more' / 'Mehr anzeigen' control.

    Scoped to the posting body so similar-job cards are not clicked.
    """
    roots = linkedin_description_selectors(job_id)
    roots.append(
        '[data-sdui-screen="com.linkedin.sdui.flagshipnav.jobs.SemanticJobDetails"]'
    )
    for root_sel in roots:
        try:
            root = page.locator(root_sel).first
            if root.count() == 0:
                continue
            for btn_sel in _LINKEDIN_SEE_MORE:
                try:
                    btn = root.locator(btn_sel).first
                    if btn.count() == 0:
                        continue
                    if hasattr(btn, "is_visible") and not btn.is_visible():
                        continue
                    btn.click(timeout=2000)
                    pause(0.3, 0.6)
                    return True
                except Exception:
                    continue
        except Exception:
            continue
    return False


def extract_linkedin_description(page, job_id: str = "") -> str:
    """
    Pull JD text from the LinkedIn About-the-job region.

    Prefers JobDetails_AboutTheJob_{id}, then the SDUI About-the-job text
    box (only once the panel shows this job id), then classic fallbacks.
    Expands See more first. Does not return the whole SemanticJobDetails
    lazy-column (top-card chrome + truncated teaser + similar jobs).
    """
    expand_linkedin_see_more(page, job_id)

    for sel in linkedin_description_selectors(job_id):
        try:
            if (
                sel == LINKEDIN_ABOUT_THE_JOB_XPATH
                and job_id
                and page.locator(linkedin_job_panel_selector(job_id)).count() == 0
            ):
                # The heading anchor has no job id. Until the panel shows
                # this job, it may still hold the previous card's JD.
                continue
            loc = page.locator(sel).first
            if loc.count() == 0:
                continue
            text = _locator_description_text(loc)
            if text:
                return text
        except Exception:
            continue
    return ""
