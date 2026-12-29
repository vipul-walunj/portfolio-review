"""Run: .venv/bin/python tests/test_household.py"""
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "app"))
from server import combine


def review(names, holdings):
    return {"investors": [{"name": n} for n in names], "warnings": [], "statement": "2026-11-30", "sample": False,
            "holdings": [{"id": i, "investor": inv, "folio": f, "code": c} for i, (inv, f, c) in enumerate(holdings)]}


class Household(unittest.TestCase):
    def test_people_and_holdings_join_once(self):
        a = review(["Asha", "Ravi"], [(0, "1", "X"), (1, "2", "Y")])  # one family CAS saved for Asha
        b = review(["Ravi"], [(0, "2", "Y"), (0, "3", "Z")])           # and Ravi's own statement
        out = combine([a, b])
        self.assertEqual([p["name"] for p in out["investors"]], ["Asha", "Ravi"])
        self.assertEqual([(h["investor"], h["code"]) for h in out["holdings"]], [(0, "X"), (1, "Y"), (1, "Z")])
        self.assertEqual([h["id"] for h in out["holdings"]], [0, 1, 2])


if __name__ == "__main__":
    unittest.main()
