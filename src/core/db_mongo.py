"""Storage for the browser scrapers: Postgres only (core/pg_store.py).

The module keeps its old name on purpose: the LinkedIn / Indeed scrapers
import their five save functions from `core.db_mongo`, and the scrapers are
left untouched. MongoDB itself is gone; every call goes to Postgres
(DATABASE_URL).
"""
from core.pg_store import (  # noqa: F401
    increment_scraper_stat,
    init_db,
    is_job_id_exists,
    save_job,
    save_timeout_job,
)
