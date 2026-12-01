"""Incomplete JD detection and LinkedIn About-the-job extraction."""
from __future__ import annotations

import sys
import unittest
from unittest.mock import MagicMock, patch


sys.modules.setdefault("playwright", MagicMock())
sys.modules.setdefault("playwright.sync_api", MagicMock())

from core.jd_quality import (  # noqa: E402
    MIN_COMPLETE_JOB_DESCRIPTION_CHARS,
    assess_job_description,
    is_complete_job_description,
    is_usable_job_description,
)
from core.language import is_non_english_job_detail  # noqa: E402
from scrapers.linkedin_scraper import (  # noqa: E402
    expand_linkedin_see_more,
    extract_linkedin_applicants,
    LINKEDIN_ABOUT_THE_JOB_XPATH,
    extract_linkedin_description,
    linkedin_description_selectors,
    linkedin_job_panel_selector,
    parse_linkedin_applicants,
)


FULL_JD = (
    "Snke is hiring a Senior Software Engineer - Full Stack in Munich. "
    "You will build TypeScript and React applications on AWS with CDK. "
    "We run product squads, own CI/CD, and ship health-tech features weekly. "
    "Excellent English skills, German is a plus. "
    "Requirements: several years of web engineering, TypeScript, React, AWS. "
    "Nice to have: Terraform and data visualization experience with clinicians."
)


class FakeLocator:
    def __init__(
        self,
        count: int = 0,
        text: str = "",
        html: str = "",
        visible: bool = True,
        children: dict | None = None,
    ):
        self._count = count
        self._text = text
        self._html = html
        self._visible = visible
        self._children = children or {}
        self.clicked = False

    @property
    def first(self):
        return self

    def count(self):
        return self._count

    def locator(self, sel):
        return self._children.get(sel, FakeLocator())

    def inner_text(self, timeout=0):
        return self._text

    def inner_html(self, timeout=0):
        return self._html

    def is_visible(self):
        return self._visible

    def click(self, timeout=0):
        self.clicked = True


class FakePage:
    def __init__(self, tree: dict):
        self.tree = tree

    def locator(self, sel):
        return self.tree.get(sel, FakeLocator())


class DescriptionAssessmentTests(unittest.TestCase):
    def test_empty_is_not_usable(self):
        self.assertFalse(is_usable_job_description("  hi  "))
        self.assertEqual(assess_job_description("  hi  ")["kind"], "empty")

    def test_chrome_only_is_incomplete(self):
        text = "About the job\nSee more\nSimilar jobs\nEasy Apply"
        result = assess_job_description(text, title="Engineer", company="Snke")
        self.assertEqual(result["kind"], "incomplete")
        self.assertFalse(is_complete_job_description(text, company="Snke"))

    def test_sidebar_heading_near_start_is_incomplete(self):
        text = "Similar jobs\n" + ("Other Company Engineer Munich\n" * 20)
        result = assess_job_description(
            text,
            title="Senior Software Engineer - Full Stack",
            company="Snke",
            source="linkedin",
        )
        self.assertEqual(result["kind"], "incomplete")

    def test_short_real_text_is_incomplete(self):
        text = "We build web apps with React and TypeScript in Munich."
        self.assertTrue(is_usable_job_description(text))
        self.assertLess(len(text), MIN_COMPLETE_JOB_DESCRIPTION_CHARS)
        self.assertEqual(assess_job_description(text)["kind"], "incomplete")

    def test_full_jd_is_complete(self):
        result = assess_job_description(
            FULL_JD,
            title="Senior Software Engineer - Full Stack",
            company="Snke",
            source="linkedin",
        )
        self.assertTrue(result["ok"])
        self.assertEqual(result["kind"], "ok")

    def test_company_missing_from_short_linkedin_text(self):
        text = (
            "About the job. Build great products with React. "
            "Similar jobs other firms listed here. " * 8
        )
        result = assess_job_description(
            text,
            title="Senior Software Engineer - Full Stack",
            company="Snke",
            source="linkedin",
        )
        self.assertEqual(result["kind"], "incomplete")

    def test_long_linkedin_jd_without_parent_company_name_is_complete(self):
        text = (
            "About the job\n"
            "SCAYLE is one of the fastest-growing enterprise commerce platforms. "
            "We are looking for a Senior Frontend Developer to own high-traffic "
            "storefronts for our customers, using JavaScript, TypeScript, Vue 3 "
            "and Nuxt 3, and to work with product managers on conversion.\n"
        ) * 4
        result = assess_job_description(
            text,
            title="Senior Frontend Engineer (m/f/d)",
            company="ABOUT YOU",
            source="linkedin",
        )
        self.assertTrue(result["ok"], result)

    def test_german_jd_is_non_english_even_when_company_name_differs(self):
        text = (
            "About the job\n"
            "Unternehmensbeschreibung\n"
            "SCAYLE ist eine der am schnellsten wachsenden Enterprise-Commerce-"
            "Plattformen der Welt und ermöglicht es Marken und Einzelhändlern, "
            "ihre D2C-Ambitionen zu verwirklichen. Wir suchen ab sofort eine:n "
            "Senior Frontend Developer, um unser dynamisches Engineering-Team "
            "zu verstärken. Entwicklung hochfrequentierter Benutzeroberflächen "
            "auf Basis von JavaScript, TypeScript, Vue 3 und Nuxt 3.\n"
        ) * 3
        skip, lang, share = is_non_english_job_detail(text)
        self.assertTrue(skip)
        self.assertEqual(lang, "de")
        self.assertGreater(share, 0.2)


