#!/usr/bin/env python3
"""
Rebuild the catalogue data from the exported Google Sheets PDF.

    python3 scripts/build_catalogue.py path/to/Catalogue.pdf

Needs: poppler-utils (pdftotext), and `pip install pypdf pillow`.
Writes:  data/items.js (used by the app), data/items.json, data/items.csv, sprites/sNN.webp
The PDF is a 4-rows-per-page export, so everything is read by position:
  name column -> price column -> the "Shop / Yupoo / Album" hyperlink -> thumbnail.
"""
import sys, os, re, io, json, csv, html, subprocess, tempfile, datetime
from collections import defaultdict, Counter
import pypdf
from pypdf.generic import ContentStream
from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PAGE_H = 612.0
THUMB, COLS, PER = 180, 10, 100           # sprite sheets: 10 x 10 thumbnails of 180px
CATS = ['Most Popular Finds', 'Jackets', 'Hoodies', 'Sweatshirts', 'Tracksuits', 'Knitwear',
        'Long sleeves', 'T-shirts & shirts', 'Jeans', 'Sweatpants', 'Cargo trousers',
        'Trousers', 'Shorts', 'Footwear', 'Accessories', 'Rugs', 'Room decor']
CAT_BY_UPPER = {c.upper(): c for c in CATS}
LINK_WORDS = {'Shop': 'S', 'Yupoo': 'Y', 'Album': 'A'}


def read_words(pdf):
    with tempfile.TemporaryDirectory() as d:
        out = os.path.join(d, 'w.html')
        subprocess.run(['pdftotext', '-bbox', pdf, out], check=True, stderr=subprocess.DEVNULL)
        wre = re.compile(r'<word xMin="([\d.]+)" yMin="([\d.]+)" xMax="([\d.]+)" yMax="([\d.]+)">(.*?)</word>')
        pages = []
        for line in open(out, encoding='utf-8'):
            if '<page ' in line:
                pages.append([])
            m = wre.search(line)
            if m:
                pages[-1].append((float(m[1]), float(m[2]), float(m[3]), float(m[4]), html.unescape(m[5])))
    return pages


def page_links(reader, pn):
    an = reader.pages[pn].get('/Annots')
    out = []
    for a in (an.get_object() if an else []):
        a = a.get_object()
        A = a.get('/A')
        A = A.get_object() if A else {}
        uri = A.get('/URI')
        if uri and not str(uri).startswith('#'):
            rc = [float(x) for x in a['/Rect']]
            out.append((PAGE_H - (rc[1] + rc[3]) / 2, str(uri)))   # y measured from the top
    return out


