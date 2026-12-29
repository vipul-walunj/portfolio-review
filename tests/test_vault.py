"""Run: .venv/bin/python tests/test_vault.py"""
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "app"))
from vault import Vault, VaultError


class VaultTest(unittest.TestCase):
    def test_round_trip_and_wrong_password(self):
        with tempfile.TemporaryDirectory() as d:
            v = Vault(d)
            with self.assertRaises(VaultError):
                v.unlock("short")
            v.unlock("correct horse")
            v.write("index", {"clients": [{"name": "Asha Rao"}]})
            raw = (Path(d) / "index.enc").read_bytes()
            self.assertNotIn(b"Asha", raw)
            w = Vault(d)
            with self.assertRaises(VaultError):
                w.unlock("wrong password")
            with self.assertRaises(VaultError):
                w.read("index")
            w.unlock("correct horse")
            self.assertEqual(w.read("index")["clients"][0]["name"], "Asha Rao")

    def test_names_are_checked(self):
        with tempfile.TemporaryDirectory() as d:
            v = Vault(d)
            v.unlock("correct horse")
            for bad in ("../x", "review-zz", "vault"):
                with self.assertRaises(VaultError):
                    v.write(bad, {})


if __name__ == "__main__":
    unittest.main()
