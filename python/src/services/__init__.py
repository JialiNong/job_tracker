"""
Helpers shared by the scraper command lines.

Layering: CLI / tg → services → scrapers → core.
Importing any module here must work without Playwright, OpenAI or Lingua
installed: those are imported inside the functions that need them.
"""
