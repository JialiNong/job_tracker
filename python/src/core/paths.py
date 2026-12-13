"""Repo-relative paths. The package is installed editable, so python/src/ stays in the repo."""
from pathlib import Path

# python/src/core/paths.py -> parents[3] is the repo root (config/, docs/, logs/, .env)
PROJECT_ROOT = Path(__file__).resolve().parents[3]
