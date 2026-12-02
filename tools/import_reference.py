#!/usr/bin/env python
"""
Import the Customs reference files (Tariff Guide, Import Control List, SCL chart) into TradeFlow AI.

Run it again every time Customs publishes an update (about every 6 months). Nothing is overwritten: each run creates
a NEW version that is validated and staged, and only goes live when you activate it. The old version is kept, so a bad
import is undone by activating the previous version again.

    parse     read the three Customs files, check them, write JSON + a report to a folder (touches nothing online)
    load      stage that folder as new versions in Supabase and print what changed versus the live data
    activate  make a staged (or previous) version live; this is one atomic swap

Needs:  pip install pdfplumber        (Python 3.9+; nothing else)

Examples (PowerShell):
    python tools/import_reference.py parse --tariff "D:/Downloads/Tariff-Guide-Updated-03.11.2026.zip" ^
        --icl "D:/Downloads/Consolidated-List.pdf" --scl "D:/Downloads/SCL-Chart.pdf" --out build/ref-2026-11 ^
        --tariff-date 2026-11-03 --icl-date 2026-04-01 --scl-date 2026-11-03
    $env:SUPABASE_URL="https://xxxx.supabase.co"; $env:SUPABASE_SECRET_KEY="sb_secret_..."
    python tools/import_reference.py load --in build/ref-2026-11
    python tools/import_reference.py activate --version <uuid printed by load>

The secret key stays in your own environment. It is never put in the app, the browser or the repository.
"""
from __future__ import annotations

import argparse
import json
import os
import re
import sys
import tempfile
import uuid
import zipfile
from datetime import date, datetime
from pathlib import Path
from urllib import error as urlerror
from urllib import request as urlrequest

# --------------------------------------------------------------------------------------------- helpers

CODE_RE = re.compile(r"^\d{4}\.\d{2}(\.\d{2})?$")  # 9401.10 or 9401.10.10
HEADING_RE = re.compile(r"^\d{2}\.\d{2}$")  # 94.01
DASHES_RE = re.compile(r"^-+$")


def norm(s: str | None) -> str:
    return re.sub(r"[^a-z0-9]", "", (s or "").lower())


def clean(s: str | None) -> str:
    return re.sub(r"\s+", " ", (s or "").replace("\n", " ")).strip()


def digits(s: str) -> str:
    return re.sub(r"\D", "", s)


def parse_pct(cell: str) -> tuple[float | None, str]:
    """Return (percentage or None, how it was printed). 'Free' and 'Ex' (exempt) are 0. Anything else is not guessed."""
    t = clean(cell)
    if not t:
        return None, ""
    # The PDFs sometimes print values letter-spaced ("1 8 %", "2 . 5 %", "E x", "F r e e"): compare without any spaces.
    compact = re.sub(r"\s+", "", t)
    low = compact.lower()
    if low in ("free", "ex", "exempt", "nil"):
        return 0.0, t
    m = re.fullmatch(r"(\d+(?:\.\d+)?)%", compact)
    if m:
        return float(m.group(1)), t
    return None, t  # specific/compound duty ("Rs. 5/kg"): kept as printed, not turned into a number


def need_pdfplumber():
    try:
        import pdfplumber  # noqa: F401
        return pdfplumber
    except ImportError:
        sys.exit("pdfplumber is required:  pip install pdfplumber")


class Stack:
    """Builds a full description for a row from its parents: 'Seats ... : Used'. A bare 'Used' or 'Other' is useless."""

    def __init__(self) -> None:
        self.parts: dict[int, str] = {}

    def push(self, level: int, text: str) -> None:
        text = text.strip().rstrip(":;").strip()
        for k in [k for k in self.parts if k >= level]:
            del self.parts[k]
        if text:
            self.parts[level] = text

    def full(self) -> str:
        return " - ".join(self.parts[k] for k in sorted(self.parts))[:600]


# --------------------------------------------------------------------------------------------- tariff


