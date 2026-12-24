"""Typeset the classics shelf. Usage: python3 -I classics.py SOURCES FONTS OUT
SOURCES holds unpacked public-domain texts; writes one HTML file per book, printed by classics.js."""
import re, sys, os, json, math, html, base64, random
from lxml import etree, html as LH
SRC, FONTS, OUT = sys.argv[1:4]; os.makedirs(OUT, exist_ok=True)
E = html.escape
OPS = '{http://www.idpf.org/2007/ops}type'

def smart(s):
    s = re.sub(r'\s*--+\s*', '—', s)
    s = re.sub(r'(^|[\s(\[—“])"', r'\1“', s).replace('"', '”')
    return re.sub(r"(^|[\s(\[—“])'(?!tis|twas|twere|twixt|gainst|gan|mid)", r'\1‘', s, flags=re.I).replace("'", '’')
def ital(s):
    s = E(smart(s), quote=False); s = re.sub(r'_([^_]+)_', r'<em>\1</em>', s); return s.replace('_', '')

# ---- rebuild foreign markup from a short whitelist
KEEP = {'p','em','i','b','strong','blockquote','br','h2','h3','h4','h5','ul','ol','li','sup','sub','table','tr','td','th','tbody','thead','hgroup','section','header','div','span','cite','dl','dt','dd','hr','pre'}
DROP = {'script','style','svg','object','iframe','math'}
HERE = [None]
def clean(n, refs=None, notes=False):
    if not isinstance(n.tag, str): return E(n.tail or '', quote=False)
    tag = etree.QName(n).localname; typ = n.get(OPS) or ''; tail = E(n.tail or '', quote=False)
    if tag in DROP: return tail
    if tag == 'img':
        f = os.path.basename(n.get('src', '')); p = HERE[0] and f'{HERE[0]}/src/epub/images/{f}'
        return (f'<figure><img src="data:image/svg+xml;base64,{base64.b64encode(open(p, "rb").read()).decode()}"></figure>' if p and re.fullmatch(r'illustration-\d+\.svg', f) and os.path.exists(p) else '') + tail
    if tag == 'a' and 'backlink' in typ: return tail
    inner = E(n.text or '', quote=False) + ''.join(clean(c, refs) for c in n)
    if tag == 'a' and 'noteref' in typ:
        if refs is not None: refs.add(n.get('href', '').split('#')[-1])
        return f'<sup>{inner}</sup>' + tail
    if tag not in KEEP: return inner + tail
    cls = ' '.join(c for c in re.findall(r'[\w-]+$|i\d', (n.get('class') or '')) + [t.split(':')[-1] for t in typ.split()] if re.fullmatch(r'[\w-]+', c))
    if tag == 'br': return '<br>' + tail
    if tag == 'hr': return '<hr>' + tail
    return f'<{tag}' + (f' class="{cls}"' if cls else '') + f'>{inner}</{tag}>' + tail

def se(slug, files, skip=None):
    HERE[0] = f'{SRC}/{slug}'; base = f'{SRC}/{slug}/src/epub/text/'; refs, out = set(), []
    P = etree.XMLParser(resolve_entities=False, no_network=True)
    for f in files:
        body = etree.parse(base + f + '.xhtml', P).getroot().find('{*}body')
        for x in [x for x in body.iter('{*}section') if skip and re.search(skip, x.get('id') or '')]: x.getparent().remove(x)
        out.append(''.join(clean(c, refs) for c in body))
    out = [re.sub(r'(<h2[^>]*>)([^<]+)</h2>(\s*<section[^>]*>\s*)<h3[^>]*>\2</h3>', r'\1\2</h2>\3', o) for o in out]
    # a heading outside its text's section can be stranded alone on a page, so move it inside
    out = [re.sub(r'(<h2[^>]*>[^<]+</h2>)\s*(<section[^>]*>)', r'\2\1', o) for o in out]
    if refs and os.path.exists(base + 'endnotes.xhtml'):
        items = [li for li in etree.parse(base + 'endnotes.xhtml', P).getroot().iter('{*}li') if li.get('id') in refs]
        if items:
            out.append('<section class="notes"><h2>Notes</h2>' + ''.join(f'<div class="note"><b>{E(li.get("id").split("-")[-1])}</b>{"".join(clean(c) for c in li)}</div>' for li in items) + '</section>')
    return '\n'.join(out)
