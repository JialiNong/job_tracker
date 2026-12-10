"""
E2E harness: the Next.js app + Postgres + headless Chrome.

The store and the server under test come from the environment, set by
./scripts/run_e2e_next.sh:
  - E2E_STORE picks the store implementation (e.g. pg_store:PostgresStore)
  - E2E_BASE_URL points at the already running Next.js server

Nothing here can reach your real data: the store is a throwaway test
database, and OPENAI / Telegram keys are blanked, so no AI call or push
can happen.
"""
from __future__ import annotations

import atexit
import os
import time
import unittest
from datetime import datetime, timedelta

try:
    from playwright.sync_api import sync_playwright
except ImportError:  # pragma: no cover
    sync_playwright = None


class ObjectId(str):
    """A 24-hex record id. pg_store writes it to the seed fixture as {"$oid": …}."""


USERNAME = "e2e"
PASSWORD = "e2e-password"
AGENT_TOKEN = "e2e-agent-token"

# Fixed ids so tests can address cards directly (#card-<id>)
PENDING_ID = ObjectId("65f000000000000000000001")    # Not Applied, no timeline
APPLIED_ID = ObjectId("65f000000000000000000002")    # Applied yesterday
DELETE_ID = ObjectId("65f000000000000000000003")     # Used by the delete test
UNMATCHED_ID = ObjectId("65f0000000000000000000a1")  # jobs doc, score 4.0
TIMEOUT_ID = ObjectId("65f0000000000000000000b1")    # timeout_jobs doc


def _matched(oid, title, company, **extra):
    now = datetime.now()
    doc = {
        "_id": oid, "title": title, "company": company, "location": "Berlin, Germany",
        "link": f"https://www.linkedin.com/jobs/view/{int(str(oid)[-6:], 16) + 4100000000}/",
        "job_id": str(int(str(oid)[-6:], 16) + 4100000000), "source": "linkedin",
        "description": "We build backend services in Node.js. " * 20,
        "match_score": 8.0, "summary": f"{title} summary", "status": "pending",
        "matched_at": now, "applied_at": None, "application_timeline": [],
        "notes": "", "application_qa": [], "highlights": [], "origin": "pipeline",
        "job_labels": {"stack": "Node.js, TypeScript", "stack_matched": ["Node.js", "TypeScript"],
                       "stack_missing": ["Kafka"]},
        "company_profile": {"business": f"{company} sells logistics software.", "vertical": "Logistics",
                            "product_type": "b2b_saas", "markets": "europe"},
    }
    doc.update(extra)
    return doc


def seed(db):
    """Reset the e2e database to a known state."""
    for name in db.list_collection_names():
        db.drop_collection(name)
    yesterday = datetime.now() - timedelta(days=1)
    db.matched_jobs.insert_many([
        _matched(PENDING_ID, "Backend Engineer", "Acme", applicants="Be among the first 25 applicants"),
        _matched(APPLIED_ID, "Node.js Developer", "Globex", status="applied", applied_at=yesterday,
                 application_timeline=[{"step": "applied", "at": yesterday}],
                 applicants="47 applicants", applicant_position=12),
        _matched(DELETE_ID, "Platform Engineer", "Initech", applicants="Over 200 applicants"),
    ])
    db.jobs.insert_many([
        {"job_id": "4100000003", "source": "linkedin", "title": "Platform Engineer", "company": "Initech"},
        {"_id": UNMATCHED_ID, "job_id": "4200000001", "source": "linkedin", "title": "Java Engineer",
         "company": "Umbrella", "location": "Munich, Germany",
         "link": "https://www.linkedin.com/jobs/view/4200000001/",
         "description": "Java and Spring required.", "match_score": 4.0,
         "matched_at": datetime.now(), "disqualification_reason": "Java backend required",
         "summary": "Java role", "applicants": "80 applicants"},
    ])
    db.timeout_jobs.insert_one({
        "_id": TIMEOUT_ID, "job_id": "4300000001", "source": "linkedin", "title": "Frontend Engineer",
        "company": "Hooli", "location": "Hamburg, Germany",
        "link": "https://www.linkedin.com/jobs/view/4300000001/",
        "review_status": "open", "timeout_count": 1, "created_at": datetime.now(),
    })


def _load_store():
    spec = os.getenv("E2E_STORE", "").strip()
    if not spec:
        raise RuntimeError(
            "E2E_STORE is not set: the e2e suite needs a store implementation "
            "(e.g. E2E_STORE=pg_store:PostgresStore). Run ./scripts/run_e2e_next.sh, "
            "which sets E2E_STORE and E2E_BASE_URL for you."
        )
    module_name, _, cls_name = spec.partition(":")
    import importlib
    return getattr(importlib.import_module(module_name), cls_name)()


class Stack:
    """Store + the server under test.

    Both come from the environment (see ./scripts/run_e2e_next.sh):
    E2E_STORE picks the store implementation, E2E_BASE_URL the already
    running server (it must use the store's database).
    """

    def __init__(self):
        self.store = _load_store()
        external = os.getenv("E2E_BASE_URL", "").strip()
        if not external:
            self.store.stop()
            raise RuntimeError(
                "E2E_BASE_URL is not set: the e2e suite drives an already running "
                "server. Run ./scripts/run_e2e_next.sh, which starts the Next.js "
                "server and sets E2E_BASE_URL for you."
            )
        self.base = external.rstrip("/")

    def stop(self):
        self.store.stop()