class LinkedInExtractTests(unittest.TestCase):
    def test_selectors_prefer_about_the_job(self):
        sels = linkedin_description_selectors("4478768694")
        self.assertEqual(sels[0], '[componentkey="JobDetails_AboutTheJob_4478768694"]')
        self.assertTrue(any("lazy-column" in s for s in sels) is False)
        self.assertIn(".show-more-less-html__markup", sels)
        self.assertIn(".description__text", sels)

    @patch("scrapers.linkedin_description.pause")
    def test_extract_uses_about_the_job_not_lazy_column(self, _pause):
        about = FakeLocator(count=1, text=FULL_JD)
        lazy = FakeLocator(
            count=1,
            text="About the job\nSee more\nSimilar jobs\nOther Co card",
        )
        screen = FakeLocator(
            count=1,
            children={'"[data-testid="lazy-column"]"': lazy},
        )
        page = FakePage(
            {
                '[componentkey="JobDetails_AboutTheJob_4478768694"]': about,
                '[data-sdui-screen="com.linkedin.sdui.flagshipnav.jobs.SemanticJobDetails"]': screen,
            }
        )
        text = extract_linkedin_description(page, "4478768694")
        self.assertIn("TypeScript and React", text)
        self.assertNotIn("Similar jobs", text)

    @patch("scrapers.linkedin_description.pause")
    def test_see_more_inside_about_the_job_is_clicked(self, _pause):
        see_more = FakeLocator(count=1, visible=True)
        about = FakeLocator(
            count=1,
            text=FULL_JD,
            children={'button:has-text("See more")': see_more},
        )
        page = FakePage(
            {'[componentkey="JobDetails_AboutTheJob_4478768694"]': about}
        )
        self.assertTrue(expand_linkedin_see_more(page, "4478768694"))
        self.assertTrue(see_more.clicked)

    @patch("scrapers.linkedin_description.pause")
    def test_trims_similar_jobs_suffix(self, _pause):
        about = FakeLocator(
            count=1,
            text=FULL_JD + "\nSimilar jobs\nAcme Engineer Berlin",
        )
        page = FakePage(
            {'[componentkey="JobDetails_AboutTheJob_4478768694"]': about}
        )
        text = extract_linkedin_description(page, "4478768694")
        self.assertIn("German is a plus", text)
        self.assertNotIn("Acme Engineer", text)


    def test_selectors_include_heading_anchored_sdui_box(self):
        sels = linkedin_description_selectors("4494814887")
        self.assertIn(LINKEDIN_ABOUT_THE_JOB_XPATH, sels)
        self.assertIn("expandable-text-box", LINKEDIN_ABOUT_THE_JOB_XPATH)
        self.assertIn("About the job", LINKEDIN_ABOUT_THE_JOB_XPATH)
        # Job-specific legacy keys still win when LinkedIn serves them.
        self.assertLess(
            sels.index('[componentkey="JobDetails_AboutTheJob_4494814887"]'),
            sels.index(LINKEDIN_ABOUT_THE_JOB_XPATH),
        )

    @patch("scrapers.linkedin_description.pause")
    def test_extract_uuid_layout_strips_expand_label(self, _pause):
        box = FakeLocator(count=1, text=FULL_JD + "\n\n… more")
        page = FakePage(
            {
                LINKEDIN_ABOUT_THE_JOB_XPATH: box,
                linkedin_job_panel_selector("4494814887"): FakeLocator(count=1),
            }
        )
        text = extract_linkedin_description(page, "4494814887")
        self.assertTrue(text.endswith("clinicians."), text[-40:])
        self.assertNotIn("more", text[-10:])

    @patch("scrapers.linkedin_description.pause")
    def test_extract_skips_heading_box_until_panel_shows_job(self, _pause):
        stale = FakeLocator(count=1, text="Previous card JD " * 20)
        page = FakePage({LINKEDIN_ABOUT_THE_JOB_XPATH: stale})
        self.assertEqual(extract_linkedin_description(page, "4494814887"), "")

    def test_xpath_picks_about_the_job_box_not_about_the_company(self):
        from lxml import html as lxml_html

        dom = lxml_html.fromstring(
            "<div>"
            "<div><div><h2>About the job</h2></div>"
            "<div><span data-testid='expandable-text-box'>JD body</span></div></div>"
            "<div componentkey='JobDetails_AboutTheCompany_1'><h2>About the company</h2>"
            "<span data-testid='expandable-text-box'>Company blurb</span></div>"
            "</div>"
        )
        xpath = LINKEDIN_ABOUT_THE_JOB_XPATH[len("xpath="):]
        self.assertEqual([e.text for e in dom.xpath(xpath)], ["JD body"])

        german = lxml_html.fromstring(
            "<div><h2>Info zum Job</h2>"
            "<span data-testid='expandable-text-box'>Stellenbeschreibung</span></div>"
        )
        self.assertEqual([e.text for e in german.xpath(xpath)], ["Stellenbeschreibung"])

    def test_job_panel_selector_matches_per_job_keys(self):
        self.assertEqual(
            linkedin_job_panel_selector("42"),
            '[componentkey^="JobDetails"][componentkey$="_42"]',
        )


