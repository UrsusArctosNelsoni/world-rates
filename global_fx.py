"""Official-reference USD exchange-rate histories, shared across country profiles."""
import calendar
import csv
import io
import json
import math
import os
import tempfile
import zipfile
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime, timedelta, timezone
from http.client import HTTPException
from pathlib import Path
from urllib.parse import urlencode
from urllib.request import urlopen

BIS = "https://data.bis.org/static/bulk/WS_XRU_csv_col.zip"
BIS_TOPIC = "https://data.bis.org/topics/XRU"
FRANKFURTER = "https://api.frankfurter.dev/v2/"
ERRORS = (OSError, HTTPException, ValueError, KeyError, zipfile.BadZipFile, csv.Error)

# Local legal tender, Unicode CLDR 49 supplemental/currencyData (incl. euro adoption
# in Bulgaria, the Caribbean guilder and Zimbabwe Gold). JG is the economy feed's
# Channel Islands aggregate. Multi-tender economies below use an explicit reference.
CODES = dict(pair.split(":") for pair in """
AD:EUR AE:AED AF:AFN AG:XCD AL:ALL AM:AMD AO:AOA AR:ARS AS:USD AT:EUR AU:AUD AW:AWG AZ:AZN
BA:BAM BB:BBD BD:BDT BE:EUR BF:XOF BG:EUR BH:BHD BI:BIF BJ:XOF BM:BMD BN:BND BO:BOB BR:BRL
BS:BSD BT:BTN BW:BWP BY:BYN BZ:BZD CA:CAD CD:CDF CF:XAF CG:XAF CH:CHF CI:XOF CL:CLP CM:XAF
CN:CNY CO:COP CR:CRC CU:CUP CV:CVE CW:XCG CY:EUR CZ:CZK DE:EUR DJ:DJF DK:DKK DM:XCD DO:DOP
DZ:DZD EC:USD EE:EUR EG:EGP ER:ERN ES:EUR ET:ETB EU:EUR FI:EUR FJ:FJD FM:USD FO:DKK FR:EUR
GA:XAF GB:GBP GD:XCD GE:GEL GH:GHS GI:GIP GL:DKK GM:GMD GN:GNF GQ:XAF GR:EUR GT:GTQ GU:USD
GW:XOF GY:GYD HK:HKD HN:HNL HR:EUR HT:HTG HU:HUF ID:IDR IE:EUR IL:ILS IM:GBP IN:INR IQ:IQD
IR:IRR IS:ISK IT:EUR JG:GBP JM:JMD JO:JOD JP:JPY KE:KES KG:KGS KH:KHR KI:AUD KM:KMF KN:XCD
KP:KPW KR:KRW KW:KWD KY:KYD KZ:KZT LA:LAK LB:LBP LC:XCD LI:CHF LK:LKR LR:LRD LS:LSL LT:EUR
LU:EUR LV:EUR LY:LYD MA:MAD MC:EUR MD:MDL ME:EUR MF:EUR MG:MGA MH:USD MK:MKD ML:XOF MM:MMK
MN:MNT MO:MOP MP:USD MR:MRU MT:EUR MU:MUR MV:MVR MW:MWK MX:MXN MY:MYR MZ:MZN NA:NAD NC:XPF
NE:XOF NG:NGN NI:NIO NL:EUR NO:NOK NP:NPR NR:AUD NZ:NZD OM:OMR PA:PAB PE:PEN PF:XPF PG:PGK
PH:PHP PK:PKR PL:PLN PR:USD PS:ILS PT:EUR PW:USD PY:PYG QA:QAR RO:RON RS:RSD RU:RUB RW:RWF
SA:SAR SB:SBD SC:SCR SD:SDG SE:SEK SG:SGD SI:EUR SK:EUR SL:SLE SM:EUR SN:XOF SO:SOS SR:SRD
SS:SSP ST:STN SV:USD SX:XCG SY:SYP SZ:SZL TC:USD TD:XAF TG:XOF TH:THB TJ:TJS TL:USD TM:TMT
TN:TND TO:TOP TR:TRY TT:TTD TV:AUD TW:TWD TZ:TZS UA:UAH UG:UGX US:USD UY:UYU UZ:UZS VC:XCD
VE:VES VG:USD VI:USD VN:VND VU:VUV WS:WST XK:EUR YE:YER ZA:ZAR ZM:ZMW ZW:ZWG
""".split())

