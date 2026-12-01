"""Telegram /linkedin and /indeed argument parsing (single-lane scrape)."""
from __future__ import annotations

import os
import unittest

os.environ.setdefault("TELEGRAM_ALLOWED_USER_ID", "1")
os.environ.setdefault("TELEGRAM_BOT_TOKEN", "test-token")

from tg.bot import (  # noqa: E402
    INDEED_USAGE,
    LINKEDIN_USAGE,
    _parse_single_lane_args,
)


class LinkedInArgsTests(unittest.TestCase):
    def test_defaults(self):
        self.assertEqual(
            _parse_single_lane_args("linkedin", []),
            (["--only", "linkedin"], "last 24h", None),
        )

    def test_hours_and_pages(self):
        args, window, err = _parse_single_lane_args("linkedin", ["48", "2"])
        self.assertIsNone(err)
        self.assertEqual(args, ["--only", "linkedin", "--hours", "48", "--pages", "2"])
        self.assertEqual(window, "last 48h, 2 pages/keyword")

    def test_fractional_hours(self):
        args, _, err = _parse_single_lane_args("linkedin", ["12.5"])
        self.assertIsNone(err)
        self.assertEqual(args[-2:], ["--hours", "12.5"])

    def test_rejects_bad_input(self):
        for bad in (["0"], ["-3"], ["abc"], ["inf"], ["nan"], ["24", "0"], ["24", "1.5"], ["24", "2", "9"]):
            with self.subTest(bad=bad):
                self.assertEqual(_parse_single_lane_args("linkedin", bad)[2], LINKEDIN_USAGE)


class IndeedArgsTests(unittest.TestCase):
    def test_defaults(self):
        self.assertEqual(
            _parse_single_lane_args("indeed", None),
            (["--only", "indeed"], "last 1 day", None),
        )

    def test_days_and_pages(self):
        args, window, err = _parse_single_lane_args("indeed", ["3", "1"])
        self.assertIsNone(err)
        self.assertEqual(args, ["--only", "indeed", "--days", "3", "--pages", "1"])
        self.assertEqual(window, "last 3 days, 1 page/keyword")

    def test_rejects_days_indeed_does_not_offer(self):
        for bad in (["2"], ["5"], ["0"], ["x"], ["3", "-1"]):
            with self.subTest(bad=bad):
                self.assertEqual(_parse_single_lane_args("indeed", bad)[2], INDEED_USAGE)


if __name__ == "__main__":
    unittest.main()
