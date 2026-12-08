"""Shared test helpers: paths into the skill folder in this repo."""
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def skill(name):
    return ROOT / f"snoozey-{name}"
