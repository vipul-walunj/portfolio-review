"""Month-end NAVs for the backtest, including funds that have since closed or merged.

Each month is downloaded from AMFI once and kept in data/history/. The first run
takes a few minutes; later runs fetch only the new months.
"""
import gzip
import json
import os
import re
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime, timedelta
from statistics import median

from shared import DATA, amfi, dataset

STORE = DATA / "history.json"
MONTHLY = DATA / "history"
FIRST = date(2013, 10, 31)  # direct plans began in 2013; earlier files are patchy


def month_ends(last):
    out, d = [], last
    while d >= FIRST:
        out.append(d)
        d = d.replace(day=1) - timedelta(days=1)
    return out[::-1]


def parse(text):
    """{code: [name, plan, option, type, category, amc]} for open-ended equity, hybrid and debt schemes."""
    header, amc, meta = None, "", {}
    for line in text.splitlines():
        line = line.strip()
        p = line.split(";")
        if len(p) >= 8 and p[0].isdigit():
            if header:
                meta[p[0]] = [amfi.tidy(p[1]), p[2], p[3], header[0], header[1], amc]
        elif re.match(r"(Open|Close|Interval)", line):
            c = amfi.classify(line)
            header = c if c and c[1] else None
        elif line and ";" not in line:
            amc = line.replace(" Mutual Fund", "")
    return meta


def load_month(end):
    path = MONTHLY / f"{end:%Y-%m}.json.gz"
    if path.exists():
        return json.loads(gzip.decompress(path.read_bytes()))
    text = amfi.fetch(amfi.HIST_URL.format(f"{end - timedelta(days=7):%d-%b-%Y}", f"{end:%d-%b-%Y}"))
    ref, navs = amfi.parse_history(text)
    meta = parse(text)
    m = {"ref": ref.isoformat(), "navs": {c: navs[c] for c in meta if c in navs}, "meta": meta}
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(".tmp")
    tmp.write_bytes(gzip.compress(json.dumps(m, ensure_ascii=False, separators=(",", ":")).encode()))
    os.replace(tmp, path)
    return m


def moves(navs):
    return [b / a - 1 if a and b else None for a, b in zip(navs, navs[1:])]


def regular_growth(series):
    """Pick the regular-growth code from {code: navs} when AMFI left the plan and option blank.

    Growth options move together, a little apart in cost. Payout options drop
    behind the best one when they pay out. Of the growth options with the
    longest history, the regular plan is the one that earned least.
    """
    ranked = []
    moved = {c: moves(n) for c, n in series.items()}
    longest = max(sum(x is not None for x in m) for m in moved.values())
    full = [c for c, m in moved.items() if sum(x is not None for x in m) >= longest - 3]

    def grown(c):
        out = 1
        for x in moved[c]:
            out *= 1 + (x or 0)
        return out
    best = max(full, key=grown)
    for c in full:
        gaps = [a - b for a, b in zip(moved[c], moved[best]) if a is not None and b is not None]
        if gaps and min(gaps) > -.006 and median(gaps) > -.0022:
            ranked.append(c)
    return min(ranked or [best], key=lambda c: (grown(c), c))


def build(months):
    """One regular-growth series per fund, live and closed."""
    meta = {}
    for m in months:
        meta.update(m["meta"])  # the latest label wins
    series = lambda c: [m["navs"].get(c) for m in months]
    out, names = [], set()
    for f in dataset()["funds"]:
        names.add((f["amc"], f["name"].lower()))
        navs = series(f["code"])
        amfi.undo_unit_changes(navs)
        out.append({"code": f["code"], "name": f["name"], "amc": f["amc"], "type": f["type"],
                    "category": f["category"], "live": True, "navs": navs})
    live = {f["code"] for f in out}
    groups = defaultdict(list)
    for c, (name, plan, option, t, cat, amc) in meta.items():
        groups[(amc, name.lower())].append(c)
    for key, codes in groups.items():
        if key in names or any(c in live for c in codes) or "segregated" in key[1]:
            continue
        if amfi.SPECIAL.search(key[1]) or re.search(r"\bplan\b|dividend|idcw|\boption\b", key[1]):
            continue  # a leftover plan of another fund, not a fund
        usable = {}
        for c in codes:
            plan, option = meta[c][1].lower(), meta[c][2].lower()
            if "direct" in plan or re.search(r"idcw|dividend|payout|bonus|withdrawal", option) or amfi.SPECIAL.search(option):
                continue
            navs = series(c)
            if sum(x is not None for x in navs) >= 12:
                amfi.undo_unit_changes(navs)
                usable[c] = navs
        if not usable:
            continue
        named = {c: n for c, n in usable.items() if "regular" in meta[c][1].lower() and re.search("growth|cumulative", meta[c][2], re.I)}
        c = regular_growth(named or usable)
        name, _, _, t, cat, amc = meta[c]
        out.append({"code": c, "name": name, "amc": amc, "type": t, "category": cat, "live": False, "navs": usable[c]})
    return {"dates": [m["ref"] for m in months], "funds": [f for f in out if any(f["navs"])]}


