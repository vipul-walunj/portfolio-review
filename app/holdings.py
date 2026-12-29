"""Stock holdings of funds, from the monthly portfolio files AMCs publish.

Only AMCs whose page openly lists its files are downloaded. The others either
refuse automated requests or build the list in the browser; for those the user
downloads the file and imports it. Public data only, so it is saved in data/.
"""
import html
import io
import json
import re
import subprocess
import threading
import zipfile
from datetime import date, timedelta
from urllib.parse import quote, unquote, urljoin

from rapidfuzz import fuzz

from shared import DATA, amfi

STORE = DATA / "stocks.json"
SITES = {
    "PPFAS": "https://amc.ppfas.com/downloads/portfolio-disclosure/",
    "Nippon India": "https://mf.nipponindiaim.com/investor-service/downloads/factsheet-portfolio-and-other-disclosures",
    "DSP": "https://www.dspim.com/mandatory-disclosures/portfolio-disclosures",
    "Groww": "https://growwmf.in/statutory-disclosure/portfolio",
    "Baroda BNP Paribas": "https://www.barodabnpparibasmf.in/downloads/monthly-portfolio-scheme",
    "Helios": "https://www.heliosmf.in/portfolio-disclosure/",
    "Capitalmind": "https://capitalmindmf.com/statutory-disclosures.html",
}
SAVING = threading.Lock()
MAX_BYTES = 60_000_000
MONTHS = "jan feb mar apr may jun jul aug sep oct nov dec".split()
FILLER = set("fund the an of plan scheme regular direct growth open ended parikh limited".split())


def download(url):
    r = subprocess.run(["curl", "-sSL", "--fail", "--proto", "=https", "--proto-redir", "=https", "-m", "120",
                        "--max-filesize", str(MAX_BYTES), "-A", "Mozilla/5.0 (Macintosh)", url], capture_output=True)
    if r.returncode:
        raise RuntimeError("site did not respond" if r.returncode != 22 else "site refused the request")
    return r.stdout


def month_of(text):
    """'..._November_30_2026.xls' -> '2026-11'. None if no month is named."""
    t = unquote(text.rsplit("/", 1)[-1].split("?")[0]).lower()
    m = re.search(r"(" + "|".join(MONTHS) + r")[a-z]*", t)
    if not m:
        return None
    y = re.search(r"(20\d\d)", t) or re.search(r"(?<!\d)(\d\d)(?=\.\w+$)", t)
    month = MONTHS.index(m[1]) + 1
    if y:
        return f"{int(y[1]) % 100 + 2000}-{month:02d}"
    today = date.today()  # no year in the name: it must be the latest such month
    return f"{today.year - (month > today.month)}-{month:02d}"


def find_files(page, base):
    """Links to the latest month's complete portfolio files."""
    t = html.unescape(page.replace("\\/", "/").replace("\\u002F", "/"))
    links = dict.fromkeys(re.findall(r"""["'(]([^"'()<>]+?\.(?:xlsx|xls|zip)(?:\?[^"'<>)]*)?)["')]""", t, re.I))
    out = {}
    for link in links:
        name = unquote(link.rsplit("/", 1)[-1]).lower()
        if "/" not in link or not re.search(r"month|portfolio", name) \
                or re.search(r"fortnight|half|aaum|overlap|performance|exposure|isin-debt", name):
            continue
        if month := month_of(link):
            out.setdefault(month, []).append(quote(urljoin(base, link), safe=":/?&=%+,~#"))
    return (max(out), out[max(out)]) if out else (None, [])


def words(name):
    name = re.sub(r"\(.*?\)", " ", name.lower().replace("&", " and "))
    name = re.sub(r"\b(mid|small|large|multi|flexi) caps?\b", r"\1cap", name)
    return [w for w in re.findall(r"[a-z0-9]+", name) if w not in FILLER]


def sheets(data):
    """Yield rows for every sheet of an .xlsx, .xls or .zip, whatever its extension says."""
    if data[:4] == b"PK\x03\x04":
        z = zipfile.ZipFile(io.BytesIO(data))
        if "[Content_Types].xml" not in z.namelist():
            budget = MAX_BYTES * 4
            for i in z.infolist():
                if re.search(r"\.xlsx?$", i.filename, re.I) and not i.filename.startswith("__MACOSX"):
                    budget -= i.file_size
                    if budget < 0:
                        raise RuntimeError("The zip file is too large.")
                    yield from sheets(z.read(i))
            return
        import openpyxl
        book = openpyxl.load_workbook(io.BytesIO(data), read_only=True, data_only=True)
        for s in book.worksheets:
            s.reset_dimensions()
            yield [list(r) for r in s.iter_rows(values_only=True)]
    elif data[:4] == b"\xd0\xcf\x11\xe0":
        import xlrd
        for s in xlrd.open_workbook(file_contents=data).sheets():
            yield [s.row_values(i) for i in range(s.nrows)]
    else:
        raise RuntimeError("This is not an Excel or zip file.")


def number(x):
    try:
        return float(str(x).replace(",", "").replace("%", "").strip())
    except ValueError:
        return None


def is_share(isin):
    # Indian ISINs: characters 8-9 are 01 for ordinary shares. Foreign ones are kept as they are.
    return isin[7:9] == "01" if isin.startswith("INE") else not isin.startswith("IN")