def header_names(rows: list[list[str]]) -> tuple[list[str], int] | None:
    """Find the two header rows and give every column a stable name (e.g. 'pal_gen', 'sscl', 'pref_ap')."""
    for i, r in enumerate(rows[:4]):
        if any(norm(c) == "hscode" for c in r):
            h0 = r
            h1 = rows[i + 1] if i + 1 < len(rows) else [""] * len(r)
            names: list[str] = []
            group = ""
            for j in range(len(h0)):
                a, b = norm(h0[j]), norm(h1[j] if j < len(h1) else "")
                if a:
                    group = a
                if b:
                    names.append(f"{group}_{b}" if group and group != b else b)
                else:
                    names.append(a if a else "")
            return names, i + 2
    return None


def find_col(names: list[str], *wanted: str, prefix: bool = False) -> int | None:
    for w in wanted:
        for i, n in enumerate(names):
            if (n.startswith(w) if prefix else n == w):
                return i
    return None


def parse_tariff(folder: Path, report: dict) -> tuple[list[dict], list[dict]]:
    pdfplumber = need_pdfplumber()
    chap_files: dict[str, Path] = {}
    for p in folder.rglob("*.pdf"):
        if p.name.startswith("~$"):
            continue
        m = re.search(r"Chap_?(\d{2})", p.name, re.I)
        if m:
            chap_files[m.group(1)] = p
    expected = [f"{n:02d}" for n in range(1, 98) if n != 77]  # chapter 77 is reserved
    report["tariff_chapters_missing"] = [c for c in expected if c not in chap_files]
    rows_out: dict[str, dict] = {}
    notes_out: list[dict] = []
    dups: list[str] = []
    rate_gaps = 0
    unparsed: dict[str, int] = {}
    pages_without_header = 0

    for ch in sorted(chap_files):
        pdf = pdfplumber.open(chap_files[ch])
        first_table_page = None
        stack = Stack()
        for pi, page in enumerate(pdf.pages):
            # A chapter's note pages can carry small tables (paper weights, tin content) ahead of the tariff table, so the
            # tariff table is the one that has the HS Code header, not simply the first table on the page.
            tables = page.find_tables()
            table, hn = None, None
            for t in tables:
                rows = t.extract()
                h = header_names([[clean(c) for c in r] for r in rows]) if rows else None
                if h:
                    table, hn = rows, h
                    break
            if table is None and tables:
                table = tables[0].extract()
            if not hn:
                if table and first_table_page is not None:
                    pages_without_header += 1  # a continuation page without a header row
                continue
            if first_table_page is None:
                first_table_page = pi
            names, start = hn
            tbl = [[clean(c) for c in r] + [""] * (len(names) - len(r)) for r in table]
            ci = {
                "hdg": find_col(names, "hshdg"), "code": find_col(names, "hscode"), "dash": None,
                "desc": find_col(names, "description"), "unit": find_col(names, "unit"),
                "icl": find_col(names, "iclslsi"), "cid": find_col(names, "genduty"), "vat": find_col(names, "vat"),
                "pal": find_col(names, "pal_gen"), "sscl": find_col(names, "sscl"),
            }
            if ci["code"] is not None:
                ci["dash"] = ci["code"] + 1  # the narrow column right after the code holds the '-' / '--' / '---' marks
            for need in ("cid", "vat", "pal", "sscl"):
                if ci[need] is None:
                    report.setdefault("tariff_missing_columns", []).append(f"{chap_files[ch].name} p{pi+1}: {need}")
            skip = {ci["hdg"], ci["code"], ci["dash"], ci["desc"]}
            for r in tbl[start:]:
                g = lambda k: r[ci[k]] if ci[k] is not None and ci[k] < len(r) else ""  # noqa: E731
                code, hdg, desc, dash = g("code"), g("hdg"), g("desc"), g("dash")
                level = len(dash) if DASHES_RE.match(dash or "") else 0
                if hdg and HEADING_RE.match(hdg):
                    stack.push(0, desc)
                    level = 0
                elif desc and not code:
                    stack.push(max(level, 1), desc)  # an un-coded grouping line such as '- Swivel seats'
                is_code = bool(code and CODE_RE.match(code))
                rates = {k: parse_pct(g(k)) for k in ("cid", "pal", "vat", "sscl")}
                has_data = bool(g("unit") or any(v[1] for v in rates.values()))
                if is_code:
                    stack.push(level if level else (2 if len(code) == 7 else 3), desc)
                    hs = code
                elif hdg and HEADING_RE.match(hdg) and has_data:
                    hs = hdg  # a heading that is itself a tariff line
                else:
                    continue
                raw = {names[j]: r[j] for j in range(len(names)) if r[j] and j not in skip and names[j]}
                row = {
                    "hs_code": hs, "description": stack.full() or desc or hs, "unit": g("unit") or None,
                    "icl_slsi": g("icl") or None, "chapter": ch,
                    "cid_pct": rates["cid"][0], "pal_pct": rates["pal"][0], "sscl_pct": rates["sscl"][0], "vat_pct": rates["vat"][0],
                    "source_page": pi + 1, "raw": raw, "placeholder": False,
                }
                for k, (val, shown) in rates.items():
                    if shown and val is None:
                        unparsed[shown] = unparsed.get(shown, 0) + 1
                if hs in rows_out:
                    dups.append(hs)
                    continue
                if has_data and (row["vat_pct"] is None and not rates["vat"][1]):
                    rate_gaps += 1  # a priced line with no VAT cell at all: worth a look
                rows_out[hs] = row
        # Chapter notes: every page before the first page that has the tariff table.
        stop = first_table_page if first_table_page is not None else min(1, len(pdf.pages))
        text = "\n".join((pdf.pages[i].extract_text(x_tolerance=1.5) or "") for i in range(stop)).strip()
        lines = [ln.strip() for ln in text.splitlines() if ln.strip()]
        title_lines: list[str] = []
        body_start = len(lines)
        for i, ln in enumerate(lines[1:], start=1):
            if re.match(r"^notes?\b", ln, re.I) or re.match(r"^sub-?heading notes?\b", ln, re.I):
                body_start = i
                break
            title_lines.append(ln)
        title = f"Chapter {int(ch)}: " + (" ".join(title_lines)[:300] if title_lines else "")
        notes_out.append({"chapter": ch, "title": title.strip().rstrip(":"), "notes": "\n".join(lines[body_start:])[:20000] or None})
        print(f"  chapter {ch}: {sum(1 for r in rows_out.values() if r['chapter'] == ch)} lines", flush=True)

    report["tariff_rows"] = len(rows_out)
    report["tariff_duplicates"] = len(dups)
    report["tariff_priced_lines_without_vat_cell"] = rate_gaps
    report["tariff_pages_without_header"] = pages_without_header
    report["tariff_unparsed_rate_samples"] = dict(sorted(unparsed.items(), key=lambda kv: -kv[1])[:25])
    return list(rows_out.values()), notes_out