# Known peg/band/basket arrangements, including indirect USD pegs. The app
# should not infer a freely floating regime merely from absence in this list.
ANCHORS = {
    currency: anchor for anchor, group in {
        "USD": "AED AWG BBD BHD BMD BSD BZD DJF ERN HKD JOD KYD OMR PAB QAR SAR XCD XCG",
        "EUR": "BAM CVE DKK KMF STN XAF XOF XPF",
        "ZAR": "LSL NAD SZL", "INR": "BTN NPR", "SGD": "BND", "GBP": "GIP",
        "HKD": "MOP", "basket": "BWP FJD KWD MAD SBD TOP WST",
    }.items() for currency in group.split()
}
# Profiles sharing a currency outside its issuing economy must not infer the
# direction of that common currency from their own local accounts.
ISSUER = {"AUD": "AU", "GBP": "GB", "CHF": "CH", "DKK": "DK", "ILS": "IL",
          "NZD": "NZ", "INR": "IN", "MAD": "MA", "ZAR": "ZA", "EUR": "EU"}
SHARED = {"EUR", "USD", "XAF", "XOF", "XPF", "XCD", "XCG"}
MULTIPLE = {"BT": "BTN/INR", "HT": "HTG/USD", "LR": "LRD/USD", "LS": "LSL/ZAR",
            "NA": "NAD/ZAR", "PA": "PAB/USD", "PS": "ILS/JOD", "ZW": "ZWG/USD"}
# Public reference rates can diverge substantially from accessible transaction
# prices in segmented or heavily controlled markets.
RESTRICTED = {"AFN", "CUP", "IRR", "KPW", "LBP", "LYD", "MMK", "SDG", "SSP",
              "SYP", "TMT", "VES", "YER", "ZWG"}


def country_meta(entry):
    iso = entry.get("iso2", "")
    code = CODES.get(iso)
    anchor = ANCHORS.get(code)
    shared = code in SHARED or (code in ISSUER and ISSUER[code] != iso)
    regime = "other"
    if not code:
        regime = "unmapped"
    elif code == "USD":
        regime = "usd"
    elif iso in MULTIPLE:
        regime = "multiple"
    elif anchor:
        regime = "usd-peg" if anchor == "USD" else "peg"
    elif shared:
        regime = "shared"
    elif code in RESTRICTED:
        regime = "restricted"
    return {"country": entry["name"], "iso2": iso, "code": code, "regime": regime,
            "shared": shared, "anchor": anchor, "tenders": MULTIPLE.get(iso, code),
            "restrictedMarket": code in RESTRICTED}


def fetch(url):
    with urlopen(url, timeout=35) as response:
        content = response.read(20_000_001)
    if len(content) > 20_000_000:
        raise ValueError("Unexpectedly large FX response")
    return content


def bis_series(content, codes, today):
    """Choose a common issuer series, avoiding reconstructed national euro histories."""
    series = {}
    with zipfile.ZipFile(io.BytesIO(content)) as archive:
        with archive.open("WS_XRU_csv_col.csv") as raw:
            reader = csv.reader(io.TextIOWrapper(raw, encoding="utf-8-sig"))
            columns = next(reader)
            if columns[:8:2] != ["FREQ", "REF_AREA", "CURRENCY", "COLLECTION"]:
                raise ValueError("Unexpected BIS columns")
            dates = {}
            for i, stamp in enumerate(columns):
                if not ("1990" <= stamp[:4] <= str(today.year)) or not stamp[:4].isdigit():
                    continue
                if len(stamp) == 10:
                    dates.setdefault("D", []).append((i, stamp))
                elif len(stamp) == 7 and stamp[4] == "-" and stamp[5:].isdigit():
                    year, month = map(int, stamp.split("-"))
                    dates.setdefault("M", []).append((i, date(year, month, calendar.monthrange(year, month)[1]).isoformat()))
            for row in reader:
                freq, ref, code, collection = row[0:8:2]
                if (freq, collection) not in (("D", "A"), ("M", "E")) or code not in codes or row[8] != "0":
                    continue
                if code == "EUR" and ref != "XM":
                    continue
                rows = []
                for i, stamp in dates[freq]:
                    if row[i] and stamp <= today.isoformat() and (code != "EUR" or stamp >= "1999-01-01"):
                        value = float(row[i])
                        if math.isfinite(value) and value > 0:
                            rows.append([stamp, value])
                if not rows:
                    continue
                rows.sort()
                key = (code, freq)
                if key in series:
                    old = series[key]
                    if (rows[-1][0], len(rows), ref) <= (old["rows"][-1][0], len(old["rows"]), old["refArea"]):
                        continue
                series[key] = {"rows": rows, "frequency": "daily" if freq == "D" else "monthly",
                               "source": "Bank for International Settlements",
                               "url": f"{BIS_TOPIC}/BIS%2CWS_XRU%2C1.0/{freq}.{ref}.{code}.{collection}",
                               "refArea": ref,
                               "note": "BIS reference rates may express historical observations in today's currency units."}
    if not series:
        raise ValueError("No usable BIS exchange rates")
    return series


