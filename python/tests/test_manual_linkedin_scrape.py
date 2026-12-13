"""Manual LinkedIn scrape uses /jobs/view (not a 24h search-results filter)."""
from __future__ import annotations

import unittest
from unittest.mock import patch


from scrapers.job_page import (  # noqa: E402
    linkedin_view_url,
    scrape_linkedin_job,
)

LI_ID = "4350206184"
LI_URL = f"https://www.linkedin.com/jobs/view/{LI_ID}/"
VIEW_URL = linkedin_view_url(LI_ID)
JD = (
    "Helsing is a defence AI company. The Autonomous Air System V&V team "
    "builds Software-in-the-Loop environments. You should apply if you have "
    "strong frontend design and coding experience with JavaScript and React."
)


class FakeLocator:
    def __init__(self, count: int = 0, text: str = ""):
        self._count = count
        self._text = text

    @property
    def first(self):
        return self

    def count(self):
        return self._count

    def inner_text(self, timeout=0):
        return self._text


class FakePage:
    def __init__(self, tree: dict, html: str = ""):
        self.tree = tree
        self.html = html
        self.gotos = []

    def goto(self, url, **kwargs):
        self.gotos.append(url)

    def wait_for_selector(self, sel, timeout=0):
        return True

    def locator(self, sel):
        return self.tree.get(sel, FakeLocator())

    def content(self):
        return self.html


class LinkedInViewUrlTests(unittest.TestCase):
    def test_canonical_view_url(self):
        self.assertEqual(VIEW_URL, LI_URL)
        self.assertNotIn("search-results", VIEW_URL)
        self.assertNotIn("f_TPR", VIEW_URL)


class ScrapeLinkedInJobTests(unittest.TestCase):
    def _page(self, **tree):
        defaults = {
            ".job-details-jobs-unified-top-card__job-title": FakeLocator(
                1, "Software Engineer - Frontend Autonomous Air System V&V"
            ),
            ".job-details-jobs-unified-top-card__company-name a": FakeLocator(
                1, "Helsing"
            ),
            ".job-details-jobs-unified-top-card__bullet": FakeLocator(
                1, "Munich, Bavaria, Germany"
            ),
        }
        defaults.update(tree)
        return FakePage(defaults)

    def test_navigates_to_view_url_not_search_results(self):
        page = self._page()
        with patch("scrapers.job_page.pause"), patch("scrapers.job_page.safe_text") as safe_text, patch(
            "scrapers.linkedin_scraper.extract_linkedin_description", return_value=JD
        ), patch("scrapers.job_page.extract_linkedin_job_id", return_value=LI_ID), patch(
            "scrapers.job_page.wait_for_job_content", return_value="ready"
        ):
            safe_text.side_effect = lambda loc, timeout=5000: loc._text
            job = scrape_linkedin_job(page, LI_URL)

        self.assertEqual(page.gotos, [VIEW_URL])
        self.assertTrue(job["description"])
        self.assertEqual(job["title"], "Software Engineer - Frontend Autonomous Air System V&V")
        self.assertEqual(job["company"], "Helsing")
        self.assertEqual(job["location"], "Munich, Bavaria, Germany")
        self.assertEqual(job["job_id"], LI_ID)
        self.assertEqual(job["source"], "linkedin")
        self.assertEqual(job["link"], VIEW_URL)

    def test_search_results_paste_still_opens_view(self):
        page = self._page()
        search = (
            f"https://www.linkedin.com/jobs/search-results/"
            f"?currentJobId={LI_ID}&keywords=frontend&f_TPR=r86400"
        )
        with patch("scrapers.job_page.pause"), patch("scrapers.job_page.safe_text") as safe_text, patch(
            "scrapers.linkedin_scraper.extract_linkedin_description", return_value=JD
        ), patch("scrapers.job_page.extract_linkedin_job_id", return_value=LI_ID), patch(
            "scrapers.job_page.wait_for_job_content", return_value="ready"
        ):
            safe_text.side_effect = lambda loc, timeout=5000: loc._text
            scrape_linkedin_job(page, search)

        self.assertEqual(page.gotos, [VIEW_URL])

    def test_timeout_still_extracts_public_markup(self):
        page = FakePage(
            {
                "h1": FakeLocator(1, "Software Engineer - Frontend Autonomous Air System V&V"),
                ".topcard__org-name-link": FakeLocator(1, "Helsing"),
                ".topcard__flavor--bullet": FakeLocator(1, "Munich, Bavaria, Germany"),
            }
        )

        def boom(*args, **kwargs):
            raise TimeoutError("wait")

        page.wait_for_selector = boom
        with patch("scrapers.job_page.pause"), patch("scrapers.job_page.safe_text") as safe_text, patch(
            "scrapers.linkedin_scraper.extract_linkedin_description",
            return_value="",
        ), patch(
            "scrapers.job_page._extract_main_text_from_html",
            return_value=JD,
        ), patch("scrapers.job_page.extract_linkedin_job_id", return_value=LI_ID), patch(
            "scrapers.job_page.wait_for_job_content", return_value="timeout"
        ):
            safe_text.side_effect = lambda loc, timeout=5000: loc._text
            job = scrape_linkedin_job(page, LI_URL)

        self.assertEqual(job["title"], "Software Engineer - Frontend Autonomous Air System V&V")
        self.assertEqual(job["company"], "Helsing")
        self.assertIn("Helsing is a defence AI company", job["description"])

    def test_empty_page_returns_warning_not_none(self):
        page = FakePage({})
        with patch("scrapers.job_page.pause"), patch("scrapers.job_page.safe_text") as safe_text, patch(
            "scrapers.linkedin_scraper.extract_linkedin_description",
            return_value="",
        ), patch(
            "scrapers.job_page._extract_main_text_from_html",
            return_value="",
        ), patch(
            "scrapers.job_page._fallback_page_text",
            return_value="",
        ), patch("scrapers.job_page.extract_linkedin_job_id", return_value=LI_ID), patch(
            "scrapers.job_page.wait_for_job_content", return_value="timeout"
        ):
            safe_text.side_effect = lambda loc, timeout=5000: ""
            job = scrape_linkedin_job(page, LI_URL)

        self.assertIsNotNone(job)
        self.assertEqual(job["description"], "")
        self.assertIn("empty", job["scrape_warning"].lower())


if __name__ == "__main__":
    unittest.main()
