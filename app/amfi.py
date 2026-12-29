"""AMFI downloads and category names. Copied from Fund Finder, without its refresh step.

If Fund Finder's category list changes, copy the change here too.
"""
import json
import os
import re
import subprocess
import tempfile
import time
from collections import defaultdict
from datetime import date, datetime, timedelta
from pathlib import Path

DATA = Path(__file__).resolve().parent.parent / "data"
NAV_URL = "https://portal.amfiindia.com/spages/NAVAll.txt"
HIST_URL = ("https://portal.amfiindia.com/DownloadNAVHistoryReport_Po.aspx"
            "?frmdt={}&todt={}")
MONTHS = 61  # 61 month-ends = 5 years of monthly returns

# AMFI currently publishes old and new SEBI category names side by side.
# Both must map to one peer group, or quartiles are computed on half a category.
CATEGORIES = {
    "Equity": {
        "Large Cap": ["Large Cap Fund"],
        "Large & Mid Cap": ["Large & Mid Cap Fund"],
        "Mid Cap": ["Mid Cap Fund"],
        "Small Cap": ["Small Cap Fund"],
        "Multi Cap": ["Multi Cap Fund"],
        "Flexi Cap": ["Flexi Cap Fund"],
        "Focused": ["Focused Fund"],
        "Value": ["Value Fund"],
        "Contra": ["Contra Fund"],
        "Dividend Yield": ["Dividend Yield Fund"],
        "ELSS (Tax Saver)": ["ELSS", "ELSS- Tax Saver Fund"],
        "Sectoral / Thematic": ["Sectoral/ Thematic", "Sectoral Fund", "Thematic Fund"],
    },
    "Hybrid": {
        "Aggressive Hybrid": ["Aggressive Hybrid Fund"],
        "Balanced Hybrid": ["Balanced Hybrid Fund"],
        "Conservative Hybrid": ["Conservative Hybrid Fund"],
        "Balanced Advantage": ["Dynamic Asset Allocation or Balanced Advantage",
                               "Balanced Advantage Fund/ Dynamic Asset Allocation"],
        "Multi Asset Allocation": ["Multi Asset Allocation", "Multi Asset Allocation Fund"],
        "Equity Savings": ["Equity Savings", "Equity Savings Fund"],
        "Arbitrage": ["Arbitrage Fund"],
    },
    "Debt": {
        "Overnight": ["Overnight Fund"],
        "Liquid": ["Liquid Fund"],
        "Money Market": ["Money Market Fund"],
        "Ultra Short Term": ["Ultra Short Duration Fund", "Ultra Short Term Fund"],
        "Ultra Short to Short Term (Low Duration)": ["Low Duration Fund",
                                                     "Ultra Short to Short Term Fund"],
        "Short Term": ["Short Duration Fund", "Short Term Fund"],
        "Medium Term": ["Medium Duration Fund", "Medium Term Fund"],
        "Medium to Long Term": ["Medium to Long Duration Fund", "Medium to Long Term Fund"],
        "Long Term": ["Long Duration Fund", "Long Term Fund"],
        "Dynamic Term (Dynamic Bond)": ["Dynamic Bond", "Dynamic Term Fund"],
        "Corporate Bond": ["Corporate Bond Fund"],
        "Banking & PSU Debt": ["Banking and PSU Fund", "Banking and PSU Debt Fund"],
        "Credit Risk": ["Credit Risk Fund"],
        "Floating Rate": ["Floater Fund", "Floating Interest Rates Fund"],
        "Gilt": ["Gilt Fund"],
        "10-Year Constant Maturity Gilt": ["Gilt Fund with 10 year constant duration",
                                           "10-year Constant Maturity Gilt Fund"],
        "Sectoral Debt": ["Sectoral Fund"],
    },
}
LOOKUP = {(t, raw.lower()): name
          for t, cats in CATEGORIES.items() for name, raws in cats.items() for raw in raws}
TYPES = {"equity scheme": "Equity", "equity schemes": "Equity",
         "hybrid scheme": "Hybrid", "hybrid schemes": "Hybrid",
         "debt scheme": "Debt", "income/debt oriented schemes": "Debt"}

