"""Build-time import of rights-cleared sovereign ratings and 5Y CDS histories."""
import json
import math
import os
import re
from collections import defaultdict
from datetime import date
from urllib.error import URLError
from urllib.parse import urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener

MAX_BYTES = 16 * 1024 * 1024
AGENCIES = {
    'S&P': r'AAA|AA[+-]?|A[+-]?|BBB[+-]?|BB[+-]?|B[+-]?|CCC[+-]?|CC|C|SD|D|NR',
    "Moody's": r'Aaa|Aa[123]|A[123]|Baa[123]|Ba[123]|B[123]|Caa[123]|Ca|C|NR',
    'Fitch': r'AAA|AA[+-]?|A[+-]?|BBB[+-]?|BB[+-]?|B[+-]?|CCC[+-]?|CC|C|RD|D|NR',
    'DBRS': r'AAA|(?:AA|A|BBB|BB|B|CCC|CC|C)(?: \((?:high|low)\))?|SD|D|NR',
}
OUTLOOKS = {'positive', 'negative', 'stable', 'developing', 'none'}


class DirectOnly(HTTPRedirectHandler):
    """A provider token must stay on the configured endpoint."""
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def _text(value, field):
    if not isinstance(value, str) or not value.strip() or len(value) > 256:
        raise ValueError(field)
    if any(ord(c) < 32 or c in '<>' for c in value):
        raise ValueError(field)
    return value.strip()


def _https(value, public=False):
    parts = urlsplit(value)
    if parts.scheme != 'https' or not parts.hostname or parts.username or parts.password or parts.fragment:
        raise ValueError('https URL required')
    if public and (parts.query or any(c in value for c in '<>"\'')):
        raise ValueError('clean public source URL required')
    return value


def fetch_export(endpoint, token=None):
    request = Request(_https(endpoint), headers={'Accept': 'application/json'})
    if token:
        request.add_header('Authorization', 'Bearer ' + token)
    with build_opener(DirectOnly).open(request, timeout=25) as response:
        payload = response.read(MAX_BYTES + 1)
    if len(payload) > MAX_BYTES:
        raise ValueError('export too large')
    return json.loads(payload)


def normalize(kind, payload, today=None):
    today = today or date.today()
    if kind not in ('ratings', 'cds') or not isinstance(payload, dict) or payload.get('version') != 1:
        raise ValueError('invalid feed format')
    rows = payload['observations']
    if not isinstance(rows, list):
        raise ValueError('observations must be a list')
    grouped = defaultdict(dict)
    contracts = {}
    source = _text(payload['source'], 'source')
    public_url = _https(payload['url'], public=True)
    for original in rows:
        country = _text(original['country'], 'country')
        day = date.fromisoformat(original['date'])
        if day > today or day.isoformat() != original['date']:
            raise ValueError('invalid observation date')
        row = {'date': day.isoformat(), 'source': source, 'url': public_url}
        if kind == 'ratings':
            agency, grade = original['agency'], original['grade']
            if agency not in AGENCIES or not re.fullmatch(AGENCIES[agency], grade):
                raise ValueError('unsupported agency or grade')
            outlook = original['outlook']
            if outlook not in OUTLOOKS or original['scale'] != 'long-term-foreign-currency-issuer':
                raise ValueError('unsupported outlook or scale')
            row.update(agency=agency, grade=grade, outlook=outlook, action=_text(original['action'], 'action'))
            key = (day, agency)
        else:
            bps = original['bps']
            if isinstance(bps, bool) or not isinstance(bps, (int, float)) or not math.isfinite(bps) or bps < 0:
                raise ValueError('invalid CDS spread')
            if original['tenorYears'] != 5 or original['unit'] != 'bp' or not re.fullmatch(r'[A-Z]{3}', original['currency']):
                raise ValueError('unsupported tenor, unit or currency')
            clause = _text(original['clause'], 'clause')
            entity = _text(original['entity'], 'entity')
            contract = (original['currency'], clause, entity)
            if contracts.setdefault(country, contract) != contract:
                raise ValueError('mixed CDS contracts')
            row.update(bps=bps, currency=contract[0], clause=clause, entity=entity)
            key = (day,)
        if key in grouped[country] and grouped[country][key] != row:
            raise ValueError('conflicting observations')
        grouped[country][key] = row
    return {c: [entries[k] for k in sorted(entries)] for c, entries in sorted(grouped.items())}


def build_credit(env=None, fetcher=fetch_export):
    env = os.environ if env is None else env
    result = {'ratings': {}, 'cds': {}, 'status': {}}
    for kind in ('ratings', 'cds'):
        prefix = 'WORLD_RATES_' + kind.upper()
        endpoint = env.get(prefix + '_URL')
        if not endpoint:
            result['status'][kind] = 'unconfigured'
            continue
        try:
            result[kind] = normalize(kind, fetcher(endpoint, env.get(prefix + '_TOKEN')))
            result['status'][kind] = 'available' if result[kind] else 'empty'
        except (OSError, URLError, ValueError, KeyError, TypeError, OverflowError):
            # Exceptions can include a private URL or response; keep the status public-safe.
            result['status'][kind] = 'unavailable'
    return result
