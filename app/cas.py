"""Turns a CAMS/KFintech detailed CAS into holdings with purchase lots.

Nothing here writes to disk: client data stays in memory.
"""
import io
import re
from datetime import date

import schemes

CARRY_OUT, CARRY_IN = "SWITCH_OUT_MERGER", "SWITCH_IN_MERGER"
UNSURE_COST = {"SEGREGATION", "GIFT_IN", "TRANSMISSION_IN", "BONUS", "UNKNOWN", "MISC"}
TRANSFER_OUT = {"GIFT_OUT", "TRANSMISSION_OUT", "SEGREGATION"}
# Money the investor paid in (negative) or received (positive), for XIRR. Units moved between the
# investor's own schemes (switches, mergers) count for each scheme and cancel out for the portfolio.
PAID_IN = {"PURCHASE", "PURCHASE_SIP", "SWITCH_IN", "SWITCH_IN_MERGER", "GIFT_IN", "TRANSMISSION_IN", "UNKNOWN", "MISC"}
PAID_OUT = {"REDEMPTION", "SWITCH_OUT", "SWITCH_OUT_MERGER", "GIFT_OUT", "TRANSMISSION_OUT"}
CHARGES = {"STT_TAX", "STAMP_DUTY_TAX", "TDS_TAX"}


def cash(t, kind, units):
    """(date, rupees) for one transaction, or None. Negative is money put in."""
    amount = None if t.amount is None else abs(float(t.amount))
    if amount is None and getattr(t, "nav", None) and units:
        amount = abs(units) * float(t.nav)
    if amount is None:
        return None
    if kind == "REVERSAL":
        return (str(t.date), amount if units < 0 else -amount)
    if units > 0 and kind in PAID_IN:
        return (str(t.date), -amount)
    if units < 0 and kind in PAID_OUT:
        return (str(t.date), amount)
    if not units and kind == "DIVIDEND_PAYOUT":
        return (str(t.date), amount)
    if not units and kind in CHARGES:
        return (str(t.date), -amount)
    return None


class CasError(Exception):
    """A problem the user can act on."""


def read_pdf(data, password):
    import casparser
    from casparser.exceptions import CASParseError, IncorrectPasswordError
    try:
        cas = casparser.read_cas_pdf(io.BytesIO(data), password)
    except IncorrectPasswordError:
        raise CasError("That password did not open the PDF. It is the one chosen when the CAS was requested.")
    except CASParseError as e:
        raise CasError(f"This file could not be read as a CAS ({e}).")
    if not hasattr(cas, "folios"):
        return build_demat(cas)
    if str(cas.cas_type).split(".")[-1] != "DETAILED":
        raise CasError("This is a summary CAS. The review needs the detailed one, with all transactions.")
    return build(cas)


def fy_start(today):
    return date(today.year if today.month >= 4 else today.year - 1, 4, 1).isoformat()


def take(lots, units):
    """Remove units from the oldest lots first, as Indian tax rules require."""
    out = []
    while units > 1e-6 and lots:
        lot = lots[0]
        n = min(units, lot["units"])
        share = n / lot["units"]
        part = {**lot, "units": n, "cost": None if lot["cost"] is None else lot["cost"] * share}
        out.append(part)
        if share > 1 - 1e-9:
            lots.pop(0)
        else:
            lot["units"] -= n
            if lot["cost"] is not None:
                lot["cost"] -= part["cost"]
        units -= n
    return out


def undo_purchase(lots, units):
    """A reversal cancels the latest matching purchase (for example a bounced SIP)."""
    for i in range(len(lots) - 1, -1, -1):
        if abs(lots[i]["units"] - units) < 0.002:
            lots.pop(i)
            return
    take(lots, units)


def run_folio(folio, since):
    """Replay one folio in date order. Mergers carry cost and date to the new scheme."""
    books = [{"lots": [], "sold": [], "notes": [], "flows": [], "flowsComplete": True} for _ in folio.schemes]
    events = []
    for i, s in enumerate(folio.schemes):
        for t in s.transactions:
            kind = getattr(t.type, "value", str(t.type))
            c = cash(t, kind, float(t.units or 0))
            if c:
                books[i]["flows"].append(c)
        if float(s.open) > 0.001:
            books[i]["flowsComplete"] = False
            books[i]["lots"].append({"date": None, "units": float(s.open), "cost": None})
            books[i]["notes"].append("The statement starts part-way, so the cost of older units is unknown. "
                                     "Request a CAS from the first investment.")
        for n, t in enumerate(s.transactions):
            if t.units:
                events.append((str(t.date), 0 if float(t.units) < 0 else 1, n, i, t))
    events.sort(key=lambda e: e[:4])
    merged = []
    for day, _, _, i, t in events:
        book, units = books[i], float(t.units)
        kind = getattr(t.type, "value", str(t.type))
        amount = None if t.amount is None else abs(float(t.amount))
        if units > 0:
            if kind == CARRY_IN and merged:
                total = sum(x["units"] for x in merged)
                book["lots"] += [{**x, "units": x["units"] / total * units} for x in merged]
                merged = []
            elif kind == "REVERSAL":  # a cancelled redemption: put the units back
                back = book["sold"].pop()["parts"] if book["sold"] else None
                book["lots"] = (back or [{"date": None, "units": units, "cost": None}]) + book["lots"]
            else:
                unsure = kind in UNSURE_COST or kind == CARRY_IN
                book["lots"].append({"date": day, "units": units, "cost": None if unsure else amount})
                if unsure:
                    book["notes"].append(f"Units received on {day} without a clear cost; tax on them is not estimated.")
        elif kind == "REVERSAL":
            undo_purchase(book["lots"], -units)
        else:
            parts = take(book["lots"], -units)
            if kind == CARRY_OUT:
                merged += parts
            elif kind not in TRANSFER_OUT:
                book["sold"].append({"date": day, "amount": amount or 0, "parts": parts})
    for b in books:
        b["sold"] = [s for s in b["sold"] if s["date"] >= since]
    return books