def spine(slug, skip=()):
    ids = re.findall(r'idref="([\w-]+)\.xhtml"', open(f'{SRC}/{slug}/src/epub/content.opf', encoding='utf8').read())
    return [i for i in ids if i not in {'titlepage','imprint','colophon','uncopyright','halftitlepage','endnotes','loi',*skip}]

ROMAN = [r'I II III IV V VI VII VIII IX X XI XII XIII XIV XV XVI XVII XVIII XIX XX XXI XXII XXIII'.split()][0]
def paras(t): return [p.strip('\n') for p in re.split(r'\n[ \t]*\n+', t.replace('\r', '')) if p.strip()]
def one(p): return re.sub(r'\s+', ' ', p).strip()
def leonardo():
    t = open(f'{SRC}/leo5000/5000-8.txt', encoding='latin1').read().replace('\r', '')
    t = t[t.index('The author\'s intention to publish his MSS.\n', t.index('Mottoes and Emblems (681')):t.index('*** END OF THE PROJECT')]
    t = re.sub(r'\*\*\* End of Volume 1.*?1888', '', t, flags=re.S)
    t = re.sub(r'\*{3,}[^*\n]{0,70}(?:\n[^*\n]{0,70})?\*{3,}', '', t); t = t.replace("[Don't know what to do about these Greek characters]", '[Greek words, not transcribed]'); t = re.sub(r'\*{3,}', '', t); t = re.sub(r'\n(\d{1,4}\.)\n', r'\n\n\1\n', t)
    out = ['<section><h2>I. Prolegomena and general introduction to the book on painting</h2>']; ps = paras(t); want = 1; depth = 0; i = 0
    while i < len(ps):
        p = ps[i]; nxt = ps[i + 1] if i + 1 < len(ps) else ''; m = re.fullmatch(r'_?([IVXL]+)[._]*', p.strip()); i += 1
        num = re.match(r'(\d{1,4})\.\s*(?:\n|$)', p)
        if depth > 0 and not num and not m:
            out.append(f'<p class="fn">{ital(one(p))}</p>'); depth += p.count('[') - p.count(']'); continue
        depth = 0
        if m:
            title = ital(one(nxt)).rstrip('.')
            title = re.sub('<.*?>', '', title); title = title.capitalize() if title.isupper() else title
            if want < len(ROMAN) and m[1] == ROMAN[want] and len(nxt) < 160: out.append(f'</section><section><h2>{m[1]}. {title}</h2>'); want += 1; i += 1
            elif len(nxt) < 200: out.append(f'<h3>{m[1]}. {title}</h3>'); i += 1
            else: out.append(f'<h3>{m[1]}</h3>')
            continue
        if num:
            out.append(f'<div class="num">{num[1]}</div>'); p = p[num.end():]
            if not p.strip(): continue
        s = one(p)
        if s.startswith('[Footnote'):
            out.append(f'<p class="fn">{ital(re.sub(r"^.Footnote:? ?", "[", s))}</p>'); depth = max(0, p.count('[') - p.count(']')); continue
        if len(s) < 150 and s.isupper() and re.search('[A-Z]{3}', s): out.append(f'<p class="caps">{ital(s.capitalize())}</p>'); continue
        if len(s) < 170 and re.match(r'\d{1,4}\.', nxt): out.append(f'<p class="topic">{ital(s)}</p>'); continue
        s = re.sub(r'\[Footnote ?([^\[\]]*)\]', r'[note \1]', s); out.append(f'<p>{ital(s)}</p>')
    assert want == 22, want
    return '\n'.join(out) + '</section>'