def parse_sheet(rows):
    head = next((i for i, r in enumerate(rows[:40]) if any("isin" in str(c).lower() for c in r)
                 and any("%" in str(c) for c in r)), None)
    if head is None:
        return None
    cols = [re.sub(r"\s+", " ", str(c or "")).lower() for c in rows[head]]
    ic = next(i for i, c in enumerate(cols) if "isin" in c)
    pc = next((i for i, c in enumerate(cols) if "%" in c and re.search(r"net|nav|aum|asset", c)), None)
    nc = next((i for i, c in enumerate(cols) if "name" in c or "instrument" in c or "issuer" in c), None)
    if pc is None or nc is None:
        return None
    top = [str(c).strip() for r in rows[:head] for c in r if isinstance(c, str)]
    top = [re.sub(r"^(scheme( name)?\s*[:\-]+|[A-Z]{2}\d{2}\s*-)\s*", "", t, flags=re.I) for t in top]
    title = next((t for t in top if re.search(r"\b(fund|etf|fof|scheme)\b", t, re.I)
                  and not re.search(r"mutual fund$|statement|portfolio as", t, re.I)), None)
    if not title:
        return None
    title = re.split(r"\(|\bas on\b", title, flags=re.I)[0].strip(" -:")
    raw, every = {}, 0
    for r in rows[head + 1:]:
        if len(r) <= max(ic, pc, nc):
            continue
        isin, pct = str(r[ic] or "").strip().upper(), number(r[pc])
        if pct is None or not re.fullmatch(r"[A-Z]{2}[A-Z0-9]{9}\d", isin):
            continue
        every += pct
        if is_share(isin) and pct > 0:
            name = re.sub(r"\s+", " ", str(r[nc])).strip(" *^#$@~")
            raw[isin] = [isin, name, raw.get(isin, [0, 0, 0])[2] + pct]
    scale = 100 if 0 < every <= 1.6 else 1  # some files store 8.59% as 0.0859
    return title, sorted(([i, n, round(p * scale, 3)] for i, n, p in raw.values()), key=lambda s: -s[2])


def load():
    return json.loads(STORE.read_text(encoding="utf-8")) if STORE.exists() else {}


def match(title, funds, amc=None):
    """Find the Fund Finder fund a sheet belongs to. Strict: a wrong match is worse than none."""
    want = " ".join(words(title))
    pool = [f for f in funds if not amc or f["amc"] == amc]
    exact = [f for f in pool if " ".join(words(f["name"])) == want]
    if exact:
        return exact[0]
    scored = sorted(((fuzz.token_sort_ratio(want, " ".join(words(f["name"]))), f["code"], f) for f in pool), key=lambda s: -s[0])
    if scored and scored[0][0] >= 93 and (len(scored) == 1 or scored[0][0] - scored[1][0] >= 3):
        return scored[0][2]
    return None


def add_file(data, month, source, funds, amc=None):
    """Read one file into the store. Returns the names of the funds found."""
    new, found = {}, []
    for rows in sheets(data):
        parsed = parse_sheet(rows)
        if not parsed:
            continue
        sheet_month = month
        for r in rows[:12]:
            for c in r:
                if hasattr(c, "year"):
                    sheet_month = sheet_month or f"{c.year}-{c.month:02d}"
                elif isinstance(c, str) and re.search(r"as on|as at|ended|ending", c, re.I):
                    sheet_month = sheet_month or month_of(c.replace("/", " "))
        fund = match(parsed[0], funds, amc)
        if fund and parsed[1]:
            new[fund["code"]] = {"month": sheet_month or "unknown", "source": source, "stocks": parsed[1]}
            found.append(fund["name"])
    if new:
        with SAVING:  # a download and an import may finish together
            amfi.write_json(STORE, {**load(), **new})
    return found


def expected_month(today=None):
    """AMCs have ten days after month-end to publish."""
    today = today or date.today()
    d = today.replace(day=1) - timedelta(days=1)
    if today.day <= 10:
        d = d.replace(day=1) - timedelta(days=1)
    return f"{d:%Y-%m}"


def fetch(codes, funds, progress):
    """Download files for the given funds. Returns {amc: message} for any that failed."""
    store, want, problems = load(), {}, {}
    for f in funds:
        if f["code"] in codes and f["type"] != "Debt" and f["amc"] in SITES \
                and store.get(f["code"], {}).get("month", "") < expected_month():
            want.setdefault(f["amc"], []).append(f)
    for n, (amc, held) in enumerate(want.items()):
        progress(n, len(want), f"Getting {amc} portfolio files")
        try:
            month, files = find_files(download(SITES[amc]).decode("utf-8", "replace"), SITES[amc])
            if len(files) > 3:  # one file per scheme: take only the ones needed
                named = [u for u in files if any(set(words(f["name"])) <= set(words(unquote(u).rsplit("/", 1)[-1]
                         .replace("_", " ").replace("-", " "))) | {"and"} for f in held)]
                files = named or files
            found = []
            for url in files[:12]:
                found += add_file(download(url), month, f"{amc} website", funds, amc)
            missing = [f["name"] for f in held if f["name"] not in found]
            if missing:
                problems[amc] = "No holdings found for " + ", ".join(missing)
        except Exception as e:  # one AMC changing its site must not stop the rest
            problems[amc] = f"{amc}: {str(e)[:120]}"
    return problems