# Live funds whose Plan/Option columns AMFI leaves blank. These are the regular
# growth codes, identified from NAV levels: direct sits above regular, and
# growth above IDCW. tests/check_overrides.py checks them against history.
REGULAR_GROWTH = {
    "127039",  # Motilal Oswal Midcap
    "152352",  # Motilal Oswal Large Cap
    "152650",  # Motilal Oswal Multi Cap
    "152794",  # Motilal Oswal Business Cycle
    "152761",  # Motilal Oswal Manufacturing
    "145946",  # Motilal Oswal Liquid
    "151133",  # HSBC Small Cap
    "151062",  # HSBC Short Term
    "147907",  # HSBC Ultra Short Term
    "138876",  # PGIM India Arbitrage
    "154630",  # UTI Balanced Hybrid
}
# Closed or special-purpose variants that a client cannot normally buy.
SPECIAL = re.compile(r"institution|retail|unclaimed|discontinued|defunct|\bPF\b|provident|\bSG\b|bonus", re.I)
WORDS = set("""fund liquid credit risk large mid small multi cap flexi bond short term ultra long
medium dynamic corporate overnight arbitrage hybrid aggressive conservative balanced advantage asset
allocation equity savings floating interest rates gilt value focused financial services money market
duration contra india consumption infrastructure technology manufacturing business cycle healthcare
quant tax saver dividend yield bank of opportunities banking debt
aditya birla sun life bandhan baroda paribas year constant maturity to services""".split())


def fetch(url, tries=4):
    """curl rather than urllib: it uses the Mac's own certificates.

    AMFI's server sometimes accepts a request and then sends nothing, so a
    stalled download is dropped after 40 seconds and tried again.
    """
    for attempt in range(tries):
        r = subprocess.run(["curl", "-sSL", "--fail", "--connect-timeout", "20", "--speed-limit", "500",
                            "--speed-time", "40", "-m", "240", url], capture_output=True)
        if r.returncode == 0:
            return r.stdout.decode("utf-8", errors="replace")
        time.sleep(3 * (attempt + 1))
    raise RuntimeError("AMFI's website is not responding. Months already downloaded are kept, "
                       "so you can press Refresh to continue. (" + r.stderr.decode(errors="replace").strip()[:150] + ")")


def write_json(path, obj):
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp = tempfile.mkstemp(dir=path.parent, suffix=".tmp")
    with os.fdopen(fd, "w", encoding="utf-8") as f:
        json.dump(obj, f, ensure_ascii=False, separators=(",", ":"))
    os.replace(tmp, path)


def month_ends(today):
    """Last MONTHS completed month-ends, oldest first. Waits until the 3rd for late NAVs."""
    d = today.replace(day=1) - timedelta(days=1)
    if today.day < 3:
        d = d.replace(day=1) - timedelta(days=1)
    out = []
    for _ in range(MONTHS):
        out.append(d)
        d = d.replace(day=1) - timedelta(days=1)
    return out[::-1]


def parse_history(text):
    """Return (reference date, {code: nav}).

    The reference date is the last day on which most schemes reported. Liquid
    funds also report on weekends, but not all do; one common date keeps every
    fund's month the same length.
    """
    by_day = defaultdict(dict)
    for line in text.splitlines():
        p = line.strip().split(";")
        if len(p) < 8 or not p[0].isdigit():
            continue
        try:
            nav = float(p[-2].replace(",", ""))
            day = datetime.strptime(p[-1].strip(), "%d-%b-%Y").date()
        except ValueError:
            continue
        if nav > 0:
            by_day[day][p[0]] = nav
    if not by_day:
        raise RuntimeError("AMFI returned no NAVs for a month. Please try again later.")
    most = max(len(v) for v in by_day.values())
    ref = max(d for d, v in by_day.items() if len(v) >= most * 0.6)
    navs = {}
    for d in sorted(d for d in by_day if d <= ref):
        navs.update(by_day[d])
    return ref, navs