# --------------------------------------------------------------------------------------------- import control list


def parse_icl(pdf_path: Path, report: dict) -> list[dict]:
    pdfplumber = need_pdfplumber()
    pdf = pdfplumber.open(pdf_path)
    out: dict[str, dict] = {}
    stack = Stack()
    dups = 0
    flag_values: dict[str, int] = {}
    for pi, page in enumerate(pdf.pages):
        tables = page.find_tables()
        if not tables:
            continue
        rows = [[clean(c) for c in r] for r in tables[0].extract()]
        hdr_i = next((i for i, r in enumerate(rows[:4]) if any(norm(c) == "hscode" for c in r)), None)
        if hdr_i is None:
            continue
        names = [norm(c) for c in rows[hdr_i]]
        col = {
            "hdg": 0, "code": find_col(names, "hscode"), "desc": find_col(names, "description"),
            "licence": find_col(names, "import", prefix=True), "suspended": find_col(names, "suspended", prefix=True),
            "banned": find_col(names, "banned", prefix=True), "animal": find_col(names, "animal", prefix=True),
            "plant": find_col(names, "plant", prefix=True),
        }
        if col["code"] is None or col["desc"] is None:
            continue
        dash_col = col["code"] + 1
        for r in rows[hdr_i + 1:]:
            r = r + [""] * (len(names) - len(r))
            g = lambda k: r[col[k]] if col[k] is not None else ""  # noqa: E731
            code, hdg, desc = g("code"), g("hdg"), g("desc")
            dash = r[dash_col] if dash_col < len(r) else ""
            level = len(dash) if DASHES_RE.match(dash or "") else 0
            if hdg and HEADING_RE.match(hdg):
                stack.push(0, desc)
            elif desc:
                stack.push(max(level, 1) + (1 if code else 0), desc)
            flags = {k: g(k) for k in ("licence", "suspended", "banned", "animal", "plant")}
            if not any(flags.values()):
                continue
            hs = code if (code and CODE_RE.match(code)) else (hdg if HEADING_RE.match(hdg or "") else None)
            if not hs:
                continue
            for k, v in flags.items():
                if v:
                    flag_values[f"{k}={v}"] = flag_values.get(f"{k}={v}", 0) + 1
            banned, licence, susp = bool(flags["banned"]), bool(flags["licence"]), bool(flags["suspended"])
            animal, plant = bool(flags["animal"]), bool(flags["plant"])
            status = "banned" if banned else "quarantine" if (animal or plant) else "licence" if licence else "restricted"
            bits = []
            if licence: bits.append("import licence needed (ICL)")
            if susp: bits.append("ICL suspended (SL): check the current position")
            if banned: bits.append("banned (B)")
            if animal: bits.append("animal quarantine certificate (AQ)")
            if plant: bits.append("plant quarantine certificate (NPQS)")
            row = {
                "hs_code": hs, "description": stack.full() or desc, "licence": licence, "suspended": susp, "banned": banned,
                "animal_quarantine": animal, "plant_quarantine": plant, "status": status,
                "authority": None, "note": "; ".join(bits).capitalize() + ". Source: Consolidated Import Control List.",
            }
            if hs in out:
                dups += 1
                continue
            out[hs] = row
    report["icl_rows"] = len(out)
    report["icl_duplicates"] = dups
    report["icl_flag_values_seen"] = flag_values
    report["icl_by_status"] = {s: sum(1 for r in out.values() if r["status"] == s) for s in ("licence", "restricted", "banned", "quarantine")}
    return list(out.values())