def load():
    if not STORE.exists():
        return None
    h = json.loads(STORE.read_text(encoding="utf-8"))
    if BENCH.exists():
        h["benchmarks"] = json.loads(BENCH.read_text(encoding="utf-8"))
    return h


# Daily NAVs for the plain alternative an investor could have bought instead: an index fund for the
# equity part and a liquid fund for the rest. Both are UTI regular growth plans, which go back to 2006.
BENCH = DATA / "benchmarks.json"
BENCH_FUNDS = {"equity": ("100822", "UTI Nifty 50 Index Fund"), "safe": ("102012", "UTI Liquid Fund")}
UTI = 28  # AMFI's number for UTI Mutual Fund


def quarters(today):
    d = date(2006, 4, 1)
    while d <= today:
        end = (d.replace(day=28) + timedelta(days=4 + 62)).replace(day=1) - timedelta(days=1)
        yield d, min(end, today)
        d = end + timedelta(days=1)


def load_quarter(start, end, today):
    path = MONTHLY.parent / "benchmarks" / f"{start:%Y-%m}.json"
    if path.exists():
        q = json.loads(path.read_text(encoding="utf-8"))
        if q["complete"]:
            return q
    text = amfi.fetch(f"https://portal.amfiindia.com/DownloadNAVHistoryReport_Po.aspx?mf={UTI}&tp=1&frmdt={start:%d-%b-%Y}&todt={end:%d-%b-%Y}")
    want, navs = {c for c, _ in BENCH_FUNDS.values()}, {}
    for line in text.splitlines():
        p = line.strip().split(";")
        if len(p) >= 8 and p[0] in want:
            try:
                navs.setdefault(p[0], []).append([datetime.strptime(p[-1].strip(), "%d-%b-%Y").date().isoformat(), float(p[-2])])
            except ValueError:
                continue
    if not navs:
        raise RuntimeError("AMFI returned no index fund NAVs. Please try again later.")
    q = {"complete": end < today - timedelta(days=5), "navs": navs}
    amfi.write_json(path, q)
    return q


def fetch_benchmarks(progress=lambda text: None):
    today = date.today()
    spans, out = list(quarters(today)), {k: {"code": c, "name": n, "navs": []} for k, (c, n) in BENCH_FUNDS.items()}
    with ThreadPoolExecutor(3) as pool:
        for i, q in enumerate(pool.map(lambda s: load_quarter(*s, today), spans)):
            progress(f"index funds: {i + 1} of {len(spans)} quarters")
            for k, b in out.items():
                b["navs"] += q["navs"].get(b["code"], [])
    for b in out.values():
        b["navs"].sort()
        values = [n for _, n in b["navs"]]
        amfi.undo_unit_changes(values)
        b["navs"] = [[d, v] for (d, _), v in zip(b["navs"], values)]
    amfi.write_json(BENCH, out)


def last_month():
    return date.fromisoformat(dataset()["asOf"])


def fetch(progress=lambda text: None):
    """Download any months still missing, up to Fund Finder's latest month, and rebuild the store."""
    last = last_month()
    ends = month_ends((last.replace(day=28) + timedelta(days=4)).replace(day=1) - timedelta(days=1))
    done, months = 0, []
    with ThreadPoolExecutor(3) as pool:
        for m in pool.map(load_month, ends):
            months.append(m)
            done += 1
            progress(f"{done} of {len(ends)} months")
    amfi.write_json(STORE, build(months))
    fetch_benchmarks(progress)
