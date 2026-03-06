from flask import Flask, request, send_from_directory
from flask import Response
import os, time, re, json
import pandas as pd
import numpy as np
import gspread
from oauth2client.service_account import ServiceAccountCredentials

app = Flask(__name__, static_folder="public", static_url_path="")

SHEET_URL = "https://docs.google.com/spreadsheets/d/15wqDXm0Tl0NmYHCo4-FGybFCRnYIAAtjq1c8E4JiUac"

CACHE_TTL = 300
_CACHE = {"ts": 0, "data": None, "meta": None, "name_map": None}

ONLY_PERCENT_SHEETS = {"rekapan kb pasca persalinan", "rekap kb pasca persalinan"}

# =========================
# TARGET 2026 (manual mapping)
# =========================
TARGET_2026 = {
    "UNMEETNED": 5.85,
    "MCPR": 69.63,
    "KAMPUNG KB MANDIRI": 64.81,
    "DEMAND SATISFIED": 83.8,
    "KB PASCA PERSALINAN": 68.0,
    "ASFR": 8.95,
    "TFR": 1.8,
    "I-BANGGA": 66.95,
    "IPBK": 63.0,
    "INDEKS PENGASUHAN KELUARGA REMAJA": 91.0,
}

def _get_target_2026(sheet_name: str, y_col: str, y_label: str):
    s = f"{sheet_name} {y_col} {y_label}".upper()

    if "UNMEET" in s:
        return TARGET_2026["UNMEETNED"]
    if "MCPR" in s:
        return TARGET_2026["MCPR"]
    if ("KAMPUNG" in s and "MANDIRI" in s):
        return TARGET_2026["KAMPUNG KB MANDIRI"]
    if ("DEMAND" in s and "SATISF" in s) or ("TERPENUHI" in s and "KEBUTUHAN" in s):
        return TARGET_2026["DEMAND SATISFIED"]
    if ("PASCA" in s and "PERSALIN" in s):
        return TARGET_2026["KB PASCA PERSALINAN"]
    if "ASFR" in s:
        return TARGET_2026["ASFR"]
    if "TFR" in s:
        return TARGET_2026["TFR"]
    if "I-BANGGA" in s or ("I" in s and "BANGGA" in s):
        return TARGET_2026["I-BANGGA"]
    if "IPBK" in s:
        return TARGET_2026["IPBK"]
    if ("INDEKS" in s and "PENGASUHAN" in s and "REMAJA" in s):
        return TARGET_2026["INDEKS PENGASUHAN KELUARGA REMAJA"]

    return None


# =========================
# JSON STRICT (ANTI NaN)
# =========================
def _sanitize(obj):
    if obj is None:
        return None

    if isinstance(obj, (np.floating, np.integer)):
        obj = obj.item()

    if isinstance(obj, float):
        if np.isnan(obj) or np.isinf(obj):
            return None
        return obj

    if isinstance(obj, dict):
        return {str(k): _sanitize(v) for k, v in obj.items()}

    if isinstance(obj, (list, tuple)):
        return [_sanitize(v) for v in obj]

    return obj


def _json(payload, status=200):
    safe = _sanitize(payload)
    body = json.dumps(safe, ensure_ascii=False, allow_nan=False)
    return Response(body, status=status, mimetype="application/json")


# =========================
# Helpers
# =========================
def _norm_sheet_name(s: str) -> str:
    if s is None:
        return ""
    s = str(s).replace("\u00A0", " ")
    s = s.strip()
    s = re.sub(r"\s+", " ", s)
    return s.lower()


def _gs_client():
    scope = [
        "https://spreadsheets.google.com/feeds",
        "https://www.googleapis.com/auth/drive",
    ]
    base_dir = os.path.dirname(os.path.abspath(__file__))
    creds_path = os.path.join(base_dir, "credentials.json")
    creds = ServiceAccountCredentials.from_json_keyfile_name(creds_path, scope)
    return gspread.authorize(creds)


def _detect_header_idx(raw):
    header_signals = [
        "KODE", "KECAMATAN", "KELURAHAN", "DESA",
        "METODE", "KONTRASEP", "MCPR", "PUS",
        "PEROLEHAN", "PERSENTASE", "PRESENTASE", "%",
        "PERSALINAN", "PASCA", "KB BARU", "JANUARI"
    ]
    for i, row in enumerate(raw[:25]):
        cells = [str(c).strip() for c in row]
        cells_u = [c.upper() for c in cells if c != ""]
        if not cells_u:
            continue

        joined = " ".join(cells_u)
        if any(w in joined for w in ["JUMLAH", "TOTAL", "TARGET"]):
            continue

        hits = 0
        for cell in cells_u:
            for kw in header_signals:
                if kw in cell:
                    hits += 1
                    break

        if hits >= 2:
            return i
    return 0


