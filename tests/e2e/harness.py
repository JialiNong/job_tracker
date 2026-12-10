"""
E2E harness: throwaway MongoDB + the real web server + headless Chrome.

Nothing here can reach your real data:
  - mongod runs on a random local port with a temp --dbpath, deleted after
  - the server gets MONGO_URI=127.0.0.1:<that port> and DATABASE_NAME=job_scraper_e2e
    (load_dotenv never overrides env that is already set, so .env is ignored)
  - OPENAI / Telegram keys are blanked, so no AI call or push can happen
  - check_isolated() refuses to run if any of that is not true
"""
from __future__ import annotations

import atexit
import os
import shutil
import socket
import subprocess
import sys
import tempfile
import time
import unittest
import urllib.request
from datetime import datetime, timedelta
from pathlib import Path

import bcrypt
from bson import ObjectId
from pymongo import MongoClient

try:
    from playwright.sync_api import sync_playwright
except ImportError:  # pragma: no cover
    sync_playwright = None

ROOT = Path(__file__).resolve().parents[2]
DB_NAME = "job_scraper_e2e"
USERNAME = "e2e"
PASSWORD = "e2e-password"
AGENT_TOKEN = "e2e-agent-token"

# Fixed ids so tests can address cards directly (#card-<id>)
PENDING_ID = ObjectId("65f000000000000000000001")    # Not Applied, no timeline
APPLIED_ID = ObjectId("65f000000000000000000002")    # Applied yesterday
DELETE_ID = ObjectId("65f000000000000000000003")     # Used by the delete test
UNMATCHED_ID = ObjectId("65f0000000000000000000a1")  # jobs doc, score 4.0
TIMEOUT_ID = ObjectId("65f0000000000000000000b1")    # timeout_jobs doc


def _free_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def find_mongod() -> str | None:
    found = shutil.which("mongod")
    if found:
        return found
    for candidate in ("/opt/homebrew/bin/mongod", "/usr/local/bin/mongod"):
        if os.path.exists(candidate):
            return candidate
    return None


def _wait(check, what: str, timeout: float = 30.0):
    deadline = time.time() + timeout
    last = None
    while time.time() < deadline:
        try:
            if check():
                return
        except Exception as exc:  # not up yet
            last = exc
        time.sleep(0.2)
    raise RuntimeError(f"Timed out waiting for {what} ({last})")


class Mongo:
    """A mongod process on a temp dir; stop() deletes everything."""

    def __init__(self):
        binary = find_mongod()
        if not binary:
            raise RuntimeError("mongod not found (brew install mongodb/brew/mongodb-community)")
        self.dir = tempfile.mkdtemp(prefix="job_scraper_e2e_mongo_")
        self.port = _free_port()
        self.uri = f"mongodb://127.0.0.1:{self.port}/"
        self.proc = subprocess.Popen(
            [binary, "--dbpath", self.dir, "--port", str(self.port), "--bind_ip", "127.0.0.1",
             "--logpath", os.path.join(self.dir, "mongod.log")],
            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
        )
        self.client = MongoClient(self.uri, serverSelectionTimeoutMS=500)
        _wait(lambda: self.client.admin.command("ping"), "mongod")
        self.db = self.client[DB_NAME]

    def stop(self):
        self.client.close()
        self.proc.terminate()
        try:
            self.proc.wait(timeout=10)
        except subprocess.TimeoutExpired:
            self.proc.kill()
        shutil.rmtree(self.dir, ignore_errors=True)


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


class MongoStore:
    """The throwaway database the e2e tests seed and check, current stack.

    Tests never touch the driver directly: they call these methods, so the
    Next.js + Postgres stack can plug in its own store with the same names
    (set E2E_STORE=package.module:Class). Documents come back in the Tracker's
    field names (job_id, status, application_timeline, ...).
    """

    def __init__(self):
        self.mongo = Mongo()
        self.db = self.mongo.db
        self.uri = self.mongo.uri

    def seed(self):
        seed(self.db)

    def tracker_job(self, job_oid):
        return self.db.matched_jobs.find_one({"_id": job_oid})

    def tracker_job_by_job_id(self, job_id):
        return self.db.matched_jobs.find_one({"job_id": job_id})

    def tracker_job_count(self) -> int:
        return self.db.matched_jobs.count_documents({})

    def set_tracker_fields(self, job_oid, fields: dict):
        self.db.matched_jobs.update_one({"_id": job_oid}, {"$set": fields})

    def scraped_job(self, job_id, source=None):
        query = {"job_id": job_id}
        if source:
            query["source"] = source
        return self.db.jobs.find_one(query)

    def scraped_job_count(self, job_id) -> int:
        return self.db.jobs.count_documents({"job_id": job_id})

    def add_scraped_job(self, doc: dict):
        self.db.jobs.insert_one(dict(doc))

    def timeout_job(self, doc_oid):
        return self.db.timeout_jobs.find_one({"_id": doc_oid})

    def stop(self):
        self.mongo.stop()