def parse_rows(pages, reader):
    items, cat = [], None
    for pn, ws in enumerate(pages):
        heads = []
        for w in ws:
            if w[4] == 'ENTRIES':
                line = sorted([x for x in ws if abs(x[1] - w[1]) < 3], key=lambda x: x[0])
                m = re.match(r'(.+?)\s*/\s*\d+\s+ENTRIES', ' '.join(x[4] for x in line))
                if m and m[1] in CAT_BY_UPPER:
                    heads.append(CAT_BY_UPPER[m[1]])
                    heads[-1] = (w[1], heads[-1])
        links = [w for w in ws if w[4] in LINK_WORDS and 265 < w[0] < 300 and
                 any(x[4] == '↗' and abs(x[1] - w[1]) < 4 and 0 <= x[0] - w[2] < 8 for x in ws)]
        if not links and not heads:
            continue
        an = page_links(reader, pn)
        link_cy = [w[1] + 5 for w in links]
        # rows with a price but no link (out-of-stock rows)
        nolink = [w for w in ws if '£' in w[4] and w[4] != '(£)' and 300 < w[0] < 420
                  and not any(abs((w[1] + w[3]) / 2 - c) < 12 for c in link_cy)]
        dedup = []
        for w in sorted(nolink, key=lambda w: w[1]):
            if not dedup or abs(w[1] - dedup[-1][1]) > 20:
                dedup.append(w)
        events = [(h[0], 'H', h[1]) for h in heads] + [(w[1], 'L', w) for w in links] + \
                 [(w[1] - 5, 'N', w) for w in dedup]
        events.sort(key=lambda e: e[0])
        for _, kind, v in events:
            if kind == 'H':
                cat = v
                continue
            if kind == 'L':
                cy = v[1] + 5
                best = min(an, key=lambda a: abs(a[0] - cy)) if an else None
                url = best[1] if best and abs(best[0] - cy) < 8 else ''
                right_edge, ltype = v[0] + 1, LINK_WORDS[v[4]]
                price_from = v[0] + 30
            else:
                cy = (v[1] + v[3]) / 2
                url, right_edge, ltype, price_from = '', 278, '', 300
            name_w = [w for w in ws if 100 < w[0] < 275 and abs((w[1] + w[3]) / 2 - cy) < 45
                      and w[4] != '↗' and w[2] <= right_edge]
            name_w.sort(key=lambda w: (round(w[1] / 6), w[0]))
            price_w = [w for w in ws if price_from <= w[0] < 420 and abs((w[1] + w[3]) / 2 - cy) < 12]
            price_w.sort(key=lambda w: w[0])
            items.append(dict(page=pn + 1, y=cy, cat=cat, name=' '.join(w[4] for w in name_w),
                              price_txt=' '.join(w[4] for w in price_w), url=url, ltype=ltype))
    return items


def mat_mul(m, n):
    return [m[0]*n[0]+m[1]*n[2], m[0]*n[1]+m[1]*n[3], m[2]*n[0]+m[3]*n[2],
            m[2]*n[1]+m[3]*n[3], m[4]*n[0]+m[5]*n[2]+n[4], m[4]*n[1]+m[5]*n[3]+n[5]]


def page_images(reader, pn):
    """[(top_y_of_image_centre, PIL image)] for one page, using the content-stream placement."""
    p = reader.pages[pn - 1]
    xo = (p.get('/Resources') or {}).get('/XObject')
    if not xo:
        return []
    cs = ContentStream(p.get_contents(), reader)
    ctm, stack, placed = [1, 0, 0, 1, 0, 0], [], []
    for ops, op in cs.operations:
        if op == b'q': stack.append(ctm)
        elif op == b'Q': ctm = stack.pop() if stack else [1, 0, 0, 1, 0, 0]
        elif op == b'cm': ctm = mat_mul([float(x) for x in ops], ctm)
        elif op == b'Do':
            placed.append((str(ops[0]), PAGE_H - (0.5*ctm[1] + 0.5*ctm[3] + ctm[5])))
    if not placed:
        return []
    by_name = {'/' + im.name.rsplit('.', 1)[0]: im.image for im in p.images}
    return [(y, by_name[n]) for n, y in placed if n in by_name]


