"""An invented client holding real funds, for trying the app without a CAS."""
from datetime import date

import cas
import schemes
from shared import dataset

# (fund name, first month index, months, rupees a month, one-off rupees)
PLAN = [("Parag Parikh Flexi Cap Fund", 8, 50, 9000, 0),
        ("Nippon India Large Cap Fund", 4, 54, 7000, 0),
        ("DSP Large Cap Fund", 20, 1, 0, 250000),
        ("DSP Midcap Fund", 2, 40, 6000, 0),
        ("Nippon India Small Cap Fund", 0, 60, 8000, 0),
        ("DSP Small Cap Fund", 45, 1, 0, 180000),
        ("Baroda BNP Paribas India Consumption Fund", 46, 12, 12000, 0),
        ("HDFC Corporate Bond Fund", 10, 1, 0, 300000),
        ("Nippon India Short Term Fund", 30, 1, 0, 150000)]


def build():
    data = dataset()
    master = schemes.load()
    funds = {f["name"].lower(): f for f in data["funds"]}
    holdings = []
    for name, start, months, sip, lump in PLAN:
        f = funds.get(name.lower())
        if not f:
            continue
        lots = []
        for i in range(start, min(start + months, len(data["dates"]))):
            if f["navs"][i]:
                amount = lump or sip
                lots.append({"date": data["dates"][i], "units": amount / f["navs"][i], "cost": amount})
        if not lots:
            continue
        m = master.get(f["code"], {})
        holdings.append(cas.holding(len(holdings), 0, f"SAMPLE/{len(holdings) + 1}", f["code"], m, f["name"],
                                    sum(x["units"] for x in lots), f["nav"], data["latestNav"],
                                    {"lots": lots, "sold": [], "notes": [], "flows": [(x["date"], -x["cost"]) for x in lots], "flowsComplete": True}))
    gold = next((c for c, s in master.items() if s["name"] == "Nippon India Gold Savings Fund"
                 and "regular" in s["plan"].lower() and "growth" in s["option"].lower()), None)
    if gold:
        m = master[gold]
        holdings.append(cas.holding(len(holdings), 0, "SAMPLE/GOLD", gold, m, m["name"], 40000 / m["nav"], m["nav"], m["date"],
                                    {"lots": [{"date": date.today().replace(day=1).isoformat(),
                                               "units": 40000 / m["nav"], "cost": 40000}], "sold": [], "notes": [],
                                     "flows": [(date.today().replace(day=1).isoformat(), -40000)], "flowsComplete": True}))
    return {"investors": [{"name": "Sample client"}], "holdings": holdings, "warnings": [],
            "statement": data["asOf"], "sample": True}