def ovid():
    t = open(f'{SRC}/ovid/28621-0.txt', encoding='utf-8-sig').read().replace('\r', ''); t = t[:re.search(r'\*\*\* ?END OF|End of the Project', t).start()]
    parts = re.split(r'^THE \*(\w+) Book\* OF THE METAMORPHOSES OF OVID\.$', t, flags=re.M)[1:]; out = []
    for name, body in zip(parts[::2], parts[1::2]):
        out.append(f'<section><h2>The {name} Book</h2><div class="verse">'); prev = False; arg = False
        for st in paras(body):
            if re.search(r'END OF|VOL|PRINTED|T\. ?Bensley|^\W+$', st): continue
            st = re.sub(r'\[\d+\]', '', st); L = []
            if not re.match(r'\s{2,}', st): out.append(f'<p class="arg">{ital(one(st))}</p>'); continue
            for l in st.split('\n'):
                l = l.strip(); q = l.startswith('“'); L.append(ital(l[1:] if q and prev else l)); prev = q and '”' not in l
            out.append('<p>' + ''.join(f'<span>{l}</span>' for l in L) + '</p>')
        out.append('</div></section>')
    assert len(parts) == 30; return '\n'.join(out)

def candle():
    t = open(f'{SRC}/candle/14474-8.txt', encoding='latin1').read().replace('\r', ''); L = t.split('\n'); t = '\n'.join(L[144:3591]).split('End of the Project')[0]
    out, first = [], True; ps = paras(t); i = 0
    while i < len(ps):
        s = one(ps[i]); i += 1
        if re.match(r'\[Illustration', s) or re.fullmatch(r'[\*\s]+', s): continue
        if re.fullmatch(r'LECTURE( ON PLATINUM| [IVX]+)\.|NOTES\.', s):
            sub = ''; h = s.rstrip('.').title().replace('Iii', 'III').replace('Ii', 'II').replace('Iv', 'IV').replace('Vi', 'VI').replace(' On ', ' on ')
            while i < len(ps) and one(ps[i]).isupper() and len(ps[i]) < 400: sub += ' ' + one(ps[i]).capitalize(); i += 1
            out.append(('' if first else '</section>') + f'<section><h2>{h}</h2>' + (f'<p class="arg">{ital(sub.strip())}</p>' if sub else '')); first = False; continue
        s = re.sub(r'\[Illustration[^\]]*\]', '', s); out.append('<p>' + re.sub(r'\[(\d+)\]', r'<sup>\1</sup>', ital(s)) + '</p>')
    return '\n'.join(out) + '</section>'

def montaigne():
    raw = open(f'{SRC}/mont/3600-h/3600-h.htm', 'rb').read(); enc = 'utf8' if b'utf-8' in raw[:3000].lower() else 'latin1'; t = raw.decode(enc)
    chunks = re.split(r'(?=<h[12]\b)', t); out = []
    want = [('LEARN TO DIE', 'That to study philosophy is to learn to die'), ('OF THE EDUCATION OF CHILDREN', 'Of the education of children'), ('OF FRIENDSHIP', 'Of friendship'), ('OF CANNIBALS', 'Of cannibals'), ('OF SOLITUDE', 'Of solitude'), ('OF IDLENESS', 'Of idleness'), ('OF BOOKS', 'Of books'), ('OF REPENTANCE', 'Of repentance'), ('OF EXPERIENCE', 'Of experience')]
    for key, title in want:
        c = [x for x in chunks if re.match(r'<h2[^>]*>[^<]*(?:<[^>]*>)*\s*CHAPTER [^<]*' + key + r'\s*<', x)]; assert len(c) == 1, (key, len(c))
        root = LH.fromstring('<div>' + re.sub(r'^<h2.*?</h2>', '', c[0], flags=re.S) + '</div>'); body = clean(root).replace('‘tis', '’tis').replace('‘twas', '’twas')
        def quote(m):
            L = [l.strip() for l in re.sub('<br>', '', m[1]).split('\n') if l.strip()]
            return '<div class="quote">' + (f'<p>{" ".join(L)}</p>' if L and L[0].startswith('[') else ''.join(f'<p>{l}</p>' for l in L)) + '</div>'
        body = re.sub(r'<pre[^>]*>(.*?)</pre>', quote, body, flags=re.S); out.append(f'<section><h2>{title}</h2>{body}</section>')
    return '\n'.join(out)