def _load_store():
    spec = os.getenv("E2E_STORE", "").strip()
    if not spec:
        return MongoStore()
    module_name, _, cls_name = spec.partition(":")
    import importlib
    return getattr(importlib.import_module(module_name), cls_name)()


class Stack:
    """Store + server under test.

    Default: MongoStore + the Flask app as a subprocess. With E2E_BASE_URL the
    tests drive an already running server instead (it must use the store's
    database); E2E_STORE picks the store implementation.
    """

    def __init__(self, extra_env: dict | None = None):
        self.store = _load_store()
        self.server = None
        external = os.getenv("E2E_BASE_URL", "").strip()
        try:
            if external:
                self.base = external.rstrip("/")
            else:
                self.server = Server(self.store.uri, extra_env=extra_env)
                self.base = self.server.base
        except Exception:
            self.store.stop()
            raise

    def stop(self):
        if self.server:
            self.server.stop()
        self.store.stop()


class Server:
    """The real entry point (src/web/web_app.py) as a subprocess."""

    def __init__(self, mongo_uri: str, extra_env: dict | None = None):
        self.port = _free_port()
        self.base = f"http://127.0.0.1:{self.port}"
        self.env = {
            **os.environ,
            "MONGO_URI": mongo_uri,
            "DATABASE_NAME": DB_NAME,
            "TRACKER_USERNAME": USERNAME,
            "TRACKER_PASSWORD_HASH": bcrypt.hashpw(PASSWORD.encode(), bcrypt.gensalt(4)).decode(),
            "FLASK_SECRET_KEY": "e2e-secret",
            "FLASK_ENV": "development",  # plain-HTTP cookies on localhost
            "AGENT_API_TOKEN": AGENT_TOKEN,
            "OPENAI_API_KEY": "",
            "TELEGRAM_BOT_TOKEN": "",
            "TELEGRAM_CHAT_ID": "",
            "PYTHONUNBUFFERED": "1",
            **(extra_env or {}),
        }
        check_isolated(self.env)
        self.log_path = os.path.join(tempfile.gettempdir(), f"job_scraper_e2e_server_{self.port}.log")
        self.log = open(self.log_path, "w")
        self.proc = subprocess.Popen(
            [sys.executable, "src/web/web_app.py", "--port", str(self.port)],
            cwd=ROOT, env=self.env, stdout=self.log, stderr=subprocess.STDOUT,
        )

        def up():
            if self.proc.poll() is not None:
                raise RuntimeError(f"server exited, see {self.log_path}")
            return urllib.request.urlopen(self.base + "/health", timeout=1).status == 200

        _wait(up, "web server")

    def stop(self):
        self.proc.terminate()
        try:
            self.proc.wait(timeout=10)
        except subprocess.TimeoutExpired:
            self.proc.kill()
        self.log.close()


def check_isolated(env: dict):
    """Hard stop if the server could touch anything but the throwaway DB."""
    uri = env.get("MONGO_URI", "")
    if not uri.startswith("mongodb://127.0.0.1:"):
        raise RuntimeError(f"E2E refused: MONGO_URI must be the local throwaway mongod, got {uri!r}")
    if not env.get("DATABASE_NAME", "").endswith("_e2e"):
        raise RuntimeError("E2E refused: DATABASE_NAME must end with _e2e")
    if env.get("OPENAI_API_KEY") or env.get("TELEGRAM_BOT_TOKEN"):
        raise RuntimeError("E2E refused: AI / Telegram keys must be blank")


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
# start a new next/mongod for every TestCase class.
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
    if not os.getenv("E2E_STORE"):
        return  # Flask fallback: no React
    goto = page.goto

    def goto_hydrated(url, **kwargs):
        response = goto(url, **kwargs)
        page.wait_for_function(HYDRATED_JS)
        return response

    page.goto = goto_hydrated


@unittest.skipIf(sync_playwright is None, "playwright is not installed")
@unittest.skipIf(not os.getenv("E2E_STORE") and find_mongod() is None, "mongod is not installed")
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
