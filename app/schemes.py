"""Every AMFI scheme: its category, latest NAV, and the Fund Finder fund to compare it with."""
import json
import re
from datetime import date, datetime

from shared import DATA, amfi, dataset

CACHE = DATA / "schemes.json"
FMV = DATA / "nav-2018-01-31.json"


def classify(header, name):
    """Return (type, category). Category is None when the app cannot tell."""
    known = amfi.classify(header)
    if known and known[1]:
        return known[0], known[1]
    h, n = header.lower(), name.lower()
    if re.search(r"gold|silver", n) and "mining" not in n and re.search(r"etf|fof|fund of funds", h):
        return "Gold", "Gold & Silver"
    if "overseas" in h:
        return "Equity", "International"
    if re.search(r"index funds|etf", h):
        if "debt" in h or re.search(r"sdl|g-?sec|gilt|bond|psu debt|liquid|1d rate|aaa|target maturity", n):
            return "Debt", "Debt Index"
        if "small" in n:
            return "Equity", "Small Cap Index"
        if "large" in n and "mid" in n:
            return "Equity", "Other Index"
        if re.search(r"mid ?cap", n):
            return "Equity", "Mid Cap Index"
        if re.search(r"nifty ?50 |nifty ?50$|nifty ?100 |nifty ?100$|sensex|next 50", n) \
                and not re.search(r"equal|value|quality|alpha|momentum|low vol|500", n):
            return "Equity", "Large Cap Index"
        return "Equity", "Other Index"
    return None, None


def parse(text):
    peers = {(f["amc"], f["name"].lower()): f["code"] for f in dataset()["funds"]}
    out, header, amc = {}, "", ""
    for line in text.splitlines():
        line = line.strip()
        p = line.split(";")
        if len(p) == 8 and p[0].isdigit():
            try:
                nav, day = float(p[6]), datetime.strptime(p[7].strip(), "%d-%b-%Y").date()
            except ValueError:
                continue
            name = amfi.tidy(p[3])
            t, cat = classify(header, name)
            out[p[0]] = {"name": name, "amc": amc, "plan": p[4], "option": p[5], "type": t, "category": cat,
                         "nav": nav, "date": day.isoformat(), "peer": peers.get((amc, name.lower())),
                         "isins": [i for i in p[1:3] if len(i) == 12]}
        elif re.match(r"(Open|Close|Interval)", line):
            header = line
        elif line:
            amc = line.replace(" Mutual Fund", "")
    if len(out) < 1000:
        raise RuntimeError("AMFI's file was incomplete.")
    return out


_memory = {}


def load():
    """Today's scheme list. Falls back to the last saved one when offline."""
    today = date.today().isoformat()
    if _memory.get("day") == today:
        return _memory["schemes"]
    saved = json.loads(CACHE.read_text(encoding="utf-8")) if CACHE.exists() else None
    if not saved or saved["day"] != today:
        try:
            saved = {"day": today, "schemes": parse(amfi.fetch(amfi.NAV_URL, tries=2))}
            amfi.write_json(CACHE, saved)
        except RuntimeError:
            if not saved:
                raise
    _memory.update(day=today, schemes=saved["schemes"])
    return saved["schemes"]


def fmv_2018():
    """NAVs on 31 Jan 2018, which set the minimum tax cost of older equity units."""
    if not FMV.exists():
        _, navs = amfi.parse_history(amfi.fetch(amfi.HIST_URL.format("29-Jan-2018", "31-Jan-2018")))
        amfi.write_json(FMV, navs)
    return json.loads(FMV.read_text(encoding="utf-8"))