def vasari():
    t = open(f'{SRC}/vas4/28420-h/28420-h.htm', 'rb').read(); t = t.decode('utf8' if b'utf-8' in t[:3000].lower() else 'latin1')
    a = t.index('</h2>', t.index('id="life_of_davinci"')) + 5; b = t.index('<h2', a); root = LH.fromstring('<div>' + t[a:b] + '</div>'); pics = []
    for x in root.xpath('.//span[@class="pagenum"]|.//a[contains(@class,"fnanchor")]|.//div[contains(@class,"footnote")]'): x.drop_tree()
    for im in root.xpath('.//img'):
        f = os.path.join(SRC, 'vas4/28420-h', im.get('src', '')); f = os.path.realpath(f)
        if f.startswith(os.path.realpath(SRC)) and os.path.exists(f) and os.path.getsize(f) > 15000: pics.append(f)
        im.drop_tree()
    for x in root.xpath('.//*[contains(@class,"caption")]|.//div[contains(@class,"figcenter")]'):
        if x.getparent() is not None: x.drop_tree()
    figs = ''.join(f'<figure><img src="data:image/{"png" if f.endswith("png") else "jpeg"};base64,{base64.b64encode(open(f,"rb").read()).decode()}"></figure>' for f in pics)
    return f'<section><h2>Life of Leonardo da Vinci</h2>{clean(root)}</section>' + (f'<section class="plates"><h2>Plates</h2>{figs}</section>' if figs else '')

