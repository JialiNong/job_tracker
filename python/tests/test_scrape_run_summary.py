"""Scraper run counts (Telegram scrape summary) and the Indeed unloaded-card id guard."""
from __future__ import annotations

import io
import json
import unittest
from contextlib import redirect_stdout
from unittest import mock

from scrapers import indeed_scraper, run_summary


class RunSummaryTests(unittest.TestCase):
    def setUp(self):
        run_summary._counts.clear()

    def test_counts_and_line(self):
        run_summary.bump("cards")
        run_summary.bump("cards")
        run_summary.bump_title_skip("AI judged unrelated to target roles")
        run_summary.bump_title_skip("title excluded by filter")
        buf = io.StringIO()
        with redirect_stdout(buf):
            run_summary.print_summary()
        line = buf.getvalue().strip()
        self.assertTrue(line.startswith(run_summary.SUMMARY_PREFIX))
        self.assertEqual(
            json.loads(line[len(run_summary.SUMMARY_PREFIX):]),
            {"cards": 2, "ai_unrelated": 1, "title_excluded": 1},
        )

    def test_unknown_key_raises(self):
        with self.assertRaises(ValueError):
            run_summary.bump("nope")


class FakeCard:
    """extract_card_fields stand-in: returns queued reads in order."""

    def __init__(self):
        self.evaluated = 0

    def evaluate(self, _script):
        self.evaluated += 1


class IndeedCardIdTests(unittest.TestCase):
    def setUp(self):
        indeed_scraper._RUN_CARD_IDS.clear()
        self.pause = mock.patch.object(indeed_scraper, "pause", lambda *a, **k: None)
        self.pause.start()

    def tearDown(self):
        self.pause.stop()
        indeed_scraper._RUN_CARD_IDS.clear()

    def read(self, reads, scroll_timed_out):
        card = FakeCard()
        with mock.patch.object(indeed_scraper, "extract_card_fields", side_effect=reads), \
                redirect_stdout(io.StringIO()):
            return indeed_scraper._read_card(card, 0, scroll_timed_out), card

    def test_no_reread_when_loaded(self):
        (fields, card) = self.read([("Frontend Engineer", "aaa", "u")], False)
        self.assertEqual(fields, ("Frontend Engineer", "aaa", "u"))
        self.assertEqual(card.evaluated, 0)

    def test_reread_after_scroll_timeout(self):
        reads = [("Frontend Engineer", "789abcdef0123456", "x"), ("Frontend Engineer", "realid", "u")]
        (fields, card) = self.read(reads, True)
        self.assertEqual(fields[1], "realid")
        self.assertEqual(card.evaluated, 1)

    def test_reread_when_id_belongs_to_another_title(self):
        indeed_scraper._RUN_CARD_IDS["789abcdef0123456"] = "Product Engineer Backend (Go)"
        reads = [("Software Engineer", "789abcdef0123456", "x"), ("Software Engineer", "realid", "u")]
        (fields, _card) = self.read(reads, False)
        self.assertEqual(fields[1], "realid")

    def test_id_taken_by_other_title(self):
        indeed_scraper._RUN_CARD_IDS["abc"] = "Frontend  Engineer"
        self.assertFalse(indeed_scraper._id_taken_by_other_title("abc", "frontend engineer"))
        self.assertTrue(indeed_scraper._id_taken_by_other_title("abc", "Backend Engineer"))
        self.assertFalse(indeed_scraper._id_taken_by_other_title("new", "Backend Engineer"))


if __name__ == "__main__":
    unittest.main()