def to_thumb(img):
    if img.mode in ('RGBA', 'LA', 'P'):
        img = img.convert('RGBA')
        bg = Image.new('RGB', img.size, (255, 255, 255))
        bg.paste(img, mask=img.split()[3])
        img = bg
    else:
        img = img.convert('RGB')
    img.thumbnail((THUMB, THUMB))
    tile = Image.new('RGB', (THUMB, THUMB), (241, 241, 241))
    tile.paste(img, ((THUMB - img.width) // 2, (THUMB - img.height) // 2))
    return tile


def parse_price(txt):
    m = re.search(r'£\s*([\d,]+(?:\.\d+)?)', txt)
    return (float(m[1].replace(',', '')), 1 if '≈' in txt else 0) if m else (None, 0)


def main(pdf):
    print('reading text…')
    pages = read_words(pdf)
    reader = pypdf.PdfReader(pdf)
    rows = parse_rows(pages, reader)
    print(len(rows), 'rows found')

    by_page = defaultdict(list)
    for i, r in enumerate(rows):
        r['id'] = i
        by_page[r['page']].append(r)

    sprites = os.path.join(ROOT, 'sprites')
    os.makedirs(sprites, exist_ok=True)
    for f in os.listdir(sprites):
        if f.endswith('.webp'):
            os.remove(os.path.join(sprites, f))
    sheet, sheet_no, flushed = None, -1, set()

    def flush():
        if sheet is not None:
            sheet.save(os.path.join(sprites, f's{sheet_no:02d}.webp'), 'WEBP', quality=72, method=4)

    print('building thumbnails…')
    for pn in sorted(by_page):
        its = by_page[pn]
        try:
            imgs = page_images(reader, pn)
        except Exception as e:
            print('  page', pn, 'images failed:', e)
            imgs = []
        for y, im in imgs:
            best = min(its, key=lambda it: abs(it['y'] - y))
            if abs(best['y'] - y) > 55 or best.get('has_img'):
                continue
            n = best['id'] // PER
            if n != sheet_no:
                flush()
                sheet_no = n
                sheet = Image.new('RGB', (THUMB * COLS, THUMB * (PER // COLS)), (241, 241, 241))
            slot = best['id'] % PER
            sheet.paste(to_thumb(im), ((slot % COLS) * THUMB, (slot // COLS) * THUMB))
            best['has_img'] = 1
        # sheets are written in order; a sheet for ids we never reach would be skipped, so pad below
    flush()
    # make sure every sheet that has items exists (a sheet with zero images would be missing)
    for n in range((len(rows) - 1) // PER + 1):
        fp = os.path.join(sprites, f's{n:02d}.webp')
        if not os.path.exists(fp):
            Image.new('RGB', (THUMB * COLS, THUMB * COLS), (241, 241, 241)).save(fp, 'WEBP', quality=50)

    out = []
    for r in rows:
        price, approx = parse_price(r['price_txt'])
        name = re.sub(r'\s+', ' ', r['name']).strip()
        oos = 1 if (not r['url'] or re.search(r'sold\s*out|out of stock', name, re.I)) else 0
        out.append(dict(c=CATS.index(r['cat']) if r['cat'] in CATS else -1, n=name, p=price, a=approx,
                        u=r['url'], t=r['ltype'], o=oos, i=r.get('has_img', 0)))
    os.makedirs(os.path.join(ROOT, 'data'), exist_ok=True)
    counts = Counter(o['c'] for o in out)
    meta = dict(categories=[dict(name=c, count=counts.get(i, 0)) for i, c in enumerate(CATS)],
                total=len(out), thumb=dict(cols=COLS, per=PER),
                built=datetime.date.today().isoformat(), source=os.path.basename(pdf))
    payload = json.dumps(dict(meta=meta, items=out), ensure_ascii=False, separators=(',', ':'))
    open(os.path.join(ROOT, 'data', 'items.json'), 'w', encoding='utf-8').write(payload)
    # items.js is what the app loads: a plain <script> works even when index.html is opened by double-click
    open(os.path.join(ROOT, 'data', 'items.js'), 'w', encoding='utf-8').write('window.CATALOGUE=' + payload + ';\n')
    with open(os.path.join(ROOT, 'data', 'items.csv'), 'w', newline='', encoding='utf-8-sig') as f:
        w = csv.writer(f)
        w.writerow(['Category', 'Item', 'Price (GBP)', 'Approx price', 'Link type', 'Link', 'Unavailable'])
        for o in out:
            w.writerow([CATS[o['c']] if o['c'] >= 0 else '', o['n'], o['p'] if o['p'] is not None else '',
                        'yes' if o['a'] else '', {'S': 'Shop', 'Y': 'Yupoo', 'A': 'Album'}.get(o['t'], ''),
                        o['u'], 'yes' if o['o'] else ''])
    print('done:', len(out), 'items,', sum(o['i'] for o in out), 'with thumbnails')


if __name__ == '__main__':
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    main(sys.argv[1])