def _fill_empty_headers(header):
    out = []
    for idx, h in enumerate(header):
        h2 = str(h).strip()
        if h2 == "" or h2.lower() == "nan":
            col_letter = chr(ord("A") + idx) if idx < 26 else f"COL{idx+1}"
            h2 = f"Kolom ({col_letter})"
        out.append(h2)
    return out


def _make_unique_headers(headers):
    """
    ✅ FIX utama:
    Kalau ada header duplikat, pandas df['X'] jadi DataFrame (bukan Series) -> .str error.
    Jadi kita bikin unik: "Presentase", "Presentase (2)", dst.
    """
    seen = {}
    out = []
    for h in headers:
        base = str(h).strip()
        if base == "":
            base = "Kolom"

        if base not in seen:
            seen[base] = 1
            out.append(base)
        else:
            seen[base] += 1
            out.append(f"{base} ({seen[base]})")
    return out


def _clean_df(df: pd.DataFrame) -> pd.DataFrame:
    # buang kolom kosong namanya
    df = df.loc[:, df.columns != ""].copy()

    # drop NO columns
    drop_cols = []
    for c in df.columns:
        cu = str(c).strip().upper()
        if cu in {"NO", "NOMOR", "0"} or cu.startswith("NO "):
            drop_cols.append(c)
    if drop_cols:
        df = df.drop(columns=drop_cols)

    # trim string (aman karena kolom sudah unik -> df[col] Series)
    for col in df.columns:
        df[col] = df[col].astype(str).str.strip()

    # try numeric detection
    for col in df.columns:
        s = df[col].astype(str)
        s = s.str.replace("%", "", regex=False)
        s = s.str.replace(".", "", regex=False)
        s = s.str.replace(",", ".", regex=False)

        numeric = pd.to_numeric(s, errors="coerce")
        if numeric.notna().mean() >= 0.6:
            df[col] = numeric

    return df


def _pick_cat_col(df: pd.DataFrame) -> str:
    return next(
        (c for c in df.columns if any(x in str(c).upper() for x in ["KECAMATAN", "METODE", "KONTRASEP"])),
        df.columns[0]
    )


def _pretty_indicator_name(col_name: str) -> str:
    s = str(col_name).strip()
    su = s.upper().strip()
    if su.startswith("JUMLAH "):
        s = s[7:].strip()

    su = s.upper()
    if "PERSENTASE" in su or "PRESENTASE" in su or s.startswith("%"):
        return "Presentase"
    if "%" in su and ("PERSALINAN" in su or "PASCA" in su):
        return "Presentase"
    return s


def _is_percent_col(col: str) -> bool:
    cu = str(col).upper()
    return (
        ("PERSENTASE" in cu) or ("PRESENTASE" in cu) or (cu.strip().startswith("%"))
        or ("%" in cu and ("PERSALINAN" in cu or "PASCA" in cu))
    )


def _build_meta(all_data: dict) -> dict:
    meta = {}
    for sheet_name, df in all_data.items():
        if df.empty:
            continue

        cat_col = _pick_cat_col(df)

        if cat_col in df.columns:
            df[cat_col] = df[cat_col].replace("", pd.NA).ffill()

        df_plot = df[df[cat_col].notna()].copy()
        df_plot = df_plot[~df_plot[cat_col].astype(str).str.upper().str.contains("JUMLAH|TOTAL|TARGET", na=False)]
        df_plot = df_plot[~df_plot[cat_col].astype(str).str.upper().str.contains(r"DES\.?\s*\d+|RENSTRA", na=False)]

        num_cols = df_plot.select_dtypes(include=["number"]).columns.tolist()

        if _norm_sheet_name(sheet_name) in ONLY_PERCENT_SHEETS:
            num_cols = [c for c in num_cols if _is_percent_col(c)]
            if not num_cols:
                num_cols = [c for c in df.columns if _is_percent_col(c)]

        indicator_labels = {c: _pretty_indicator_name(c) for c in num_cols}

        meta[sheet_name] = {
            "columns": df.columns.tolist(),
            "cat_col": cat_col,
            "num_cols": num_cols,
            "indicator_labels": indicator_labels,
        }
    return meta


def load_all_sheets_cached(force=False):
    now = time.time()
    if (not force) and _CACHE["data"] is not None and (now - _CACHE["ts"] < CACHE_TTL):
        return _CACHE["data"], _CACHE["meta"]

    client = _gs_client()
    spreadsheet = client.open_by_url(SHEET_URL)

    all_data = {}
    for ws in spreadsheet.worksheets():
        raw = ws.get_all_values()
        if len(raw) < 2:
            continue

        header_idx = _detect_header_idx(raw)
        header = _fill_empty_headers([str(h).strip() for h in raw[header_idx]])
        header = _make_unique_headers(header)  # ✅ FIX DUPLICATE HEADER
        data = raw[header_idx + 1 :]

        df = pd.DataFrame(data, columns=header)
        df = _clean_df(df)
        if df.empty:
            continue

        all_data[ws.title] = df

    meta = _build_meta(all_data)
    name_map = {_norm_sheet_name(real): real for real in meta.keys()}

    _CACHE["ts"] = now
    _CACHE["data"] = all_data
    _CACHE["meta"] = meta
    _CACHE["name_map"] = name_map
    return all_data, meta