# --------------------------------------------------------------------------------------------- SCL


def parse_scl(pdf_path: Path, report: dict) -> list[dict]:
    pdfplumber = need_pdfplumber()
    pdf = pdfplumber.open(pdf_path)
    out: dict[str, dict] = {}
    odd: list[str] = []
    # The chart mixes "03.02" (a heading) with "0305.52.00" (a full line).
    code_re = re.compile(r"^(\d{2}\.\d{2}|\d{4}(\.\d{2}){0,2})$")
    for page in pdf.pages:
        for t in page.find_tables()[:1]:
            for r in t.extract():
                r = [clean(c) for c in r] + [""] * 4
                hs_cell, desc, rate, valid = r[0], r[1], r[2], r[3]
                if norm(hs_cell) == "hs":
                    continue
                raw_codes = [c for c in re.split(r"[\s,]+", (r[0] or "").strip()) if c]
                # codes may be split across lines inside one cell
                codes = [c for c in raw_codes if code_re.match(c)]
                if not codes:
                    if any(r[:3]):
                        odd.append(" | ".join(r[:3])[:120])
                    continue
                per_kg = re.search(r"Rs\.?\s*([\d,]+(?:\.\d+)?)\s*/?-?\s*(?:per|/)\s*kg", rate, re.I)
                pct = re.search(r"(\d+(?:\.\d+)?)\s*%", rate)
                higher = "higher" in rate.lower()
                cents = re.search(r"(\d+(?:\.\d+)?)\s*cents?\s*(?:per|/)\s*kg", rate, re.I)  # "Rs. 25 cents per kg" = Rs 0.25
                kg = float(per_kg.group(1).replace(",", "")) if per_kg and not cents else (float(cents.group(1)) / 100 if cents else None)
                pc = float(pct.group(1)) if pct else None
                rule = "higher_of" if (kg is not None and pc is not None and higher) else "per_kg" if (kg is not None and pc is None) else "pct" if (pc is not None and kg is None) else "other"
                vd = None
                m = re.search(r"(\d{1,2})/(\d{1,2})/(\d{4})", valid)
                if m:
                    vd = date(int(m.group(3)), int(m.group(2)), int(m.group(1))).isoformat()
                for c in codes:
                    out[c] = {"hs_code": c, "description": desc, "rate_text": rate, "rate_per_kg": kg, "rate_pct": pc, "rule": rule, "valid_until": vd}
    report["scl_rows"] = len(out)
    report["scl_by_rule"] = {k: sum(1 for r in out.values() if r["rule"] == k) for k in ("per_kg", "pct", "higher_of", "other")}
    report["scl_unrecognised_rows"] = odd[:20]
    report["scl_valid_until"] = sorted({r["valid_until"] for r in out.values() if r["valid_until"]})
    return list(out.values())