# ---- covers: one geometric figure each, 600 x 800
def pts(n, r, cx, cy, a0=-90): return [(cx + r * math.cos(math.radians(a0 + 360 * k / n)), cy + r * math.sin(math.radians(a0 + 360 * k / n))) for k in range(n)]
def poly(p): return '<path d="M' + 'L'.join(f'{x:.1f} {y:.1f}' for x, y in p) + 'Z"/>'
circ = lambda x, y, r: f'<circle cx="{x}" cy="{y}" r="{r:.1f}"/>'
line = lambda a, b: f'<path d="M{a[0]:.1f} {a[1]:.1f}L{b[0]:.1f} {b[1]:.1f}"/>'
def fig(k):
    X, Y = 300, 500
    if k == 'leonardo': return circ(X, Y, 200) + f'<rect x="{X-164}" y="{Y-128}" width="328" height="328"/>' + ''.join(line((X, Y), p) for p in pts(16, 200, X, Y)) + poly(pts(8, 82, X, Y, 22.5))
    if k == 'vasari':
        s, x, y, w, h, d = '', 100, 376, 400, 247.2, 0
        for i in range(8):
            q = min(w, h); s += f'<rect x="{x:.1f}" y="{y:.1f}" width="{w:.1f}" height="{h:.1f}"/>'
            c = [((x+q, y+q), (x, y+q), (x+q, y)), ((x, y+q), (x, y), (x+q, y+q)), ((x+w-q, y+h-q), (x+w, y+h-q), (x+w-q, y+h)), ((x+w, y+h-q), (x+w, y+h), (x+w-q, y+h-q))][i % 4]
            s += f'<path d="M{c[1][0]:.1f} {c[1][1]:.1f}A{q:.1f} {q:.1f} 0 0 1 {c[2][0]:.1f} {c[2][1]:.1f}"/>' if i % 4 in (0, 1) else f'<path d="M{c[1][0]:.1f} {c[1][1]:.1f}A{q:.1f} {q:.1f} 0 0 1 {c[2][0]:.1f} {c[2][1]:.1f}"/>'
            if i % 4 == 0: x += q; w -= q
            elif i % 4 == 1: y += q; h -= q
            elif i % 4 == 2: w -= q
            else: h -= q
        return s
    if k == 'ovid': return ''.join('<path d="M' + 'L'.join(f'{100+i*8:.0f} {340+j*22+ (26-abs(j-7)*2.6)*math.sin(i/6+j*.42):.1f}' for i in range(51)) + '"/>' for j in range(15))
    if k == 'aurelius': return ''.join(f'<path d="M{X-96+j*32} 366V640"/>' for j in range(7)) + f'<path d="M{X-150} 700H{X+150}M{X-130} 670H{X+130}M{X-112} 640H{X+112}M{X-112} 366H{X+112}M{X-140} 340H{X+140}M{X-160} 312H{X+160}"/>'
    if k == 'seneca': return f'<path d="M{X-120} 320H{X+120}M{X-120} 690H{X+120}M{X-100} 320C{X-100} 430 {X-8} 470 {X-8} 505S{X-100} 580 {X-100} 690M{X+100} 320C{X+100} 430 {X+8} 470 {X+8} 505S{X+100} 580 {X+100} 690"/>' + ''.join(f'<path d="M{X-88+j*9} {684-j*9}H{X+88-j*9}"/>' for j in range(8)) + f'<path d="M{X} 505V612"/>' + f'<path d="M{X-72} 420H{X+72}"/>'
    if k == 'plato':
        g = (1 + 5 ** .5) / 2; V = [(0, a, b * g) for a in (-1, 1) for b in (-1, 1)] + [(a, b * g, 0) for a in (-1, 1) for b in (-1, 1)] + [(b * g, 0, a) for a in (-1, 1) for b in (-1, 1)]
        def pr(v): x, y, z = v; a, b = .42, .3; x, z = x*math.cos(a)+z*math.sin(a), z*math.cos(a)-x*math.sin(a); y, z = y*math.cos(b)-z*math.sin(b), y*math.sin(b)+z*math.cos(b); return (X + x * 108, Y + y * 108, z)
        s = ''
        for i, a in enumerate(V):
            for b in V[i+1:]:
                if abs(math.dist(a, b) - 2) < .01: p, q = pr(a), pr(b); s += line(p, q).replace('/>', ' opacity=".35"/>' if p[2] + q[2] < 0 else '/>')
        return s
    if k == 'montaigne': return ''.join(f'<ellipse cx="{X}" cy="{Y}" rx="{190-i*13}" ry="{56+i*0:.0f}" transform="rotate({i*30} {X} {Y})"/>' for i in range(0, 6)) + circ(X, Y, 190)
    if k == 'prince':
        s = ''
        for r in (195, 170, 120): o, n = pts(5, r, X, Y), pts(5, r * .62, X, Y, -54); s += poly([v for p in zip(o, n) for v in p])
        return s + poly(pts(5, 60, X, Y))
    if k == 'dante': return ''.join(f'<ellipse cx="{X}" cy="{330+i*40}" rx="{200-i*21.5:.0f}" ry="{(200-i*21.5)*.24:.0f}"/>' for i in range(9)) + f'<path d="M{X} 655V715"/>'
    if k == 'darwin':
        R = random.Random(7); s = []
        def br(x, y, a, l, d):
            q = (x + l * math.cos(a), y + l * math.sin(a)); s.append(line((x, y), q))
            if d: [br(*q, a + o + R.uniform(-.1, .1), l * R.uniform(.7, .86), d - 1) for o in (-.42, .4)]
        br(X, 720, -math.pi / 2, 100, 6); return ''.join(s)
    if k == 'emerson': return f'<path d="M90 {Y}Q{X} {Y-230} 510 {Y}Q{X} {Y+230} 90 {Y}Z"/>' + ''.join(circ(X, Y, r) for r in (112, 92, 44)) + ''.join(line(a, b) for a, b in zip(pts(36, 44, X, Y), pts(36, 92, X, Y)))
    if k == 'candle': return ''.join(f'<path d="M{X} {620-i*6}C{X-w} {600-i*4} {X-w*.8:.0f} {470-i*4} {X} {t}C{X+w*.8:.0f} {470-i*4} {X+w} {600-i*4} {X} {620-i*6}Z"/>' for i, (w, t) in enumerate([(130, 300), (98, 352), (66, 410), (34, 480)])) + f'<path d="M{X} 640V560M{X-62} 730V650Q{X} 632 {X+62} 650V730"/>'

