"""Lot tracking, using invented transactions. Run: .venv/bin/python tests/test_cas.py"""
import sys
import unittest
from datetime import date
from decimal import Decimal
from pathlib import Path
from types import SimpleNamespace as N

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "app"))
import cas
import holdings


def txn(day, kind, units, amount):
    return N(date=date.fromisoformat(day), type=N(value=kind), units=Decimal(str(units)), amount=Decimal(str(amount)))


def folio(*schemes, opening=0):
    return N(schemes=[N(open=Decimal(opening), transactions=list(t)) for t in schemes])


class Lots(unittest.TestCase):
    def test_first_in_first_out(self):
        b = cas.run_folio(folio([txn("2020-01-01", "PURCHASE", 100, 1000), txn("2021-01-01", "PURCHASE_SIP", 100, 2000),
                                 txn("2026-06-01", "REDEMPTION", -150, -4500)]), "2026-04-01")[0]
        self.assertEqual([(x["date"], round(x["units"]), round(x["cost"])) for x in b["lots"]], [("2021-01-01", 50, 1000)])
        self.assertEqual([round(p["cost"]) for p in b["sold"][0]["parts"]], [1000, 1000])
        self.assertEqual(b["sold"][0]["amount"], 4500)

    def test_bounced_sip_is_removed(self):
        b = cas.run_folio(folio([txn("2020-01-01", "PURCHASE", 100, 1000), txn("2021-01-01", "PURCHASE_SIP", 40, 500),
                                 txn("2021-01-04", "REVERSAL", -40, -500)]), "2026-04-01")[0]
        self.assertEqual([x["units"] for x in b["lots"]], [100])
        self.assertEqual(b["sold"], [])

    def test_merger_keeps_cost_and_date(self):
        a, b = cas.run_folio(folio([txn("2019-01-01", "PURCHASE", 100, 1000), txn("2024-01-01", "SWITCH_OUT_MERGER", -100, -3000)],
                                   [txn("2024-01-01", "SWITCH_IN_MERGER", 50, 3000)]), "2026-04-01")
        self.assertEqual((a["lots"], a["sold"]), ([], []))
        self.assertEqual([(x["date"], x["units"], x["cost"]) for x in b["lots"]], [("2019-01-01", 50.0, 1000)])

    def test_partial_statement_has_unknown_cost(self):
        b = cas.run_folio(folio([], opening=25), "2026-04-01")[0]
        self.assertIsNone(b["lots"][0]["cost"])
        self.assertTrue(b["notes"])

    def test_old_redemptions_are_not_this_year(self):
        b = cas.run_folio(folio([txn("2020-01-01", "PURCHASE", 100, 1000), txn("2026-03-31", "REDEMPTION", -50, -900)]), "2026-04-01")[0]
        self.assertEqual(b["sold"], [])


    def test_cash_flows_for_xirr(self):
        a, b = cas.run_folio(folio([txn("2020-01-01", "PURCHASE", 100, 1000), txn("2020-01-01", "STAMP_DUTY_TAX", 0, 0.05),
                                    txn("2021-01-01", "PURCHASE_SIP", 40, 500), txn("2021-01-04", "REVERSAL", -40, -500),
                                    txn("2022-01-01", "DIVIDEND_REINVEST", 2, 30), txn("2022-06-01", "DIVIDEND_PAYOUT", 0, 20),
                                    txn("2024-01-01", "SWITCH_OUT_MERGER", -102, -3000)],
                                   [txn("2024-01-01", "SWITCH_IN_MERGER", 50, 3000), txn("2025-01-01", "REDEMPTION", -10, -700)]), "2026-04-01")
        self.assertEqual(a["flows"], [("2020-01-01", -1000.0), ("2020-01-01", -0.05), ("2021-01-01", -500.0), ("2021-01-04", 500.0),
                                      ("2022-06-01", 20.0), ("2024-01-01", 3000.0)])
        self.assertEqual(b["flows"], [("2024-01-01", -3000.0), ("2025-01-01", 700.0)])
        self.assertTrue(a["flowsComplete"])
        self.assertFalse(cas.run_folio(folio([], opening=5), "2026-04-01")[0]["flowsComplete"])


class Files(unittest.TestCase):
    def test_months(self):
        self.assertEqual(holdings.month_of("PPFAS_Monthly_Portfolio_Report_November_30_2026.xls"), "2026-11")
        self.assertEqual(holdings.month_of("NIMF-MONTHLY-PORTFOLIO-30-Nov-26.xls"), "2026-11")

    def test_shares(self):
        self.assertTrue(holdings.is_share("INE040A01034"))
        self.assertFalse(holdings.is_share("INE403D08207"))
        self.assertFalse(holdings.is_share("IN0020260025"))

    def test_name_match_is_strict(self):
        funds = [{"name": "X Large Cap Fund", "code": "1", "amc": "X"}, {"name": "X Large & Mid Cap Fund", "code": "2", "amc": "X"}]
        self.assertEqual(holdings.match("X Large and Midcap Fund", funds)["code"], "2")
        self.assertIsNone(holdings.match("X Small Cap Fund", funds))


if __name__ == "__main__":
    unittest.main()
