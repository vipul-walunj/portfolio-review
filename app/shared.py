"""Paths, and the fund data that comes from Fund Finder."""
import json
import shutil
from pathlib import Path

import amfi  # noqa: F401  (imported from here by the other modules)

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "data"
CONFIG = ROOT / "config" / "models.json"
FUND_FINDER = ROOT.parent / "Fund Finder" / "data" / "dataset.json"
COPY = DATA / "dataset.json"


def dataset():
    """Fund Finder's latest data. A copy is kept so this app still works without it."""
    if FUND_FINDER.exists() and (not COPY.exists() or FUND_FINDER.stat().st_mtime > COPY.stat().st_mtime):
        DATA.mkdir(exist_ok=True)
        tmp = COPY.with_suffix(".tmp")
        shutil.copy2(FUND_FINDER, tmp)
        tmp.replace(COPY)
    if not COPY.exists():
        raise RuntimeError("No fund data yet. Keep the Fund Finder folder next to this one, "
                           "open it and press Refresh data, then start this app again.")
    return json.loads(COPY.read_text(encoding="utf-8"))
