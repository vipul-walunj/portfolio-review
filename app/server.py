"""Local web server for Portfolio Review. Listens on this computer only.

Client data is held in memory and is gone when the app closes.
"""
import base64
import json
import threading
import webbrowser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import unquote

import cas
import history
import holdings
import sample
from shared import CONFIG, DATA, ROOT, amfi, dataset
from vault import Vault, VaultError

PORT = 8766
STATIC = Path(__file__).resolve().parent / "static"
FILES = {"/": (STATIC / "index.html", "text/html"), "/app.js": (STATIC / "app.js", "text/javascript"),
         "/engine.js": (STATIC / "engine.js", "text/javascript"), "/style.css": (STATIC / "style.css", "text/css"),
         "/calc.js": (STATIC / "calc.js", "text/javascript"), "/backtest.js": (STATIC / "backtest.js", "text/javascript"), "/returns.js": (STATIC / "returns.js", "text/javascript")}
MAX_BODY = 90_000_000
client = {"data": None}
vault = Vault(DATA / "vault")
SITE = ROOT / "config" / "site.json"
job = {"running": False, "done": 0, "total": 1, "message": "", "problems": {}}
lock = threading.Lock()


def check_config(c):
    """Reject a model file that would give misleading results."""
    if not c.get("profiles"):
        raise cas.CasError("Keep at least one model portfolio.")
    for p in c["profiles"]:
        if not str(p.get("name", "")).strip():
            raise cas.CasError("Every model needs a name.")
        if any(not isinstance(v, (int, float)) or v < 0 for v in p["targets"].values()):
            raise cas.CasError(f"{p['name']}: targets must be zero or more.")
        total = sum(p["targets"].values())
        if abs(total - 100) > 0.01:
            raise cas.CasError(f"{p['name']} adds up to {total:g}%, not 100%.")
    for k in ("asset", "category"):
        if not 0 < float(c["bands"][k]) <= 50:
            raise cas.CasError("Bands must be between 0 and 50 points.")
    return {k: c[k] for k in ("confirmed", "bands", "overlapLimit", "profiles", "countAs", "satellite")}


def run_fetch(codes):
    try:
        job["problems"] = holdings.fetch(codes, dataset()["funds"], lambda d, t, m: job.update(done=d, total=t, message=m))
    except Exception as e:
        job["problems"] = {"Stock data": str(e)[:200]}
    finally:
        job["running"] = False


def run_history():
    try:
        history.fetch(lambda text: job.update(message=text))
    except Exception as e:
        job["problems"] = {"Fund history": str(e)[:200]}
    finally:
        job["running"] = False


def combine(parts):
    """Several people's reviews as one household portfolio. A statement saved for two people counts once."""
    out = {"investors": [], "holdings": [], "warnings": [], "statement": "", "sample": False, "household": True}
    seen = set()
    for data in parts:
        start = len(out["investors"])
        for p in data["investors"]:
            out["investors"].append(p)
        for h in data["holdings"]:
            key = (data["investors"][h["investor"]]["name"], h["folio"], str(h["code"]))
            if key in seen:
                continue
            seen.add(key)
            out["holdings"].append({**h, "id": len(out["holdings"]), "investor": start + h["investor"]})
        out["warnings"] += data["warnings"]
        out["statement"] = max(out["statement"], data.get("statement") or "")
        out["sample"] = out["sample"] or data.get("sample", False)
    # The same person in two statements appears once.
    names, index = [], {}
    for i, p in enumerate(out["investors"]):
        index[i] = names.index(p["name"]) if p["name"] in names else (names.append(p["name"]) or len(names) - 1)
    out["investors"] = [{"name": n} for n in names]
    for h in out["holdings"]:
        h["investor"] = index[h["investor"]]
    return out