def frankfurter_batch(codes, today):
    start = today - timedelta(days=5 * 365)
    args = urlencode({"base": "USD", "quotes": ",".join(codes), "from": start.isoformat(),
                      "to": today.isoformat()})
    reader = csv.DictReader(io.StringIO(fetch(FRANKFURTER + "rates.csv?" + args).decode("utf-8-sig")))
    if reader.fieldnames != ["date", "base", "quote", "rate"]:
        raise ValueError("Unexpected reference-rate columns")
    groups = {}
    for row in reader:
        code = row["quote"]
        stamp = date.fromisoformat(row["date"])
        value = float(row["rate"])
        if code in codes and row["base"] == "USD" and start <= stamp <= today and math.isfinite(value) and value > 0:
            groups.setdefault(code, {})[stamp.isoformat()] = value
    return {code: {"rows": sorted(rows.items()), "source": "Frankfurter · blended reference rate",
                   "frequency": "daily", "note": "Blended official reference rates. Pegged rates may be derived from the peg; actual transaction rates can differ.",
                   "url": FRANKFURTER + "rate/USD/" + code}
            for code, rows in groups.items()}


def age(series, today):
    return (today - date.fromisoformat(series["rows"][-1][0])).days


def series_priority(series, today):
    fresh = age(series, today) <= (14 if series["frequency"] == "daily" else 62)
    return (fresh, fresh and series["frequency"] == "daily", series["rows"][-1][0])


def save(path, data):
    with tempfile.NamedTemporaryFile(dir=path.parent, mode="w", delete=False) as tmp:
        json.dump(data, tmp, ensure_ascii=False, separators=(",", ":"), allow_nan=False)
    os.replace(tmp.name, path)


def build_global_fx(dist):
    dist = Path(dist)
    output = dist / "fx"
    output.mkdir(exist_ok=True, parents=True)
    economies = json.loads((dist / "economy/index.json").read_text())["countries"]
    countries = {slug: country_meta(entry) for slug, entry in economies.items()}
    codes = {meta["code"] for meta in countries.values()} - {None, "USD"}
    now = datetime.now(timezone.utc)
    today = now.date()
    checked = now.strftime("%Y-%m-%dT%H:%M:%SZ")
    bis_ok = True
    try:
        bis = bis_series(fetch(BIS), codes, today)
    except ERRORS as exc:
        print("BIS FX unavailable:", exc)
        bis, bis_ok = {}, False
    daily = {code: bis[(code, "D")] for code in codes if (code, "D") in bis and age(bis[(code, "D")], today) <= 14}
    needed = codes - daily.keys()
    failed = set()
    if needed:
        try:
            available = {entry["iso_code"] for entry in json.loads(fetch(FRANKFURTER + "currencies"))}
            wanted = sorted(needed & available)
            batches = [wanted[i:i+8] for i in range(0, len(wanted), 8)]
            with ThreadPoolExecutor(max_workers=4) as pool:
                tasks = [(batch, pool.submit(frankfurter_batch, batch, today)) for batch in batches]
                for batch, task in tasks:
                    try:
                        daily.update(task.result())
                    except ERRORS as exc:
                        failed.update(batch)
                        print("FX reference fallback failed:", batch, exc)
        except ERRORS as exc:
            failed.update(needed)
            print("FX reference catalogue unavailable:", exc)
    index = {}
    for code in sorted(codes | {"USD"}):
        path = output / (code + ".json")
        options = [s for s in (daily.get(code), bis.get((code, "D")), bis.get((code, "M"))) if s]
        if options:
            data = dict(max(options, key=lambda series: series_priority(series, today)))
            limit = 14 if data["frequency"] == "daily" else 62
            data.update(latestDate=data["rows"][-1][0], ageDays=age(data, today),
                        freshnessDays=limit, status="ok" if age(data, today) <= limit else "stale")
        else:
            down = not bis_ok or code in failed
            data = {"rows": [], "source": None, "url": None, "latestDate": None,
                    "frequency": None, "ageDays": None, "freshnessDays": None,
                    "status": "down" if down else "setup-needed"}
            if code == "USD":
                data["status"] = "not-applicable"
        if code != "USD" and (not bis_ok or code in failed) and path.exists():
            cached = json.loads(path.read_text())
            if cached.get("rows") and cached["rows"][-1][0] > (data.get("latestDate") or ""):
                data = dict(cached, status="down", ageDays=age(cached, today))
        data.update(code=code, unit=f"{code} per USD", checkedAt=checked)
        save(path, data)
        index[code] = {k: v for k, v in data.items() if k != "rows"}
        index[code]["observations"] = len(data["rows"])
    manifest = {"checkedAt": checked, "countries": countries, "currencies": index}
    save(output / "index.json", manifest)
    return manifest