# --------------------------------------------------------------------------------------------- parse command


def date_arg(s: str | None) -> str | None:
    if not s:
        return None
    return datetime.strptime(s, "%Y-%m-%d").date().isoformat()


def guess_date(text: str) -> str | None:
    m = re.search(r"(\d{2})\.(\d{2})\.(\d{4})", text)
    return date(int(m.group(3)), int(m.group(2)), int(m.group(1))).isoformat() if m else None


def cmd_parse(a: argparse.Namespace) -> None:
    out = Path(a.out)
    out.mkdir(parents=True, exist_ok=True)
    only = set((a.only or "tariff,icl,scl").split(","))

    def previous(name: str, default):
        f = out / f"{name}.json"
        return json.loads(f.read_text(encoding="utf-8")) if f.exists() else default

    # --only lets you re-parse one file without redoing the others (the tariff takes a few minutes).
    report: dict = previous("report", {}) if a.only else {}
    tariff, notes = previous("tariff", []), previous("chapter_notes", [])
    icl, scl = previous("control_list", []), previous("scl", [])
    if "tariff" in only:
        src = Path(a.tariff)
        if src.suffix.lower() == ".zip":
            tmp = tempfile.mkdtemp(prefix="tariff-")  # always a new, empty folder: the archive is untrusted data
            with zipfile.ZipFile(src) as z:
                for n in z.namelist():  # refuse paths that try to leave the folder
                    if Path(n).is_absolute() or ".." in Path(n).parts:
                        sys.exit(f"Refusing unsafe path in zip: {n}")
                z.extractall(tmp)
            src = Path(tmp)
        print("Tariff Guide ...", flush=True)
        tariff, notes = parse_tariff(src, report)
    if "icl" in only:
        print("Import Control List ...", flush=True)
        icl = parse_icl(Path(a.icl), report)
    if "scl" in only:
        print("SCL chart ...", flush=True)
        scl = parse_scl(Path(a.scl), report)

    meta = {
        "created": datetime.now().isoformat(timespec="seconds"),
        "tariff": {"label": f"Tariff Guide {a.tariff_date or guess_date(a.tariff) or ''}".strip(), "source": Path(a.tariff).name,
                   "effective_date": date_arg(a.tariff_date) or guess_date(a.tariff)},
        "control_list": {"label": f"Consolidated Import Control List {a.icl_date or guess_date(a.icl) or ''}".strip(), "source": Path(a.icl).name,
                         "effective_date": date_arg(a.icl_date) or guess_date(a.icl)},
        "scl": {"label": f"SCL chart {a.scl_date or guess_date(a.scl) or ''}".strip(), "source": Path(a.scl).name,
                "effective_date": date_arg(a.scl_date) or guess_date(a.scl)},
    }
    for name, data in (("tariff", tariff), ("chapter_notes", notes), ("control_list", icl), ("scl", scl), ("meta", meta), ("report", report)):
        (out / f"{name}.json").write_text(json.dumps(data, ensure_ascii=False, indent=1), encoding="utf-8")

    print("\n=== PARSE REPORT ===")
    print(json.dumps(report, indent=1, ensure_ascii=False))
    problems = []
    if report.get("tariff_rows", 0) < 5000:
        problems.append(f"tariff has only {report.get('tariff_rows', 0)} rows")
    if report.get("tariff_chapters_missing"):
        problems.append(f"tariff chapters missing: {report['tariff_chapters_missing']}")
    if report.get("tariff_missing_columns"):
        problems.append("some tariff pages lack an expected duty column")
    if report.get("icl_rows", 0) < 100:
        problems.append(f"control list has only {report.get('icl_rows', 0)} rows")
    if report.get("scl_rows", 0) < 20:
        problems.append(f"SCL has only {report.get('scl_rows', 0)} rows")
    if problems:
        print("\nLOOK AT THESE BEFORE LOADING:\n - " + "\n - ".join(problems))
    else:
        print("\nNo structural problems found. Spot-check a few lines against the PDFs, then run: load --in", out)