class Handler(BaseHTTPRequestHandler):
    def send(self, code, body, ctype="application/json"):
        if not isinstance(body, bytes):
            body = json.dumps(body, ensure_ascii=False).encode()
        self.send_response(code)
        self.send_header("Content-Type", ctype + "; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Security-Policy", "default-src 'self'; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'")
        self.end_headers()
        self.wfile.write(body)

    def local(self):
        ok = self.headers.get("Host", "") in (f"127.0.0.1:{PORT}", f"localhost:{PORT}")
        if not ok:
            self.send(403, {"error": "Local access only"})
        return ok

    def do_GET(self):
        if not self.local():
            return
        path = self.path.split("?")[0]
        try:
            if path in FILES:
                self.send(200, FILES[path][0].read_bytes(), FILES[path][1])
            elif path == "/api/state":
                self.send(200, {"dataset": dataset(), "config": json.loads(CONFIG.read_text(encoding="utf-8")),
                                "stocks": holdings.load(), "autoAmcs": list(holdings.SITES), "client": client["data"],
                                "expectedMonth": holdings.expected_month(), "site": json.loads(SITE.read_text(encoding="utf-8")),
                                "vault": {"exists": vault.exists(), "unlocked": bool(vault.key)}})
            elif path == "/api/clients":
                self.send(200, vault.read("index"))
            elif path == "/api/stocks":
                self.send(200, holdings.load())
            elif path == "/api/history":
                self.send(200, {"history": history.load()})
            elif path == "/api/status":
                self.send(200, job)
            else:
                self.send(404, {"error": "Not found"})
        except VaultError as e:
            self.send(423, {"error": str(e)})
        except RuntimeError as e:
            self.send(503, {"error": str(e)})

    def do_POST(self):
        if not self.local():
            return
        # The custom header stops other websites from calling this app.
        if self.headers.get("X-Portfolio-Review") != "1":
            return self.send(403, {"error": "Not allowed"})
        size = int(self.headers.get("Content-Length") or 0)
        if size > MAX_BODY:
            self.close_connection = True
            return self.send(413, {"error": "That file is too large."})
        body, path = self.rfile.read(size), self.path.split("?")[0]
        try:
            if path == "/api/cas":
                m = json.loads(body)
                client["data"] = cas.read_pdf(base64.b64decode(m["pdf"]), m["password"])
                self.send(200, client["data"])
            elif path == "/api/sample":
                client["data"] = sample.build()
                self.send(200, client["data"])
            elif path == "/api/close":
                client["data"] = None
                self.send(200, {})
            elif path == "/api/config":
                c = check_config(json.loads(body))
                amfi.write_json(CONFIG, c)
                self.send(200, c)
            elif path == "/api/vault/unlock":
                vault.unlock(str(json.loads(body)["password"]))
                self.send(200, {"unlocked": True})
            elif path == "/api/vault/lock":
                vault.key, client["data"] = None, None
                self.send(200, {})
            elif path == "/api/site":
                m = json.loads(body)
                site = {k: str(m.get(k, ""))[:200].strip() for k in ("firm", "tagline", "arn", "email", "phone")}
                site["firm"] = site["firm"] or "Your Firm"
                amfi.write_json(SITE, site)
                self.send(200, site)
            elif path == "/api/clients/save":
                c = json.loads(body)["client"]
                with vault.lock:
                    index = vault.read("index")
                    c["id"] = c.get("id") or vault.new_id()
                    old = next((x for x in index["clients"] if x["id"] == c["id"]), None)
                    c["reviews"] = old["reviews"] if old else []  # reviews change only through /api/reviews
                    index["clients"] = [x for x in index["clients"] if x["id"] != c["id"]] + [c]
                    vault.write("index", index)
                self.send(200, c)
            elif path == "/api/clients/delete":
                cid = json.loads(body)["id"]
                with vault.lock:
                    index = vault.read("index")
                    for c in index["clients"]:
                        if c["id"] == cid:
                            for r in c["reviews"]:
                                vault.delete("review-" + r["id"])
                    index["clients"] = [x for x in index["clients"] if x["id"] != cid]
                    vault.write("index", index)
                self.send(200, {})
            elif path == "/api/reviews/save":
                m = json.loads(body)
                if not client["data"]:
                    raise cas.CasError("Open a statement first.")
                with vault.lock:
                    index = vault.read("index")
                    c = next((x for x in index["clients"] if x["id"] == m["clientId"]), None)
                    if not c:
                        raise cas.CasError("That client no longer exists.")
                    rid = vault.new_id()
                    vault.write("review-" + rid, client["data"])
                    c["reviews"].append({**m["summary"], "id": rid})
                    vault.write("index", index)
                self.send(200, c)
            elif path == "/api/reviews/delete":
                m = json.loads(body)
                with vault.lock:
                    index = vault.read("index")
                    c = next((x for x in index["clients"] if x["id"] == m["clientId"]), None)
                    if not c or not any(r["id"] == m["id"] for r in c["reviews"]):
                        raise cas.CasError("That review no longer exists.")
                    vault.delete("review-" + m["id"])
                    c["reviews"] = [r for r in c["reviews"] if r["id"] != m["id"]]
                    vault.write("index", index)
                self.send(200, c)
            elif path == "/api/reviews/combine":
                ids = json.loads(body)["ids"]
                if not ids or not all(__import__("re").fullmatch(r"[0-9a-f]{16}", i) for i in ids):
                    raise cas.CasError("Unknown review.")
                client["data"] = combine([vault.read("review-" + i) for i in dict.fromkeys(ids)])
                self.send(200, client["data"])
            elif path == "/api/reviews/open":
                rid = json.loads(body)["id"]
                if not __import__("re").fullmatch(r"[0-9a-f]{16}", rid):
                    raise cas.CasError("Unknown review.")
                client["data"] = vault.read("review-" + rid)
                self.send(200, client["data"])
            elif path == "/api/stocks/fetch":
                with lock:
                    if not job["running"]:
                        job.update(running=True, done=0, total=1, message="Starting", problems={})
                        threading.Thread(target=run_fetch, args=(set(json.loads(body)["codes"]),), daemon=True).start()
                self.send(202, job)
            elif path == "/api/history/fetch":
                with lock:
                    if job["running"]:
                        raise cas.CasError("Another download is still running. Try again when it finishes.")
                    job.update(running=True, done=0, total=1, message="Starting", problems={})
                    threading.Thread(target=run_history, daemon=True).start()
                self.send(202, job)
            elif path == "/api/stocks/import":
                name = unquote(self.headers.get("X-File-Name", "file"))
                found = holdings.add_file(body, holdings.month_of(name), name[:120], dataset()["funds"])
                if not found:
                    raise cas.CasError("No fund in this file could be matched. Use the AMC's monthly portfolio file (Excel or zip).")
                self.send(200, {"found": found})
            else:
                self.send(404, {"error": "Not found"})
        except VaultError as e:
            self.send(423, {"error": str(e)})
        except (cas.CasError, RuntimeError) as e:
            self.send(400, {"error": str(e)})
        except Exception as e:  # never show a bare failure; the details help with fixing it
            self.send(500, {"error": f"Something went wrong while reading this file ({type(e).__name__}: {str(e)[:150]})."})

    def log_message(self, *args):
        pass


if __name__ == "__main__":
    url = f"http://127.0.0.1:{PORT}/"
    try:
        server = ThreadingHTTPServer(("127.0.0.1", PORT), Handler)
    except OSError:
        print("Portfolio Review is already running. Opening it in your browser.")
        webbrowser.open(url)
        raise SystemExit
    print(f"Portfolio Review is running at {url}\nKeep this window open. Press Control+C to stop.")
    if "--no-browser" not in __import__("sys").argv:
        webbrowser.open(url)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