BOOKS = [
 ('leonardo', 'The Notebooks', 'Leonardo da Vinci', '#5b3a24', '#f0dcb4', 'Painting, anatomy, water, flight, light. The best record of how he looked at things.', 'Translated by Jean Paul Richter, 1888. Richter’s own commentary is included. The original drawings and plates are not.', leonardo),
 ('vasari', 'Life of Leonardo da Vinci', 'Giorgio Vasari', '#8c3b2c', '#f6dfc0', 'The first great portrait of Leonardo, written about thirty years after his death. An evening’s read.', 'From Lives of the Most Eminent Painters, Sculptors and Architects, translated by Gaston du C. de Vere, 1912 to 1914.', vasari),
 ('ovid', 'Metamorphoses', 'Ovid', '#1f5a5e', '#e4ecd6', 'A book Leonardo owned. Myths about a world where everything is always changing form.', 'Translated into blank verse by J. J. Howard, 1807.', ovid),
 ('dante', 'The Divine Comedy', 'Dante Alighieri', '#1d2440', '#e9c877', 'The poem every Florentine of Leonardo’s day knew: hell, purgatory and heaven, mapped like a machine.', 'Translated by Henry Wadsworth Longfellow, 1867.', lambda: se('dante-alighieri_the-divine-comedy_henry-wadsworth-longfellow', ['inferno', 'purgatorio', 'paradiso'])),
 ('prince', 'The Prince', 'Niccolò Machiavelli', '#6d1f2b', '#f1d9b0', 'Power observed without illusions, by a man who knew Leonardo’s world and its rulers first-hand.', 'Translated by W. K. Marriott, 1908.', lambda: se('niccolo-machiavelli_the-prince_w-k-marriott', spine('niccolo-machiavelli_the-prince_w-k-marriott'))),
 ('plato', 'Apology, Symposium and Republic', 'Plato', '#27518a', '#eef0e2', 'Socrates on trial, on love, and on what a just life is. Where the Western argument starts.', 'Translated by Benjamin Jowett, 1892. Jowett’s long introductions are left out.', lambda: se('plato_dialogues_benjamin-jowett', ['apology', 'symposium', 'republic'], r'-introduction')),
 ('aurelius', 'Meditations', 'Marcus Aurelius', '#4a4f55', '#ece6d6', 'A Roman emperor’s private notebook on staying clear-headed. Good a page at a time.', 'Translated by George Long, 1862.', lambda: se('marcus-aurelius_meditations_george-long', spine('marcus-aurelius_meditations_george-long'))),
 ('seneca', 'On the Shortness of Life and other essays', 'Seneca', '#b0762b', '#2b2013', 'Life is long enough if you know how to use it. Four short essays on time, calm and leisure.', 'Translated by Aubrey Stewart, 1889.', lambda: se('seneca_dialogues_aubrey-stewart', ['on-the-shortness-of-life', 'on-a-happy-life', 'on-peace-of-mind', 'on-leisure'])),
 ('montaigne', 'Selected Essays', 'Michel de Montaigne', '#6b7a3f', '#f3ecd2', 'Nine essays by the man who invented the form, testing every idea against his own experience.', 'Translated by Charles Cotton, edited by William Carew Hazlitt, 1877. Nine essays chosen from the complete work.', montaigne),
 ('darwin', 'On the Origin of Species', 'Charles Darwin', '#2f4a36', '#e6e3c4', 'Patient observation turned into one enormous idea. Leonardo’s method, three centuries on.', 'By Charles Darwin, first published 1859.', lambda: se('charles-darwin_the-origin-of-species', spine('charles-darwin_the-origin-of-species'))),
 ('candle', 'The Chemical History of a Candle', 'Michael Faraday', '#23201f', '#f2b04a', 'Six lectures that explain the world by looking very hard at one flame.', 'Lectures given at the Royal Institution, published 1861, edited by William Crookes. The original figures are not included.', candle),
 ('emerson', 'Essays', 'Ralph Waldo Emerson', '#a5502f', '#f7e6c9', 'Self-Reliance and its companions: a push to trust your own mind.', 'By Ralph Waldo Emerson, published 1841 and 1844.', lambda: se('ralph-waldo-emerson_essays', spine('ralph-waldo-emerson_essays'))),
]
def face(w, st, sub, rng): return f"@font-face{{font-family:G;font-weight:{w};font-style:{st};src:url(data:font/woff2;base64,{base64.b64encode(open(f'{FONTS}/eb-garamond-{sub}-{w}-{st}.woff2','rb').read()).decode()});unicode-range:{rng}}}"
LAT = 'U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+2000-206F,U+20AC,U+2122,U+2212,U+FEFF'; EXT = 'U+0100-0130,U+0132-0151,U+0154-02BA,U+1E00-1EFF'; GRK = 'U+0370-03FF'
CSS = ''.join(face(w, s, sub, r) for w, s in ((400, 'normal'), (400, 'italic'), (600, 'normal')) for sub, r in (('latin', LAT), ('latin-ext', EXT))) + face(400, 'normal', 'greek', GRK) + '''
@page{size:6in 8in;margin:.72in .78in .8in;@bottom-center{content:counter(page);font:10.5pt G;color:#555}}
@page cover{margin:0;@bottom-center{content:none}}
html{font:12.4pt/1.42 G,"DejaVu Serif",serif;color:#111}body{margin:0;hyphens:auto;font-variant-numeric:oldstyle-nums}
.cover{page:cover;width:6in;height:8in;position:relative;break-after:page;overflow:hidden;hyphens:none}.cover svg{position:absolute;inset:0;width:100%;height:100%;fill:none;stroke:currentColor;stroke-width:1.6;stroke-linejoin:round}
.cover div{position:absolute;left:.55in;right:.55in;top:.55in;font-size:33pt;line-height:1.04}.cover p{position:absolute;left:.55in;bottom:.42in;margin:0;font-size:15pt;text-indent:0}
h1,h2,h3,h4,h5{font-weight:400;text-align:center;hyphens:none;break-after:avoid;line-height:1.15;text-wrap:balance}
h2{font-size:22pt;margin:.55in 0 .3in}h3{font-size:16pt;margin:1.6em 0 .8em}h4,h5{font-size:13pt;font-style:italic;margin:1.4em 0 .6em}
body>section{break-before:page}hgroup{text-align:center;margin-bottom:.3in;break-after:avoid}hgroup h2,hgroup h3{margin-bottom:.08in}hgroup p{font-style:italic;text-indent:0!important;text-align:center!important}
p{margin:0;text-indent:1.25em;text-align:justify;widows:2;orphans:2}h2+p,h3+p,h4+p,hr+p,.num+p,hgroup+p,blockquote+p{text-indent:0}
blockquote{margin:.8em 1.2em}hr{border:0;margin:1.2em 0}hr::after{content:"* * *";display:block;text-align:center}
sup{font-size:.62em;line-height:0;color:#555}.arg,header p{font-style:italic;text-indent:0;text-align:center;margin-bottom:1.2em}
.num{margin:1.3em 0 .1em;color:#8a4b22;font-size:11pt;break-after:avoid}.topic{font-style:italic;text-indent:0;text-align:left;margin:1.4em 0 -.7em;break-after:avoid}.topic+.num{margin-top:.9em}.caps{text-indent:0;text-align:center;font-size:13.5pt;margin:1.4em 0 .7em;break-after:avoid;hyphens:none}
.fn{font-size:9.6pt;line-height:1.35;color:#444;text-indent:0;margin:.45em 0 .45em 1.1em}
.verse p,.poem p,p.poem,.poem>p{text-indent:0;text-align:left;margin-bottom:.8em;hyphens:none}.verse span,.poem p>span,.poem p>em{display:block;padding-left:1.4em;text-indent:-1.4em}.poem br{display:none}.poem .i1{padding-left:2.6em}.poem .i2{padding-left:3.8em}
table{border-collapse:collapse;width:100%}td{vertical-align:top;padding:0 0 .55em}td.persona{font-variant:small-caps;width:5.6em;padding-right:.7em;font-size:.92em;text-align:left;hyphens:none}td:not(.persona){text-align:justify}
b{font-weight:400;font-variant:small-caps}strong{font-weight:600}.notes .note{font-size:10pt;line-height:1.35;margin-bottom:.5em}.notes p{text-indent:0;display:inline}.notes b{margin-right:.6em;color:#8a4b22}
figure{margin:0 0 .3in;text-align:center;break-inside:avoid}figure img{max-width:100%;max-height:5.6in}
.quote{margin:.6em 1.2em;font-size:.95em}.quote p{text-align:left;text-indent:-1em;padding-left:1em;hyphens:none}dt{font-style:italic;break-after:avoid;margin-top:.5em}dd{margin:0 0 0 1em}dd p{text-indent:0}.about{break-before:page;padding-top:4.2in;font-size:10.5pt;color:#444}.about p{text-indent:0;text-align:left;margin-bottom:.6em}
'''
NAMES = dict(leonardo='The Notebooks of Leonardo da Vinci', vasari='Vasari’s Life of Leonardo da Vinci', plato='Plato: Apology, Symposium and Republic', seneca='Seneca: On the Shortness of Life', montaigne='Montaigne: Selected Essays', emerson='Emerson: Essays')
meta = []
for i, t, a, bg, fg, why, src, fn in BOOKS:
    body = fn(); std = 'Standard Ebooks' if fn.__name__ == '<lambda>' else ''
    about = f'<section class="about"><p>{E(t)}. {E(a)}.</p><p>{E(src)}</p><p>' + ('Text from the Standard Ebooks edition, dedicated to the public domain.' if std else 'Text in the public domain, transcribed by volunteer proofreaders.') + '</p><p>Typeset for Deckle.</p></section>'
    open(f'{OUT}/{i}.html', 'w', encoding='utf8').write(f'<!DOCTYPE html><html lang="en"><meta charset="utf-8"><title>{E(t)}</title><style>{CSS}</style><body><div class="cover" style="background:{bg};color:{fg}"><svg viewBox="0 0 600 800">{fig(i)}</svg><div>{E(t)}</div><p>{E(a)}</p></div>{body}{about}</body></html>')
    meta.append(dict(id=i, title=t, author=a, why=why, name=NAMES.get(i, t))); print(i, len(re.sub('<[^>]+>', ' ', body).split()), 'words', body.count('<h2'), 'chapters')
json.dump(meta, open(f'{OUT}/index.json', 'w'), ensure_ascii=False, indent=1)