# --------------------------------------------------------------------------------------------- backends


class Backend:
    def select(self, view: str, columns: str) -> list[dict]: raise NotImplementedError
    def insert(self, table: str, rows: list[dict]) -> None: raise NotImplementedError
    def activate(self, version_id: str) -> None: raise NotImplementedError
    def delete_version(self, version_id: str) -> None: raise NotImplementedError


def http(method: str, url: str, headers: dict, body=None) -> bytes:
    data = json.dumps(body).encode("utf-8") if body is not None else None
    req = urlrequest.Request(url, data=data, method=method, headers={**headers, "Content-Type": "application/json"})
    try:
        with urlrequest.urlopen(req, timeout=120) as r:
            return r.read()
    except urlerror.HTTPError as e:
        sys.exit(f"{method} {url.split('?')[0]} failed: {e.code} {e.read().decode('utf-8', 'replace')[:600]}")


class RestBackend(Backend):
    """Supabase REST API with the service (secret) key. This is the normal path."""

    def __init__(self, url: str, key: str) -> None:
        self.base = url.rstrip("/") + "/rest/v1"
        self.h = {"apikey": key, "Authorization": f"Bearer {key}"}

    def select(self, view: str, columns: str) -> list[dict]:
        out: list[dict] = []
        step = 1000
        for off in range(0, 10**7, step):
            chunk = json.loads(http("GET", f"{self.base}/{view}?select={columns}&order=hs_code&limit={step}&offset={off}", self.h) or b"[]")
            out += chunk
            if len(chunk) < step:
                break
        return out

    def insert(self, table: str, rows: list[dict]) -> None:
        http("POST", f"{self.base}/{table}", {**self.h, "Prefer": "return=minimal"}, rows)

    def activate(self, version_id: str) -> None:
        http("POST", f"{self.base}/rpc/activate_reference_version", self.h, {"p_version": version_id})

    def delete_version(self, version_id: str) -> None:
        http("DELETE", f"{self.base}/reference_versions?id=eq.{version_id}", self.h)