def _resolve_sheet_name(request_name: str):
    _, _ = load_all_sheets_cached()
    key = _norm_sheet_name(request_name)
    return (_CACHE.get("name_map") or {}).get(key)


def _df_records_strict(df: pd.DataFrame):
    df2 = df.replace([np.inf, -np.inf], np.nan)
    df2 = df2.where(pd.notna(df2), None)
    return df2.to_dict(orient="records")


# =========================
# API
# =========================
@app.get("/api/sheets")
def api_sheets():
    _, meta = load_all_sheets_cached()
    return _json({"sheets": list(meta.keys())})


@app.get("/api/meta/<name>")
def api_meta(name):
    real = _resolve_sheet_name(name)
    if not real:
        return _json({"error": "Sheet not found"}, status=404)

    _, meta = load_all_sheets_cached()
    payload = {"sheet_name": real, **meta[real]}
    return _json(payload)


@app.get("/api/chart/<name>")
def api_chart(name):
    real = _resolve_sheet_name(name)
    if not real:
        return _json({"error": "Sheet not found"}, status=404)

    all_data, meta = load_all_sheets_cached()

    y = request.args.get("y", "").strip()
    df = all_data[real].copy()
    cat_col = meta[real]["cat_col"]

    df[cat_col] = df[cat_col].replace("", pd.NA).ffill()

    df_plot = df[df[cat_col].notna()].copy()
    df_plot = df_plot[~df_plot[cat_col].astype(str).str.upper().str.contains("JUMLAH|TOTAL|TARGET", na=False)]
    df_plot = df_plot[~df_plot[cat_col].astype(str).str.upper().str.contains(r"DES\.?\s*\d+|RENSTRA", na=False)]

    allowed_cols = meta[real]["num_cols"]

    if (not y) or (y not in df_plot.columns) or (allowed_cols and y not in allowed_cols):
        if allowed_cols:
            y = allowed_cols[0]
        else:
            num_cols = df_plot.select_dtypes(include=["number"]).columns.tolist()
            if not num_cols:
                return _json({"error": "No numeric columns"}, status=400)
            y = num_cols[0]

    y_label = meta[real].get("indicator_labels", {}).get(y, y)

    g = df_plot.groupby(cat_col, dropna=True)[y].sum().reset_index()

    vals = []
    for v in g[y].tolist():
        try:
            v = float(v)
            if np.isnan(v) or np.isinf(v):
                vals.append(None)
            else:
                vals.append(v)
        except Exception:
            vals.append(None)

    def _safe_metric(v):
        try:
            v = float(v)
            if np.isnan(v) or np.isinf(v):
                return None
            return v
        except Exception:
            return None

    total = _safe_metric(g[y].sum()) if len(g) else 0.0
    avg = _safe_metric(g[y].mean()) if len(g) else 0.0
    mx = _safe_metric(g[y].max()) if len(g) else 0.0
    mn = _safe_metric(g[y].min()) if len(g) else 0.0

    # ✅ target hanya untuk Presentase
    is_presentase = str(y_label).strip().lower() == "presentase" or _is_percent_col(y)
    target_2026 = _get_target_2026(real, y, y_label) if is_presentase else None

    return _json({
        "sheet_name": real,
        "cat_col": cat_col,
        "y": y,
        "y_label": y_label,
        "x": g[cat_col].astype(str).tolist(),
        "vals": vals,
        "target_2026": target_2026,
        "metrics": {"total": total, "avg": avg, "max": mx, "min": mn, "n": int(len(g))}
    })


@app.get("/api/table/<name>")
def api_table(name):
    real = _resolve_sheet_name(name)
    if not real:
        return _json({"error": "Sheet not found"}, status=404)

    all_data, meta = load_all_sheets_cached()
    df = all_data[real].copy()

    columns = meta[real]["columns"]
    df = df.reindex(columns=columns, fill_value="")

    return _json({
        "sheet_name": real,
        "columns": columns,
        "rows": _df_records_strict(df)
    })


@app.get("/api/refresh")
def api_refresh():
    load_all_sheets_cached(force=True)
    return _json({"ok": True, "ttl": CACHE_TTL, "refreshed_at": time.time()})


@app.get("/")
def home():
    return send_from_directory("public", "index.html")


@app.get("/<path:path>")
def static_proxy(path):
    return send_from_directory("public", path)


if __name__ == "__main__":
    app.run(host="0.0.0.0", port=8501, debug=True)