def build(cas, today=None):
    today = today or date.today()
    master = schemes.load()
    by_isin = {i: c for c, s in master.items() for i in s["isins"]}
    investors, holdings = [], []
    warnings = list(cas.parse_warnings)
    for folio in cas.folios:
        key = folio.PAN or folio.name or cas.investor_info.name
        person = next((p for p in investors if p["key"] == key), None)
        if not person:
            person = {"key": key, "name": folio.name or cas.investor_info.name}
            investors.append(person)
        for s, book in zip(folio.schemes, run_folio(folio, fy_start(today))):
            units = float(s.close)
            if units < 0.001 and not book["sold"]:
                continue
            code = s.amfi if s.amfi in master else by_isin.get(s.isin)
            m = master.get(code, {})
            held = sum(x["units"] for x in book["lots"])
            if abs(held - units) > 0.01:
                book["notes"].append(f"Transactions add up to {held:.3f} units but the statement shows {units:.3f}. "
                                     "Tax figures for this fund are not reliable.")
            holdings.append(holding(len(holdings), investors.index(person), folio.folio, code, m,
                                    s.scheme, units, float(s.valuation.nav), str(s.valuation.date), book))
    if not holdings:
        raise CasError("No current mutual fund holdings were found in this statement.")
    add_fmv(holdings, warnings)
    for p in investors:
        p.pop("key")
    return {"investors": investors, "holdings": holdings, "warnings": warnings,
            "statement": cas.statement_period.to, "sample": False}


def build_demat(cas):
    """An NSDL/CDSL statement: current holdings and their cost, but no purchase dates."""
    master = schemes.load()
    by_isin = {i: c for c, s in master.items() for i in s["isins"]}
    holdings, shares = [], 0
    for account in cas.accounts:
        shares += len(account.equities)
        for mf in account.mutual_funds:
            units = float(mf.balance)
            if units < 0.001:
                continue
            code = mf.amfi if mf.amfi in master else by_isin.get(mf.isin)
            cost = None if mf.total_cost is None else float(mf.total_cost)
            book = {"lots": [{"date": None, "units": units, "cost": cost}], "sold": [], "notes": [], "flows": [], "flowsComplete": False}
            name = re.sub(r"^[A-Z0-9]{1,6}\s*-\s*", "", mf.name or mf.isin)
            holdings.append(holding(len(holdings), 0, mf.folio or account.name, code, master.get(code, {}),
                                    name, units, float(mf.nav), str(cas.statement_period.to), book))
    if not holdings:
        raise CasError("No mutual fund holdings were found in this statement.")
    warnings = list(cas.parse_warnings) + [
        "This is a CDSL/NSDL statement. It shows what each fund cost but not when it was bought, so tax harvesting "
        "cannot be worked out. For that, use the CAMS + KFintech detailed statement."]
    if shares:
        warnings.append(f"{shares} shares held directly in the demat account are not included in this review.")
    return {"investors": [{"name": cas.investor_info.name}], "holdings": holdings, "warnings": warnings,
            "statement": str(cas.statement_period.to), "sample": False}


def holding(hid, investor, folio, code, m, name, units, nav, nav_date, book):
    if m and m["date"] >= "2000":
        nav, nav_date = m["nav"], m["date"]
    return {"id": hid, "investor": investor, "folio": folio, "code": code or name,
            "name": m.get("name") or name, "amc": m.get("amc", ""),
            "plan": "Direct" if "direct" in (m.get("plan", "") + name).lower() else "Regular",
            "type": m.get("type"), "category": m.get("category"), "peer": m.get("peer"),
            "units": units, "nav": nav, "navDate": nav_date, **book}


def add_fmv(holdings, warnings):
    old = [x for h in holdings for x in h["lots"] + [p for s in h["sold"] for p in s["parts"]]
           if x["date"] and x["date"] < "2018-02-01"]
    if not old:
        return
    try:
        navs = schemes.fmv_2018()
    except RuntimeError:
        warnings.append("The 31 January 2018 NAVs could not be downloaded, so tax on older equity units may be overstated.")
        return
    for h in holdings:
        for x in h["lots"] + [p for s in h["sold"] for p in s["parts"]]:
            if x["date"] and x["date"] < "2018-02-01":
                x["fmv"] = navs.get(str(h["code"]))
