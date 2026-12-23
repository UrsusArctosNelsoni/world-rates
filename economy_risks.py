"""Historical IMF and BIS fragility series. Each bulk feed fails independently."""
import csv
import io
import math
import json
import datetime
import gzip
import re
import urllib.request
import zipfile
from http.client import HTTPException
from pathlib import Path
from concurrent.futures import ThreadPoolExecutor, as_completed


IMF = "https://api.imf.org/external/sdmx/2.1/data/"
WEO = "https://data.imf.org/en/datasets/IMF.RES:WEO"
QPSD = "https://api.worldbank.org/v2/country/all/indicator/"
BULK = "https://data.bis.org/static/bulk/WS_{}_csv_col.zip"
WEO_CODES = {"GGXCNL_NGDP":"budget_balance", "GGXWDG_NGDP":"government_debt"}
SERIES = {}


def register(key, label, unit, feed, source, note):
    SERIES[key] = dict(label=label, group="Fragility indicators", unit=unit,
                       feed=feed, source=source, note=note)


for key, label in [("budget_balance", "Government budget balance / GDP"), ("government_debt", "Gross government debt / GDP")]:
    register(key, label, "% of GDP", "IMF WEO", WEO,
             "Latest WEO release. General government. Ends at the IMF's latest actual year for each country and series.")
register("credit_gap", "Credit-to-GDP gap", "pp", "BIS credit gaps", "https://data.bis.org/topics/CREDIT_GAPS",
         "BIS private nonfinancial credit-to-GDP ratio minus its one-sided HP-filter trend.")
register("dsr", "Private nonfinancial debt service ratio", "% of income", "BIS debt service ratios", "https://data.bis.org/topics/DSR",
         "Quarterly interest and principal repayments relative to income for the total private nonfinancial sector.")
register("dsr_gap", "Debt service ratio gap", "pp", "BIS debt service ratios", "https://data.bis.org/topics/DSR",
         "Private nonfinancial debt service ratio minus its trailing 20-year mean, including the current quarter. Requires 80 consecutive quarterly observations.")


register("capb", "Cyclically adjusted primary balance", "% of potential GDP", "IMF Fiscal Monitor", "https://data.imf.org/en/datasets/IMF.FAD:FM",
         "IMF Fiscal Monitor model estimates for completed calendar years. No country-specific actual-data cutoff is supplied for CAPB; current and future years are excluded.")
register("fx_debt_share", "Foreign-currency share of government debt", "% of debt", "World Bank QPSD", "https://www.worldbank.org/en/programs/debt-statistics/qpsd",
         "General government gross debt denominated in foreign currency divided by total general government gross debt, in national currency at nominal value. Both components must be reported for the same quarter.")


register("nonresident_debt_share", "Government debt held by nonresidents", "% of debt", "World Bank QPSD", "https://www.worldbank.org/en/programs/debt-statistics/qpsd",
         "Nominal general government gross debt owed to external creditors divided by total nominal general government gross debt. Components use national currency and the same reporting quarter.")


def download(url):
    with urllib.request.urlopen(url, timeout=20) as response:
        return zipfile.ZipFile(io.BytesIO(response.read()))


def number(value):
    try:
        n = float(value)
        return n if math.isfinite(n) else None
    except (TypeError, ValueError):
        return None


def read_feed(url, accept):
    req = urllib.request.Request(url, headers={"Accept":accept, "Accept-Encoding":"gzip"})
    with urllib.request.urlopen(req, timeout=35) as response:
        payload = response.read()
        if response.headers.get("Content-Encoding") == "gzip":
            payload = gzip.decompress(payload)
        return payload


def fiscal(countries, is_weo):
    result = {}
    keys = WEO_CODES if is_weo else {"CAPB_S13_POPGDP_PT":"capb"}
    dataset = "IMF.RES,WEO,+" if is_weo else "IMF.FAD,FM,+"
    url = IMF + dataset + "/" + "+".join(sorted(countries)) + "." + "+".join(keys) + ".A"
    payload = read_feed(url, "application/vnd.sdmx.data+csv;version=2.0.0")
    for row in csv.DictReader(io.StringIO(payload.decode("utf-8-sig"))):
        iso, period = row["COUNTRY"], row["TIME_PERIOD"]
        if iso not in countries or row["INDICATOR"] not in keys or not period.isdigit():
            continue
        last = number(row.get("LATEST_ACTUAL_ANNUAL_DATA")) if is_weo else datetime.date.today().year - 1
        value = number(row["OBS_VALUE"])
        if last and int(period) <= last and value is not None:
            result.setdefault(iso, {}).setdefault(keys[row["INDICATOR"]], {})[period] = value
    return result


