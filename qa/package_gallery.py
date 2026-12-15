"""Package only full-page app captures from qa/capture.py. Requires Pillow."""
import argparse
import io
import json
import re
from concurrent.futures import ThreadPoolExecutor
from functools import partial
from pathlib import Path
from urllib.parse import urlsplit

from PIL import Image

VALID_NAME = re.compile(r'^[a-z0-9-]+$')


def encode(pair, *, max_width, quality):
    record, path = pair
    with Image.open(path) as source:
        width, height = source.size
        # Keep long mobile pages within WebP's maximum dimension.
        target_width = max_width if record['viewportName'] == 'desktop' else min(390, round(max_width * .52))
        largest = min(1, target_width / width, 16000 / height)
        source = source.resize((max(1, round(width * largest)), max(1, round(height * largest))),
                               Image.Resampling.LANCZOS)
        image = io.BytesIO()
        source.convert('RGB').save(image, 'WEBP', quality=quality, method=3)
        payload = image.getvalue()
        entry = dict(name=record['name'], title=record['heading'], route=record['route'],
                     viewport=record['viewportName'], width=source.width, height=source.height)
        return entry, payload


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--captures', type=Path, required=True)
    parser.add_argument('--output', type=Path, default=Path('web/review'))
    parser.add_argument('--budget', type=int, default=2_000_000)
    args = parser.parse_args()
    records = json.loads((args.captures / 'coverage.json').read_text())
    pairs = []
    for record in records:
        name, viewport = record['name'], record['viewportName']
        if record['errors'] or not VALID_NAME.fullmatch(name) or viewport not in ('mobile','desktop'):
            raise ValueError(f'Invalid or failed app capture: {name} {viewport}')
        expected = f'{viewport}-{name}-full.jpg'
        route = urlsplit(record['route'])
        if route.netloc or route.scheme or not route.path.startswith('/') or record['full'] != expected:
            raise ValueError(f'Expected an internal app route and a local full-page capture: {name}')
        pairs.append((record, args.captures / expected))
    if not pairs:
        raise ValueError('No app captures')
    args.output.mkdir(parents=True, exist_ok=True)
    for width, quality in [(760,60),(680,50),(610,42),(540,38),(490,34),(440,34)]:
        with ThreadPoolExecutor(max_workers=4) as pool:
            packed = list(pool.map(partial(encode, max_width=width, quality=quality), pairs))
        size = sum(len(blob) for _,blob in packed)
        if size <= args.budget:
            break
    if size > 3_000_000:
        raise ValueError(f'Gallery exceeds maximum size at {size} bytes')
    blob = bytearray()
    index = []
    for meta, data in packed:
        meta['offset'], meta['length'] = len(blob), len(data)
        index.append(meta)
        blob.extend(data)
    (args.output / 'captures.bin').write_bytes(blob)
    (args.output / 'gallery.json').write_text(json.dumps(index, ensure_ascii=False, separators=(',',':')))
    print(f'{len(index)} full-page captures, {len(blob)} bytes, {width}px maximum width')


if __name__ == '__main__':
    main()