class LinkedInApplicantsTests(unittest.TestCase):
    def test_parse_from_classic_tertiary_blob(self):
        self.assertEqual(
            parse_linkedin_applicants("Posted 2 hours ago · 47 applicants · Hybrid"),
            "47 applicants",
        )

    def test_parse_early_applicant_phrases(self):
        self.assertEqual(
            parse_linkedin_applicants("Be among the first 25 applicants"),
            "Be among the first 25 applicants",
        )
        self.assertEqual(
            parse_linkedin_applicants("Be an early applicant"),
            "Be an early applicant",
        )
        self.assertEqual(
            parse_linkedin_applicants("Over 200 applicants"),
            "Over 200 applicants",
        )

    def test_parse_german_and_ignores_empty(self):
        self.assertEqual(parse_linkedin_applicants("Über 100 Bewerber"), "Über 100 Bewerber")
        self.assertEqual(parse_linkedin_applicants("  "), "")
        self.assertEqual(parse_linkedin_applicants(None), "")

    def test_extract_prefers_classic_selector(self):
        page = FakePage({
            ".job-details-jobs-unified-top-card__tertiary-description-container": FakeLocator(
                1, "Posted 1 day ago · Be among the first 25 applicants"
            ),
        })
        self.assertEqual(
            extract_linkedin_applicants(page),
            "Be among the first 25 applicants",
        )

    def test_extract_sdui_details_and_fallback(self):
        page = FakePage({
            '[data-sdui-screen="com.linkedin.sdui.flagshipnav.jobs.SemanticJobDetails"]': FakeLocator(
                1,
                "Frontend Engineer\nAcme\nBerlin\nOver 200 applicants\nAbout the job\n" + FULL_JD,
            ),
        })
        self.assertEqual(extract_linkedin_applicants(page), "Over 200 applicants")
        self.assertEqual(
            extract_linkedin_applicants(FakePage({}), fallback="Be an early applicant"),
            "Be an early applicant",
        )


if __name__ == "__main__":
    unittest.main()