class SqlBackend(Backend):
    """Supabase Management API (a personal access token). Only for one-off setup; prefer the REST backend."""

    def __init__(self, project: str, token: str) -> None:
        self.url = f"https://api.supabase.com/v1/projects/{project}/database/query"
        self.h = {"Authorization": f"Bearer {token}"}

    def q(self, sql: str):
        raw = http("POST", self.url, self.h, {"query": sql})
        return json.loads(raw or b"[]")

    def select(self, view: str, columns: str) -> list[dict]:
        return self.q(f"select {columns} from public.{view} order by hs_code")

    def insert(self, table: str, rows: list[dict]) -> None:
        payload = json.dumps(rows, ensure_ascii=False).replace("\u0000", "")
        tag = "j" + uuid.uuid4().hex[:8]
        # Name the columns: otherwise columns missing from the JSON become NULL instead of taking their defaults.
        cols = ", ".join(f'"{c}"' for c in rows[0].keys())
        self.q(f"insert into public.{table} ({cols}) select {cols} from jsonb_populate_recordset(null::public.{table}, ${tag}${payload}${tag}$::jsonb)")

    def activate(self, version_id: str) -> None:
        self.q(f"select public.activate_reference_version('{uuid.UUID(version_id)}')")

    def delete_version(self, version_id: str) -> None:
        self.q(f"delete from public.reference_versions where id = '{uuid.UUID(version_id)}'")


def backend_from(a: argparse.Namespace) -> Backend:
    if a.backend == "sql":
        project, token = os.environ.get("SUPABASE_PROJECT_REF"), os.environ.get("SUPABASE_ACCESS_TOKEN")
        if not project or not token:
            sys.exit("Set SUPABASE_PROJECT_REF and SUPABASE_ACCESS_TOKEN for --backend sql")
        return SqlBackend(project, token)
    url, key = os.environ.get("SUPABASE_URL"), os.environ.get("SUPABASE_SECRET_KEY")
    if not url or not key:
        sys.exit("Set SUPABASE_URL and SUPABASE_SECRET_KEY in your environment (the secret key, never the publishable one).")
    return RestBackend(url, key)


# --------------------------------------------------------------------------------------------- load / diff


def same(a, b) -> bool:
    """The database can return numbers as strings ("15"); compare values, not types."""
    if a is None or b is None:
        return a is None and b is None
    try:
        return float(a) == float(b)
    except (TypeError, ValueError):
        return str(a) == str(b)


def diff_tariff(old: list[dict], new: list[dict]) -> dict:
    o, n = {r["hs_code"]: r for r in old}, {r["hs_code"]: r for r in new}
    keys = ("cid_pct", "pal_pct", "sscl_pct", "vat_pct")
    changed = [c for c in o.keys() & n.keys() if not all(same(o[c].get(k), n[c].get(k)) for k in keys)]
    examples = [{"hs_code": c, "old": {k: o[c].get(k) for k in keys}, "new": {k: n[c].get(k) for k in keys}} for c in sorted(changed)[:10]]
    return {"added": len(n.keys() - o.keys()), "removed": len(o.keys() - n.keys()), "rates_changed": len(changed), "examples": examples}


def diff_simple(old: list[dict], new: list[dict], fields: tuple[str, ...]) -> dict:
    o, n = {r["hs_code"]: r for r in old}, {r["hs_code"]: r for r in new}
    changed = [c for c in o.keys() & n.keys() if not all(same(o[c].get(k), n[c].get(k)) for k in fields)]
    return {"added": len(n.keys() - o.keys()), "removed": len(o.keys() - n.keys()), "changed": len(changed)}


def batches(rows: list[dict], size: int):
    for i in range(0, len(rows), size):
        yield rows[i:i + size]