def qpsd_values(code, countries):
    """Read one QPSD indicator, using the same source's CSV if JSON fails."""
    query = QPSD + code + "?source=20&format=json&per_page=20000"
    values = {}
    try:
        page = 1
        while True:
            url = query if page == 1 else f"{query}&page={page}"
            meta, rows = json.loads(read_feed(url, "application/json"))
            if int(meta["page"]) != page or not isinstance(rows, list):
                raise ValueError("Invalid QPSD page")
            for row in rows:
                iso, period = row["countryiso3code"], row["date"]
                value = number(row["value"])
                if (iso in countries and row["indicator"]["id"] == code
                        and re.fullmatch(r"\d{4}Q[1-4]", period) and value is not None):
                    values[iso, period[:4] + "-" + period[4:]] = value
            if page >= int(meta["pages"]):
                break
            page += 1
        if not values:
            raise ValueError("Empty QPSD indicator")
        return values
    except (OSError, HTTPException, ValueError, TypeError, KeyError):
        pass

    url = f"https://api.worldbank.org/v2/en/indicator/{code}?source=20&downloadformat=csv"
    values = {}
    with zipfile.ZipFile(io.BytesIO(read_feed(url, "application/zip"))) as archive:
        files = [p for p in archive.namelist() if p.startswith(f"API_{code}_DS20_") and p.endswith(".csv")]
        if len(files) != 1:
            raise ValueError(f"Missing QPSD observation file for {code}")
        with archive.open(files[0]) as binary:
            rows = csv.reader(io.TextIOWrapper(binary, encoding="utf-8-sig"))
            header = next((r for r in rows if r[:4] == ["Country Name", "Country Code", "Indicator Name", "Indicator Code"]), [])
            for row in rows:
                if len(row) < 4 or row[1] not in countries or row[3] != code:
                    continue
                for period, raw in zip(header[4:], row[4:]):
                    value = number(raw)
                    if re.fullmatch(r"\d{4}Q[1-4]", period) and value is not None:
                        values[row[1], period[:4] + "-" + period[4:]] = value
    if not values:
        raise ValueError(f"Empty QPSD observation file for {code}")
    return values


def foreign_debt(countries):
    codes = ["DP.DOD.DECT.CR.GG", "DP.DOD.DECF.CR.GG", "DP.DOD.DECX.CR.GG"]
    with ThreadPoolExecutor(max_workers=3) as pool:
        total, foreign_currency, external_creditors = pool.map(qpsd_values, codes, [countries] * len(codes))
    result = {}
    for key, components in [("fx_debt_share", foreign_currency), ("nonresident_debt_share", external_creditors)]:
        for (iso,date), debt in components.items():
            denominator = total.get((iso,date))
            if denominator and 0 <= debt <= denominator:
                result.setdefault(iso,{}).setdefault(key,{})[date] = round(debt * 100 / denominator, 5)
    return result


def bis(countries, dataset):
    result = {}
    directory = json.loads((Path(__file__).parent/'data/economies.json').read_text())
    areas = {code: iso for iso, (code, _) in directory.items()}
    is_gap = dataset == "CREDIT_GAP"
    with download(BULK.format(dataset)) as archive:
        with archive.open(next(p for p in archive.namelist() if p.lower().endswith(".csv"))) as stream:
            for row in csv.DictReader(io.TextIOWrapper(stream, encoding="utf-8-sig")):
                iso = areas.get(row["BORROWERS_CTY"])
                if iso not in countries or row["FREQ"] != "Q":
                    continue
                if is_gap and (row["Credit gap data type"] != "Credit-to-GDP gaps (actual-trend)" or row["TC_BORROWERS"] != "P" or row["TC_LENDERS"] != "A"):
                    continue
                if not is_gap and row["DSR_BORROWERS"] != "P":
                    continue
                values = {p:n for p,v in row.items() if re.fullmatch(r"\d{4}-Q[1-4]",p) and (n:=number(v)) is not None}
                if not is_gap and values:
                    result.setdefault(iso, {})['dsr'] = values
                    gaps = {}
                    indexed = {int(p[:4])*4+int(p[-1]):v for p,v in values.items()}
                    for p,v in values.items():
                        end = int(p[:4])*4+int(p[-1])
                        window = [indexed.get(i) for i in range(end-79,end+1)]
                        if None not in window:
                            gaps[p] = round(v - sum(window)/80, 6)
                    values = gaps
                if values:
                    result.setdefault(iso, {})['credit_gap' if is_gap else 'dsr_gap'] = values
    return result


def collect(countries, emit):
    with ThreadPoolExecutor(max_workers=5) as pool:
        jobs = {pool.submit(fiscal,countries,True):"IMF WEO", pool.submit(fiscal,countries,False):"IMF Fiscal Monitor",
                pool.submit(foreign_debt,countries):"World Bank QPSD", pool.submit(bis,countries,"CREDIT_GAP"):"BIS credit gaps",
                pool.submit(bis,countries,"DSR"):"BIS debt service ratios"}
        for job in as_completed(jobs):
            feed = jobs[job]
            try:
                data = job.result()
                if not data:
                    raise ValueError("No matching observations returned")
            except Exception as exc:
                emit(feed, {}, str(exc))
            else:
                emit(feed, data)