def load_month(end, today):
    path = DATA / "months" / f"{end:%Y-%m}.json"
    if path.exists():
        m = json.loads(path.read_text(encoding="utf-8"))
        # Re-fetch a month that was first saved before late NAVs had arrived.
        if date.fromisoformat(m["fetched"]) > end + timedelta(days=10) or m["fetched"] == today.isoformat():
            return m
    start = end - timedelta(days=7)
    ref, navs = parse_history(fetch(HIST_URL.format(f"{start:%d-%b-%Y}", f"{end:%d-%b-%Y}")))
    m = {"ref": ref.isoformat(), "fetched": today.isoformat(), "navs": navs}
    write_json(path, m)
    return m


def classify(header):
    """'Open Ended Schemes(Equity Scheme - ELSS)' -> ('Equity', 'ELSS (Tax Saver)')."""
    m = re.match(r"Open Ended Schemes\s*\((.*)\)\s*$", header)
    if not m or " - " not in m[1]:
        return None
    group, raw = (s.strip() for s in m[1].split(" - ", 1))
    t = TYPES.get(group.lower())
    if not t:
        return None
    raw = re.sub(r"\s+", " ", raw)
    return t, LOOKUP.get((t, raw.lower())), raw


def undo_unit_changes(navs):
    """Rescale NAVs before a 10x, 100x or 1000x face-value change. Returns True if any.

    Without this, a fund that consolidates or splits its units appears to
    gain or lose 90% in a month.
    """
    changed = False
    for i in range(1, len(navs)):
        if navs[i] and navs[i - 1]:
            for k in (10, 100, 1000, 0.1, 0.01, 0.001):
                if abs(navs[i] / navs[i - 1] / k - 1) < 0.08:
                    navs[:i] = [n and round(n * k, 6) for n in navs[:i]]
                    changed = True
    return changed


def tidy(name):
    name = re.sub(r"\s+", " ", name).strip()
    name = re.sub(r"\s*\([^)]*segregated portfolio[^)]*\)", "", name, flags=re.I)
    name = re.sub(r"\s*\(formerly[^)]*\)", "", name, flags=re.I)
    name = re.sub(r"\s*-\s*Cash Option$", "", name)
    return " ".join(w.capitalize() if w.isupper() and w.lower() in WORDS else w for w in name.split(" "))


def select_funds(text):
    """Pick one regular-growth code per open-ended equity/hybrid/debt fund."""
    header, amc, rows, unknown = None, None, [], set()
    for line in text.splitlines():
        line = line.strip()
        p = line.split(";")
        if len(p) == 8 and p[0].isdigit():
            if header:
                rows.append((header, amc, p))
        elif re.match(r"(Open|Close|Interval)", line):
            c = classify(line)
            if c and c[1] is None:
                unknown.add(f"{c[0]} - {c[2]}")
            header = c if c and c[1] else None
        elif line:
            amc = line
    dated = []
    for h, a, p in rows:
        try:
            dated.append((h, a, p, float(p[6]), datetime.strptime(p[7].strip(), "%d-%b-%Y").date()))
        except ValueError:
            continue
    if not dated:
        raise RuntimeError("AMFI's file was empty or its format has changed.")
    latest = max(d[4] for d in dated)
    groups, blank = defaultdict(list), {}
    for (t, cat, _), a, p, nav, day in dated:
        if nav <= 0 or day < latest - timedelta(days=10):
            continue  # closed plans and written-off segregated portfolios
        name = tidy(p[3])
        key = (a, name.lower())
        plan, option = p[4].lower(), p[5]
        listed = "regular" in plan and re.search(r"growth|cumulative", option, re.I)
        if listed or p[0] in REGULAR_GROWTH:
            groups[key].append({
                "code": p[0], "name": name, "amc": a.replace(" Mutual Fund", ""), "type": t,
                "category": cat, "nav": nav, "special": bool(SPECIAL.search(option)),
                "segregated": "segregated" in p[3].lower()})
        elif "direct" not in plan:
            blank[key] = name  # on sale, but no regular growth NAV identified
    funds = []
    for items in groups.values():
        normal = [f for f in items if not f["special"]] or items
        # Several legacy codes can share a label; the highest NAV is the oldest main plan.
        best = max(normal, key=lambda f: f["nav"])
        best["segregated"] = any(f["segregated"] for f in items)
        best.pop("special")
        funds.append(best)
    unlabelled = sorted(name for key, name in blank.items() if key not in groups)
    return funds, latest, sorted(unknown), unlabelled