def cmd_load(a: argparse.Namespace) -> None:
    d = Path(a.inp)
    meta = json.loads((d / "meta.json").read_text(encoding="utf-8"))
    report = json.loads((d / "report.json").read_text(encoding="utf-8"))
    be = backend_from(a)
    plan = [
        ("tariff", "tariff", "tariff_current", "hs_code,cid_pct,pal_pct,sscl_pct,vat_pct", meta["tariff"]),
        ("chapter_notes", "chapter_notes", None, None, meta["tariff"]),
        ("control_list", "control_list", "control_list_current", "hs_code,status,licence,suspended,banned,animal_quarantine,plant_quarantine", meta["control_list"]),
        ("scl", "scl", "scl_current", "hs_code,rate_per_kg,rate_pct,rule,valid_until", meta["scl"]),
    ]
    staged: dict[str, str] = {}
    for kind, table, view, cols, m in plan:
        rows = json.loads((d / f"{kind}.json").read_text(encoding="utf-8"))
        vid = str(uuid.uuid4())
        valid_until = max((r["valid_until"] for r in rows if r.get("valid_until")), default=None) if kind == "scl" else None
        be.insert("reference_versions", [{
            "id": vid, "kind": kind, "label": m["label"], "source_files": m["source"], "effective_date": m["effective_date"],
            "valid_until": valid_until, "status": "staged", "is_sample": False, "row_count": len(rows),
            "report": {k: v for k, v in report.items() if k.startswith(kind.split("_")[0]) or kind == "chapter_notes" and k.startswith("tariff")},
        }])
        try:
            for b in batches(rows, a.batch):
                be.insert(table, [{**r, "version_id": vid} for r in b])
        except SystemExit:
            be.delete_version(vid)  # never leave a half-loaded version behind
            raise
        staged[kind] = vid
        print(f"staged {kind}: {len(rows)} rows  ->  version {vid}")
        if view:
            old = be.select(view, cols)
            diff = diff_tariff(old, rows) if kind == "tariff" else diff_simple(old, rows, ("status", "licence", "suspended", "banned", "animal_quarantine", "plant_quarantine") if kind == "control_list" else ("rate_per_kg", "rate_pct", "rule", "valid_until"))
            print(f"   versus live ({len(old)} rows): {json.dumps(diff, ensure_ascii=False)}")
            if len(old) and len(rows) < 0.8 * len(old):
                print(f"   WARNING: {kind} shrank by more than 20%. Do not activate unless that is expected.")
    (d / "staged_versions.json").write_text(json.dumps(staged, indent=1), encoding="utf-8")
    if a.activate:
        for kind, vid in staged.items():
            be.activate(vid)
            print(f"activated {kind} {vid}")
    else:
        print("\nStaged only; the app still uses the previous data. To go live, for each id above:")
        print("    python tools/import_reference.py activate --version <id>")


def cmd_activate(a: argparse.Namespace) -> None:
    backend_from(a).activate(a.version)
    print(f"Version {a.version} is now live. (Activating an older version again is how you roll back.)")


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest="cmd", required=True)
    p = sub.add_parser("parse")
    p.add_argument("--tariff", required=True, help="the Tariff Guide folder or .zip")
    p.add_argument("--icl", required=True, help="the Consolidated Import Control List PDF")
    p.add_argument("--scl", required=True, help="the SCL chart PDF")
    p.add_argument("--out", required=True)
    p.add_argument("--tariff-date"); p.add_argument("--icl-date"); p.add_argument("--scl-date")
    p.add_argument("--only", help="re-parse only some files, e.g. scl or icl,scl (the rest are reused from --out)")
    p.set_defaults(fn=cmd_parse)
    l = sub.add_parser("load")
    l.add_argument("--in", dest="inp", required=True)
    l.add_argument("--backend", choices=["rest", "sql"], default="rest")
    l.add_argument("--activate", action="store_true", help="go live straight after staging")
    l.add_argument("--batch", type=int, default=500)
    l.set_defaults(fn=cmd_load)
    ac = sub.add_parser("activate")
    ac.add_argument("--version", required=True)
    ac.add_argument("--backend", choices=["rest", "sql"], default="rest")
    ac.set_defaults(fn=cmd_activate)
    a = ap.parse_args()
    a.fn(a)


if __name__ == "__main__":
    main()