def launch_browser(playwright):
    """Installed Google Chrome (no download); falls back to Playwright's Chromium."""
    try:
        return playwright.chromium.launch(channel="chrome", headless=True)
    except Exception:
        return playwright.chromium.launch(headless=True)


UI_TIMEOUT_MS = 10_000


def wait_for(check, what: str, timeout: float = 10.0):
    """Poll until check() returns a truthy value (DB writes land after the click)."""
    deadline = time.time() + timeout
    while time.time() < deadline:
        value = check()
        if value:
            return value
        time.sleep(0.1)
    raise AssertionError(f"Timed out waiting for: {what}")


# One Stack + browser per process so splitting tests into page files does not
# start a new server for every TestCase class.
_session: dict = {}


def _stop_session():
    pw = _session.pop("pw", None)
    browser = _session.pop("browser", None)
    stack = _session.pop("stack", None)
    if browser is not None:
        browser.close()
    if pw is not None:
        pw.stop()
    if stack is not None:
        stack.stop()


def _ensure_session():
    if _session.get("stack") is not None:
        return
    stack = Stack()
    pw = sync_playwright().start()
    browser = launch_browser(pw)
    ctx = browser.new_context()
    page = ctx.new_page()
    page.goto(stack.base + "/login")
    page.fill("#username", USERNAME)
    page.fill("#password", PASSWORD)
    page.click(".btn-login")
    page.wait_for_url(stack.base + "/")
    _session.update(stack=stack, pw=pw, browser=browser, auth_state=ctx.storage_state())
    ctx.close()
    atexit.register(_stop_session)


HYDRATED_JS = """() => document.documentElement.dataset.hydrated === '1'
    || ['/login', '/logout'].includes(location.pathname)
    || document.contentType !== 'text/html'"""


def wait_hydrated_after_goto(page):
    """On the Next.js stack, make page.goto also wait until React has hydrated.

    A select changed before hydration is reset by React, so a test that acts
    right after the HTML loads is flaky on a slow machine (CI). The client apps
    set <html data-hydrated="1"> (useHydratedMarker); server-only pages skip it.
    """
    goto = page.goto

    def goto_hydrated(url, **kwargs):
        response = goto(url, **kwargs)
        page.wait_for_function(HYDRATED_JS)
        return response

    page.goto = goto_hydrated


@unittest.skipIf(sync_playwright is None, "playwright is not installed")
class E2ECase(unittest.TestCase):
    """Shared login session; each test gets a fresh page and a re-seeded DB."""

    @classmethod
    def setUpClass(cls):
        _ensure_session()
        cls.stack = _session["stack"]
        cls.store = cls.stack.store
        cls.base = cls.stack.base
        cls.browser = _session["browser"]
        cls.auth_state = _session["auth_state"]

    def setUp(self):
        self.store.seed()
        self.js_errors = []
        self.ctx = self.browser.new_context(storage_state=self.auth_state)
        self.ctx.set_default_timeout(UI_TIMEOUT_MS)
        self.page = self.ctx.new_page()
        self.page.on("pageerror", lambda err: self.js_errors.append(str(err)))
        wait_hydrated_after_goto(self.page)

    def tearDown(self):
        self.ctx.close()
        self.assertEqual(self.js_errors, [], "Uncaught JavaScript error on the page")

    def open_card(self, oid):
        """Deep-link to a Tracker card and wait until its body is visible."""
        self.page.goto(f"{self.base}/?open={oid}")
        progress = self.page.locator(f"#progress-{oid}")
        progress.wait_for(state="visible")
        return progress

    def confirm_modal(self):
        self.page.click(".tl-modal .tl-confirm")

    def cancel_modal(self):
        self.page.click(".tl-modal .tl-cancel")

    def confirm_time(self, value: str | None = None):
        """Save the datetime-local modal. value is YYYY-MM-DDTHH:MM (the input's value)."""
        field = self.page.locator("#tlDatetimeInput")
        field.wait_for(state="visible")
        if value:
            field.fill(value)
        self.page.click(".tl-modal .tl-confirm")

    def job(self, oid):
        return self.store.tracker_job(oid)

    def api_job(self, oid):
        """The JSON the Tracker card reads (highlights, Q&A, recommended_by, …)."""
        return self.ctx.request.get(f"{self.base}/api/jobs/{oid}").json()

    def make_link_only(self, oid, link=None):
        fields = {
            "title": "(Link only) linkedin", "company": "", "location": "", "description": "",
            "details_fetched_at": None, "analysis_state": "pending",
        }
        if link:
            fields.update(source="ats", link=link)
        self.store.set_tracker_fields(oid, fields)

    def settled_chip_counts(self, *statuses) -> dict:
        """
        Chip counts once the page agrees with the server.

        After a progress click the page bumps chips optimistically, then
        reloads them from /api/stats. Reading in between races that reload.
        """
        def matches():
            by_status = self.ctx.request.get(f"{self.base}/api/stats").json()["by_status"]
            want = {s: int(by_status.get(s) or 0) for s in statuses}
            shown = {
                s: self.page.locator(f"#cnt-{s}").inner_text().strip() for s in statuses
            }
            return want if all(shown[s] == str(want[s]) for s in statuses) else None

        return wait_for(matches, f"chips {statuses} match /api/stats")

    def assert_page_styled(self, page, path):
        """The page's external stylesheet (static/css/*.css) loaded and has rules."""
        rules = page.evaluate("""() => [...document.styleSheets]
            .filter(s => (s.href || '').includes('/static/css/'))
            .reduce((n, s) => n + s.cssRules.length, 0)""")
        self.assertGreater(rules, 0, f"{path}: static stylesheet missing or empty")
