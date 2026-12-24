import * as pdfjs from './vendor/pdf.min.mjs';
import {getStroke} from './vendor/perfect-freehand.min.mjs';
const VENDOR = new URL('vendor/', import.meta.url).href;
pdfjs.GlobalWorkerOptions.workerSrc = VENDOR + 'pdf.worker.min.mjs';

const $ = id => document.getElementById(id);
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
let toastTimer;
function toast(msg, ms = 3500) {
  $('toast').textContent = msg; $('toast').classList.add('on');
  clearTimeout(toastTimer); if (ms) toastTimer = setTimeout(() => $('toast').classList.remove('on'), ms);
}

/* ---------- storage: everything stays on the device ---------- */
const dbp = new Promise((ok, no) => {
  const r = indexedDB.open('deckle', 3);
  r.onupgradeneeded = e => {
    if (e.oldVersion < 1) { r.result.createObjectStore('books', {keyPath: 'id'}); r.result.createObjectStore('files'); }
    if (e.oldVersion < 2) r.result.createObjectStore('ink'); // handwriting, one entry per page
    if (e.oldVersion < 3) r.result.createObjectStore('areas', {keyPath: 'id'}); // areas of study, with their projects
  };
  r.onsuccess = () => { r.result.onversionchange = () => r.result.close(); ok(r.result); }; r.onerror = () => no(r.error);
});
async function tx(stores, mode, fn) {
  const t = (await dbp).transaction(stores, mode), req = fn(t);
  return new Promise((ok, no) => { t.oncomplete = () => ok(req?.result); t.onerror = t.onabort = () => no(t.error || new Error('Storage failed')); });
}
const books = () => tx(['books'], 'readonly', t => t.objectStore('books').getAll());
const saveBook = b => tx(['books'], 'readwrite', t => t.objectStore('books').put(b));
const loadAreas = () => tx(['areas'], 'readonly', t => t.objectStore('areas').getAll()).then(l => l.sort((a, b) => a.at - b.at));
const saveArea = a => tx(['areas'], 'readwrite', t => t.objectStore('areas').put(a)).catch(e => { console.error(e); toast('That couldn’t be saved. The iPad may be out of space.', 6000); });
const loadFile = id => tx(['files'], 'readonly', t => t.objectStore('files').get(id));
const removeBook = id => tx(['books', 'files', 'ink'], 'readwrite', t => { t.objectStore('books').delete(id); t.objectStore('files').delete(id); t.objectStore('ink').delete(IDBKeyRange.bound(id + '/', id + '/\uffff')); });
const loadInk = key => tx(['ink'], 'readonly', t => t.objectStore('ink').get(key)).then(v => v || []);
const saveInk = (key, v) => tx(['ink'], 'readwrite', t => v.length ? t.objectStore('ink').put(v, key) : t.objectStore('ink').delete(key)).catch(e => { console.error(e); toast('Your writing couldn’t be saved. The iPad may be out of space.', 6000); });

/* ---------- paper ---------- */
const PAPERS = {
  white: {name: 'White', paper: '#f8f5ec', ink: '#141414', desk: '#cfcabc'},
  cream: {name: 'Cream', paper: '#e9dcbf', ink: '#2f2820', desk: '#b3a585'},
  news:  {name: 'Newsprint', paper: '#d3d0c5', ink: '#2b2b29', desk: '#9f9c92'},
  aged:  {name: 'Aged', paper: '#d8c094', ink: '#3a2a1a', desk: '#9f8860'},
  stone: {name: 'Stone', paper: '#bdc0b9', ink: '#232523', desk: '#8a8d87'},
  sage:  {name: 'Sage', paper: '#c3cbb0', ink: '#232a1f', desk: '#8f987c'},
  dusk:  {name: 'Dusk', paper: '#958b78', ink: '#15110c', desk: '#5f584b'},
  night: {name: 'Night', paper: '#1f1c18', ink: '#b8aa92', desk: '#12100e', dark: true},
};
// Each view sets paper, light, warmth and texture in one tap.
const VIEWS = {
  sun:     {name: 'Bright sun', paper: 'white', light: 100, warmth: 0, grain: 10},
  day:     {name: 'Everyday', paper: 'cream', light: 85, warmth: 20, grain: 45},
  print:   {name: 'Newspaper', paper: 'news', light: 82, warmth: 5, grain: 80},
  evening: {name: 'Evening', paper: 'aged', light: 60, warmth: 60, grain: 45},
  dark:    {name: 'In the dark', paper: 'night', light: 75, warmth: 40, grain: 25},
};
const DEF = {paper: 'cream', light: 85, warmth: 20, grain: 45, layout: 'auto', trim: false, sort: 'recent', mine: null, ink: 0, tool: 'text', hue: 0, mark: 0, penW: 1, markW: 2, hueX: '#6b3fa0', markX: '#c9b6ff', pencil: false, finger: false};
let set = {...DEF};
try { set = {...DEF, ...JSON.parse(localStorage.getItem('deckle') || '{}')}; } catch {}
if (!PAPERS[set.paper]) set.paper = 'cream';
const rgb = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
const css = c => `rgb(${c.map(Math.round).join()})`;
function tones(name = set.paper, warmth = set.warmth) {
  const p = PAPERS[name], w = warmth / 100, warm = c => [c[0], c[1] * (1 - .09 * w), c[2] * (1 - .32 * w)];
  return {paper: warm(rgb(p.paper)), ink: warm(rgb(p.ink)), desk: warm(rgb(p.desk)), dark: !!p.dark};
}
// Paper fibre: soft blotches, fine tooth, and a few stray fibres. Tiles seamlessly.
const tile = (() => {
  const S = 512, c = el('canvas'); c.width = c.height = S;
  const g = c.getContext('2d'), im = g.createImageData(S, S), n = 32, blot = Float32Array.from({length: n * n}, Math.random);
  const at = (x, y) => blot[(y % n) * n + x % n], sm = t => t * t * (3 - 2 * t);
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const u = x / 16, v = y / 16, i = u | 0, j = v | 0, a = sm(u - i), b = sm(v - j);
    const low = (at(i, j) * (1 - a) + at(i + 1, j) * a) * (1 - b) + (at(i, j + 1) * (1 - a) + at(i + 1, j + 1) * a) * b;
    const k = (y * S + x) * 4; im.data[k + 3] = clamp((low * .16 + Math.random() * .6) * 58, 0, 255);
  }
  g.putImageData(im, 0, 0); g.lineWidth = .8;
  for (let i = 0; i < 150; i++) {
    const x = Math.random() * S, y = Math.random() * S, a = Math.random() * 7, l = 6 + Math.random() * 16;
    g.strokeStyle = `rgba(0,0,0,${.06 + Math.random() * .12})`;
    for (const ox of [-S, 0, S]) for (const oy of [-S, 0, S]) {
      g.beginPath(); g.moveTo(x + ox, y + oy);
      g.quadraticCurveTo(x + ox + Math.cos(a) * l, y + oy + Math.sin(a) * l, x + ox + Math.cos(a + .6) * l * 1.6, y + oy + Math.sin(a + .6) * l * 1.6); g.stroke();
    }
  }
  return c;
})();
document.documentElement.style.setProperty('--grain', `url(${tile.toDataURL()})`);
const tileLight = (() => { const c = el('canvas'); c.width = c.height = 512; const g = c.getContext('2d'); g.drawImage(tile, 0, 0); g.globalCompositeOperation = 'source-in'; g.fillStyle = '#fff'; g.fillRect(0, 0, 512, 512); return c; })();

// Remap white to paper and black to ink in the pixels themselves, then lay grain over it.
function toPaper(g, W, H, t, grain, px) {
  g.setTransform(1, 0, 0, 1, 0, 0); g.globalAlpha = 1;
  const fill = (op, c) => { g.globalCompositeOperation = op; g.fillStyle = c; g.fillRect(0, 0, W, H); };
  if (t.dark) fill('difference', '#fff');
  const hi = t.dark ? t.ink : t.paper, lo = t.dark ? t.paper : t.ink;
  fill('multiply', css(hi.map((v, i) => v - lo[i]))); fill('lighter', css(lo));
  if (grain) {
    const p = g.createPattern(t.dark ? tileLight : tile, 'repeat'); p.setTransform(new DOMMatrix().scale(px * .6));
    g.globalAlpha = grain / 100 * (t.dark ? .45 : 1); fill('source-over', p);
  }
  g.globalAlpha = 1; g.globalCompositeOperation = 'source-over';
}

/* ---------- PDF ---------- */
function openPdf(data) {
  const task = pdfjs.getDocument({data, cMapUrl: VENDOR + 'cmaps/', cMapPacked: true, standardFontDataUrl: VENDOR + 'standard_fonts/', isEvalSupported: false});
  task.onPassword = (submit, why) => {
    const d = $('passPanel'); let answer = null;
    $('passWhy').textContent = why === 2 ? 'That password didn’t work' : 'This PDF needs a password';
    $('pass').value = ''; $('unlock').onclick = () => { answer = $('pass').value; };
    d.addEventListener('close', () => { submit(answer === null ? new Error('cancelled') : answer); $('pass').value = ''; }, {once: true});
    d.showModal();
  };
  return task.promise;
}
async function raster(page, scale) {
  const v = page.getViewport({scale}), c = el('canvas'); c.width = Math.ceil(v.width); c.height = Math.ceil(v.height);
  const g = c.getContext('2d', {willReadFrequently: true});
  await page.render({canvasContext: g, viewport: v}).promise;
  return [c, g];
}

/* ---------- library ---------- */
const DOTS = '<svg viewBox="0 0 24 24"><path d="M5 12h.01M12 12h.01M19 12h.01" stroke-width="3"/></svg>';
let editing, sure = false;
const finished = b => b.pages > 1 && b.page >= b.pages - (b.pages > 3 ? 1 : 0);
const status = b => finished(b) ? 'Finished' : b.read || b.page > 1 ? `Page ${b.page} of ${b.pages}` : `Not started, ${b.pages} ${b.pages === 1 ? 'page' : 'pages'}`;
function meter(b) { const m = el('span', 'meter'), i = el('i'); i.style.width = (finished(b) ? 100 : b.read || b.page > 1 ? Math.max(3, b.page / b.pages * 100) : 0) + '%'; m.append(i); return m; }
function bookCard(b, under) {
  const li = el('li'), cover = el('button', 'cover'), img = el('img'), meta = el('div', 'meta'), d = el('div'), more = el('button');
  img.src = b.cover; img.alt = ''; cover.append(img); cover.setAttribute('aria-label', 'Read ' + b.title); cover.onclick = () => openBook(b);
  d.append(el('b', '', b.title), el('small', '', status(b)), meter(b));
  more.innerHTML = DOTS; more.setAttribute('aria-label', 'Edit ' + b.title); more.onclick = () => editBook(b);
  meta.append(d, more); li.append(cover, meta); if (under) li.append(under); return li;
}
function drawAll(all) {
  const now = all.find(b => b.read || b.page > 1);
  const q = all.length > 6 ? $('find').value.trim().toLowerCase() : '', list = all.filter(b => b.title.toLowerCase().includes(q));
  if (set.sort === 'title') list.sort((a, b) => a.title.localeCompare(b.title, undefined, {numeric: true}));
  $('empty').hidden = all.length > 0; $('add').hidden = $('tools').hidden = !all.length;
  $('find').hidden = all.length < 7; $('sort').hidden = all.length < 2; $('nomatch').hidden = !all.length || list.length > 0;
  $('total').textContent = all.length === 1 ? '1 PDF' : `All ${all.length} PDFs`;
  for (const b of $('sort').children) b.setAttribute('aria-pressed', b.dataset.v === set.sort);
  $('now').hidden = !now || !!q;
  if (now) {
    const cover = el('button', 'cover'), img = el('img'), d = el('div'), go = el('button', 'primary', finished(now) ? 'Open again' : 'Continue reading');
    img.src = now.cover; img.alt = ''; cover.append(img); cover.setAttribute('aria-label', 'Read ' + now.title); cover.onclick = go.onclick = () => openBook(now);
    d.append(el('h2', '', now.title), el('p', '', status(now)), meter(now), go); $('now').replaceChildren(cover, d);
  }
  drawOffers(all);
  $('shelf').replaceChildren(...list.map(b => bookCard(b)));
}
$('save').onclick = async () => { editing.title = $('name').value.trim() || editing.title; editing.areas = [...chosen]; editing.shelved = (editing.shelved || []).filter(id => chosen.has(id)); $('editPanel').close(); await saveBook(editing); drawShelf(); };
$('remove').onclick = async () => { if (!sure) { sure = true; $('remove').textContent = 'Tap again to remove'; return; } $('editPanel').close(); await removeBook(editing.id); drawShelf(); };

$('find').oninput = drawShelf;
for (const b of $('sort').children) b.onclick = () => { set.sort = b.dataset.v; persist(); drawShelf(); };

// One batch at a time; anything picked meanwhile waits its turn.
let queue = Promise.resolve(), waiting = 0;
function addFiles(files, extra, into) {
  files = [...files]; if (!files.length) return queue;
  waiting++; return queue = queue.then(() => addBatch(files, extra, into)).catch(e => { console.error(e); toast('Something went wrong adding that. Please try again.', 6000); }).finally(() => { waiting--; });
}
let failed = [];
async function addBatch(files, extra, into) { // into: {area, project} when added from inside one
  let last; const bad = failed;
  navigator.storage?.persist?.().catch(() => {});
  for (const f of files) {
    toast(`Adding ${f.name}…`, 0);
    const id = Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
    let doc;
    try {
      const buf = await f.arrayBuffer();
      await tx(['files'], 'readwrite', t => t.objectStore('files').put(buf, id));
      doc = await openPdf(buf);
      const page = await doc.getPage(1), w = page.getViewport({scale: 1}).width;
      const [c, g] = await raster(page, 440 / w);
      toPaper(g, c.width, c.height, tones('cream', 20), 45, 1.4);
      last = {id, title: f.name.replace(/\.pdf$/i, '').replace(/_+/g, ' ').trim() || 'Untitled', pages: doc.numPages, page: 1, marks: [], opened: Date.now(), cover: c.toDataURL('image/jpeg', .82), ...extra, ...(into && {areas: [into.area.id]})};
      await saveBook(last); if (into?.project) { into.project.books.push(id); await saveArea(into.area); }
    } catch (e) {
      console.error(e); last = null; await removeBook(id).catch(() => {});
      bad.push(e?.name === 'QuotaExceededError' ? `Not enough free space for ${f.name}.` : e?.name === 'InvalidPDFException' ? `${f.name} isn’t a readable PDF.` : `Couldn’t add ${f.name}.`);
    } finally { doc?.destroy(); }
  }
  await drawShelf();
  if (waiting > 1) return; // more to add: report and open only at the end
  failed = []; if (bad.length) toast(bad.join(' '), 6000); else $('toast').classList.remove('on');
  if (into) { if (last) toast('Added to ' + (into.project || into.area).name + '.'); return; }
  if (files.length === 1 && last && !bad.length && $('reader').hidden) openBook(last);
}
/* classics: public-domain books that ship with the app */
let classics = null; const fetching = new Set();
async function drawOffers(have) {
  try { classics ??= await (await fetch('classics/index.json')).json(); } catch { classics = null; }
  const left = (classics || []).filter(c => !have.some(b => b.classic === c.id)); $('classics').hidden = !left.length || !!$('find').value.trim();
  $('offers').replaceChildren(...left.map(c => {
    const li = el('li'), b = el('button'), img = el('img'), d = el('span');
    img.src = `classics/${c.id}.jpg`; img.alt = ''; img.loading = 'lazy'; img.width = 90; img.height = 120;
    d.append(el('b', '', c.title), el('small', '', c.author), el('span', '', c.why), el('small', '', `${c.pages.toLocaleString()} pages, ${c.mb} MB`));
    b.append(img, d); b.onclick = () => addClassic(c); li.append(b); return li;
  }));
}
async function getClassic(c) {
  const r = await fetch(`classics/${c.id}.pdf`); if (!r.ok) throw new Error(r.status);
  const read = r.body.getReader(), parts = []; let got = 0;
  for (let x; !(x = await read.read()).done;) { parts.push(x.value); got += x.value.length; toast(`Getting ${c.title}… ${Math.min(99, Math.round(got / c.bytes * 100))}%`, 0); }
  return new Blob(parts, {type: 'application/pdf'});
}
async function addClassic(c, into) {
  if (fetching.has(c.id)) return; fetching.add(c.id); toast(`Getting ${c.title}…`, 0);
  try { const f = await getClassic(c); if (f) await addFiles([new File([f], c.id + '.pdf', {type: 'application/pdf'})], {title: c.name, classic: c.id}, into); }
  catch (e) { console.error(e); toast('Couldn’t download it. Check your connection and try again.'); }
  finally { fetching.delete(c.id); }
}

let filesInto; // set when the picker was opened from inside an area
$('add').onclick = $('empty').onclick = () => { filesInto = undefined; $('file').click(); };
$('pickFile').onclick = () => { filesInto = picking; $('pickPanel').close(); $('file').click(); };
$('file').onchange = e => { addFiles(e.target.files, undefined, filesInto); e.target.value = ''; };
addEventListener('dragover', e => e.preventDefault());
addEventListener('drop', e => { e.preventDefault(); if ($('reader').hidden) addFiles(e.dataTransfer.files, undefined, inside()); });

/* ---------- areas of study ----------
   After the PARA method. An area is {id, name, about, at, projects}; a project is
   {id, name, about, steps: [{text, done}], books: [book ids], notes, archived}. A book lists
   the areas it belongs to in `areas`, and those where it's archived in `shelved`, so one book
   can sit in several areas and link them. */
const STARTERS = [
  ['Art and drawing', 'art', 'Seeing well, and putting it on paper.'], ['Nature and science', 'nature', 'How things work, by looking closely.'],
  ['Philosophy', 'mind', 'How to think, and how to live.'], ['History and power', 'power', 'How people rule, and are ruled.'],
  ['Poetry and story', 'story', 'Myths, poems and the people in them.']];
const SUITS = {art: ['leonardo', 'vasari'], nature: ['leonardo', 'darwin', 'candle'], mind: ['aurelius', 'plato', 'seneca', 'montaigne', 'emerson'], power: ['prince', 'vasari', 'plato', 'aurelius'], story: ['ovid', 'dante', 'montaigne']};
let areas = [], shelf = [], view = {at: 'home'}, drawn = 0, chosen = new Set(), picking;
const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
const areaOf = id => areas.find(a => a.id === id), many = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
const booksIn = (a, old = false) => shelf.filter(b => b.areas?.includes(a.id) && !!b.shelved?.includes(a.id) === old);
const button = (cls, text, run) => { const b = el('button', cls, text); b.type = 'button'; b.onclick = run; return b; };
const PLUS = '<svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg>', BACK = '<svg viewBox="0 0 24 24"><path d="m14 6-6 6 6 6"/></svg>', TICK = '<svg viewBox="0 0 24 24"><path d="m6 12.500 4 4 8-9"/></svg>';
const plus = (text, run) => { const b = button('plus', '', run); b.innerHTML = PLUS; b.append(text); return b; };
function inside() { const area = areaOf(view.area); return area && {area, project: area.projects.find(p => p.id === view.project)}; }
function go(v) { view = v; drawShelf().then(() => scrollTo(0, 0)); const p = $('place'); p.getAnimations?.().forEach(a => a.cancel()); if (!matchMedia('(prefers-reduced-motion:reduce)').matches) p.animate?.([{opacity: 0}, {opacity: 1}], {duration: 260, easing: 'ease-out'}); }

async function drawShelf() {
  const mine = ++drawn, [b, a] = await Promise.all([books(), loadAreas()]); if (mine !== drawn) return;
  shelf = b.sort((x, y) => y.opened - x.opened); areas = a;
  if (view.area && !areaOf(view.area)) view = {at: 'home'};
  if (view.project && !inside().project) view = {at: 'area', area: view.area};
  $('place').hidden = view.at === 'all'; $('all').hidden = view.at !== 'all';
  if (view.at === 'all') return drawAll(shelf);
  $('place').replaceChildren(...(view.project ? projectPage() : view.area ? areaPage() : homePage()));
}
const tall = t => { if (!t.isConnected) return; t.style.height = 'auto'; t.style.height = t.scrollHeight + 'px'; };
const title = (text, about) => { const d = el('div', 'head'); d.append(el('h1', '', text)); if (about) d.append(el('p', 'about', about)); return d; };
function topRow(text, run, edit, label) {
  const d = el('div', 'way'), b = button('up', '', run); b.innerHTML = BACK; b.append(el('span', '', text)); d.append(b);
  if (edit) { const m = button('', '', edit); m.innerHTML = DOTS; m.setAttribute('aria-label', label); d.append(m); } return d;
}
function homePage() {
  const out = [];
  if (!areas.length) {
    out.push(title('What are you studying?', 'Choose a few areas to begin. Each one keeps its own projects, resources and archive.'));
    const picks = new Set(), ul = el('ul', 'rows'), begin = button('primary', 'Begin', async () => { let at = Date.now(); for (const i of [...picks].sort()) await saveArea({id: newId() + i, name: STARTERS[i][0], kind: STARTERS[i][1], about: STARTERS[i][2], at: at++, projects: []}); go({at: 'home'}); }); begin.disabled = true;
    STARTERS.forEach(([name, , about], i) => { const li = el('li'), b = button('area pickable', '', () => { picks.has(i) ? picks.delete(i) : picks.add(i); b.setAttribute('aria-pressed', picks.has(i)); begin.disabled = !picks.size; }), d = el('span'), t = el('span', 'tick'); t.innerHTML = TICK; b.setAttribute('aria-pressed', false); d.append(el('b', '', name), el('small', '', about)); b.append(d, t); li.append(b); ul.append(li); });
    const foot = el('div', 'foot'); foot.append(begin, plus('Name my own', () => editThing('area'))); out.push(ul, foot);
  } else {
    out.push(title('Areas of study'));
    const ul = el('ul', 'rows');
    for (const a of areas) {
      const li = el('li'), b = button('area', '', () => go({at: 'area', area: a.id})), d = el('span'), its = booksIn(a), live = a.projects.filter(p => !p.archived).length;
      d.append(el('b', '', a.name), el('small', '', [live && many(live, 'project'), its.length && many(its.length, 'book')].filter(Boolean).join(', ') || 'Nothing here yet'));
      const sp = el('span', 'spines'); its.slice(0, 7).forEach((x, i) => { const m = el('img'); m.src = x.cover; m.alt = ''; m.style.height = [52, 46, 56, 49, 53, 45, 50][i] + 'px'; sp.append(m); });
      b.append(d, sp); li.append(b); ul.append(li);
    }
    out.push(ul); const foot = el('div', 'foot'); foot.append(plus('New area', () => editThing('area'))); out.push(foot);
  }
  const quiet = el('div', 'quietly'), now = shelf.find(b => b.read || b.page > 1), loose = shelf.filter(b => !b.areas?.some(areaOf)).length;
  if (now) { const b = button('resume', '', () => openBook(now)), m = el('img'), d = el('span'); m.src = now.cover; m.alt = ''; d.append(el('small', '', 'Continue reading'), el('b', '', now.title), el('small', '', status(now))); b.append(m, d); quiet.append(b); }
  const every = button('every', '', () => go({at: 'all'})); every.append(el('b', '', 'All books'), el('small', '', !shelf.length ? 'Add a PDF or a free classic' : many(shelf.length, 'book') + (areas.length && loose ? `, ${loose} not in an area yet` : ''))); quiet.append(every);
  out.push(quiet); return out;
}
function areaPage() {
  const a = areaOf(view.area), live = a.projects.filter(p => !p.archived), oldP = a.projects.filter(p => p.archived), its = booksIn(a), oldB = booksIn(a, true);
  const tab = view.tab || (live.length || !its.length ? 'projects' : 'resources'), seg = el('div', 'seg tabs'); seg.setAttribute('role', 'group');
  for (const [k, name, n] of [['projects', 'Projects', live.length], ['resources', 'Resources', its.length], ['archive', 'Archive', oldP.length + oldB.length]]) { const b = button('', n ? `${name}  ${n}` : name, () => go({at: 'area', area: a.id, tab: k})); b.setAttribute('aria-pressed', k === tab); seg.append(b); }
  const out = [topRow('Areas', () => go({at: 'home'}), () => editThing('area', a), 'Edit area'), title(a.name, a.about), seg], foot = el('div', 'foot');
  if (tab === 'projects') {
    if (live.length) out.push(projectRows(a, live)); else out.push(el('p', 'none', 'A project is one thing you want to understand or make. Give it a name, then break it down into small steps.'));
    foot.append(plus('New project', () => editThing('project', null, a))); out.push(foot);
  } else if (tab === 'resources') {
    if (its.length) { const ul = el('ul', 'books'); ul.append(...its.map(b => bookCard(b, alsoIn(b, a)))); out.push(ul); } else out.push(el('p', 'none', 'The books for this area live here. A book can belong to more than one area.'));
    foot.append(plus('Add books', () => openPicker({area: a}))); out.push(foot);
  } else {
    if (!oldP.length && !oldB.length) out.push(el('p', 'none', 'Finished projects and books you’re done with for now rest here. You can bring them back any time.'));
    if (oldP.length) out.push(projectRows(a, oldP));
    if (oldB.length) { const ul = el('ul', 'books'); ul.append(...oldB.map(b => bookCard(b, button('link', 'Bring back', async () => { b.shelved = b.shelved.filter(id => id !== a.id); await saveBook(b); drawShelf(); })))); out.push(ul); }
  }
  if (tab !== 'archive') { // the areas this one touches, through the books they share
    const near = areas.filter(x => x !== a).map(x => [x, its.filter(b => b.areas.includes(x.id))]).filter(([, l]) => l.length);
    if (near.length) { const d = el('section', 'near'); d.append(el('h2', '', 'Connected areas')); for (const [x, l] of near) { const b = button('', '', () => go({at: 'area', area: x.id, tab: 'resources'})); b.append(el('b', '', x.name), el('small', '', 'Through ' + (l.length > 2 ? `${l[0].title} and ${l.length - 1} more` : l.map(q => q.title).join(' and ')))); d.append(b); } out.push(d); }
  }
  return out;
}
function alsoIn(b, a) { const l = areas.filter(x => x !== a && b.areas.includes(x.id)); if (!l.length) return null; const d = el('span', 'also'); for (const x of l) d.append(button('link', 'Also in ' + x.name, () => go({at: 'area', area: x.id, tab: 'resources'}))); return d; }
function projectRows(a, list) {
  const ul = el('ul', 'rows small');
  for (const p of list) { const li = el('li'), b = button('area', '', () => go({at: 'project', area: a.id, project: p.id})), d = el('span'), n = p.steps.filter(x => x.done).length, next = p.steps.find(x => !x.done); d.append(el('b', '', p.name), el('small', '', p.archived ? 'Archived' : next ? 'Next: ' + next.text : p.steps.length ? 'All steps done' : p.about || 'No steps yet')); b.append(d); if (p.steps.length) b.append(el('small', 'tally', `${n} of ${p.steps.length}`)); li.append(b); ul.append(li); }
  return ul;
}
function projectPage() {
  const {area: a, project: p} = inside(), keep = () => saveArea(a), out = [topRow(a.name, () => go({at: 'area', area: a.id, tab: p.archived ? 'archive' : 'projects'}), () => editThing('project', p, a), 'Edit project'), title(p.name, p.about)];
  const steps = el('section'), ul = el('ul', 'steps'); steps.append(el('h2', '', 'Break it down'));
  const row = x => {
    const li = el('li'), t = button('tick', '', () => { x.done = !x.done; t.setAttribute('aria-pressed', x.done); li.classList.toggle('done', x.done); keep(); }), i = el('textarea'); i.rows = 1; t.innerHTML = TICK; t.setAttribute('aria-pressed', !!x.done); t.setAttribute('aria-label', 'Done: ' + x.text); li.classList.toggle('done', !!x.done);
    i.value = x.text; i.setAttribute('aria-label', 'Step'); i.onchange = () => { x.text = i.value.trim(); if (!x.text) { p.steps = p.steps.filter(q => q !== x); li.remove(); } keep(); }; i.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); i.blur(); } }; i.oninput = () => tall(i); requestAnimationFrame(() => tall(i)); li.append(t, i); return li;
  };
  ul.append(...p.steps.map(row));
  const form = el('form', 'step'), inp = el('input'), sign = el('span'); sign.innerHTML = PLUS; inp.placeholder = 'Add a step or a question'; inp.setAttribute('aria-label', inp.placeholder); inp.enterKeyHint = 'done';
  const add = () => { const text = inp.value.trim(); if (!text) return; const x = {text, done: false}; p.steps.push(x); inp.value = ''; ul.append(row(x)); keep(); }; form.onsubmit = e => { e.preventDefault(); add(); }; inp.onblur = add;
  form.append(sign, inp); steps.append(ul, form); out.push(steps);
  const bs = el('section'), its = p.books.map(id => shelf.find(b => b.id === id)).filter(Boolean); bs.append(el('h2', '', 'Books for this project'));
  if (its.length) { const l = el('ul', 'books'); l.append(...its.map(b => bookCard(b))); bs.append(l); }
  bs.append(plus('Choose books', () => openPicker({area: a, project: p}))); out.push(bs);
  const ns = el('section'), ta = el('textarea'); ta.rows = 6; ta.value = p.notes || ''; ta.placeholder = 'What are you finding out?'; ta.setAttribute('aria-label', 'Project notes'); const grow = () => { ta.style.height = 'auto'; ta.style.height = Math.max(150, ta.scrollHeight + 2) + 'px'; }; ta.oninput = () => { p.notes = ta.value; keep(); grow(); }; ns.append(el('h2', '', 'Notes'), ta); out.push(ns); requestAnimationFrame(() => { if (ta.isConnected) grow(); });
  const foot = el('div', 'foot'); foot.append(button('plus', p.archived ? 'Bring back from archive' : 'Move to archive', () => { p.archived = !p.archived; keep().then(() => { go({at: 'area', area: a.id, tab: 'projects'}); toast(p.archived ? 'Moved to the archive.' : 'Back in your projects.'); }); })); out.push(foot);
  return out;
}

/* naming an area or project */
function editThing(kind, x, a) {
  const area = kind === 'area'; let sure = false;
  $('thingWhat').textContent = (x ? 'Edit ' : 'New ') + kind; $('thingName').value = x?.name || ''; $('thingAbout').value = x?.about || '';
  $('thingAsk').textContent = area ? 'What is it about?' : 'What do you want to understand?'; $('thingSave').textContent = x ? 'Save' : 'Create';
  const del = $('thingDel'); del.textContent = 'Delete ' + kind; del.style.visibility = x ? '' : 'hidden';
  const left = area && !x ? STARTERS.filter(([n]) => !areas.some(q => q.name === n)) : []; $('ideas').hidden = !left.length || !areas.length;
  $('ideas').replaceChildren(...left.map(([n, , about]) => button('', n, () => { $('thingName').value = n; $('thingAbout').value = about; })));
  del.onclick = async () => {
    if (!sure) { sure = true; del.textContent = area && x.projects.length ? `Delete with ${many(x.projects.length, 'project')}? Tap again` : 'Tap again to delete'; return; }
    $('thingPanel').close();
    if (area) { await tx(['areas'], 'readwrite', t => t.objectStore('areas').delete(x.id)); for (const b of shelf) if (b.areas?.includes(x.id)) { b.areas = b.areas.filter(i => i !== x.id); b.shelved = b.shelved?.filter(i => i !== x.id); await saveBook(b); } go({at: 'home'}); }
    else { a.projects = a.projects.filter(p => p !== x); await saveArea(a); go({at: 'area', area: a.id, tab: 'projects'}); }
  };
  $('thingForm').onsubmit = async e => {
    e.preventDefault(); const name = $('thingName').value.trim(), about = $('thingAbout').value.trim(); if (!name) { $('thingName').focus(); return; } $('thingPanel').close();
    if (x) { Object.assign(x, {name, about}); await saveArea(area ? x : a); return drawShelf(); }
    const id = newId();
    if (area) { await saveArea({id, name, about, kind: STARTERS.find(([n]) => n === name)?.[1], at: Date.now(), projects: []}); go({at: 'area', area: id}); }
    else { a.projects.push({id, name, about, steps: [], books: [], notes: '', at: Date.now()}); await saveArea(a); go({at: 'project', area: a.id, project: id}); }
  };
  $('thingPanel').showModal(); if (!x) $('thingName').focus();
}

/* choosing books for an area or project */
async function openPicker(into) {
  picking = into; const {area: a, project: p} = into, has = b => p ? p.books.includes(b.id) : b.areas?.includes(a.id);
  $('pickWhat').textContent = 'Books for ' + (p || a).name;
  const line = (src, name, small, on, run) => { const li = el('li'), b = button('', '', () => run(b)), m = el('img'), d = el('span'), t = el('span', 'tick'); m.src = src; m.alt = ''; m.loading = 'lazy'; t.innerHTML = on === null ? PLUS : TICK; if (on !== null) b.setAttribute('aria-pressed', !!on); d.append(el('b', '', name), el('small', '', small)); b.append(m, d, t); li.append(b); return li; };
  const mine = p ? [...shelf].sort((x, y) => !!y.areas?.includes(a.id) - !!x.areas?.includes(a.id)) : shelf;
  $('pickMine').replaceChildren(...mine.map(b => line(b.cover, b.title, (b.areas || []).map(areaOf).filter(Boolean).map(x => x.name).join(', ') || 'Not in an area yet', has(b), async t => {
    const on = !has(b); t.setAttribute('aria-pressed', on);
    if (p) { p.books = on ? [...p.books, b.id] : p.books.filter(i => i !== b.id); await saveArea(a); }
    if (!p || on) { b.areas = on ? [...new Set([...(b.areas || []), a.id])] : b.areas.filter(i => i !== a.id); b.shelved = b.shelved?.filter(i => i !== a.id); await saveBook(b); }
    drawShelf();
  })));
  $('pickMine').hidden = !mine.length;
  try { classics ??= await (await fetch('classics/index.json')).json(); } catch {}
  const suits = SUITS[a.kind] || [], left = (classics || []).filter(c => !shelf.some(b => b.classic === c.id)).sort((x, y) => suits.includes(y.id) - suits.includes(x.id));
  $('pickFreeHead').hidden = !left.length; $('pickFree').replaceChildren(...left.map(c => line(`classics/${c.id}.jpg`, c.title, c.author + (suits.includes(c.id) ? ', suits this area' : ''), null, () => { $('pickPanel').close(); addClassic(c, into); })));
  $('pickPanel').showModal(); $('pickPanel').scrollTop = 0;
}

/* one book: its title, areas and archive */
function editBook(b) {
  editing = b; $('name').value = b.title; sure = false; $('remove').textContent = 'Remove from iPad'; chosen = new Set((b.areas || []).filter(areaOf));
  $('inAreas').hidden = !areas.length; $('areaPicks').replaceChildren(...areas.map(a => { const t = button('', a.name, () => { chosen.has(a.id) ? chosen.delete(a.id) : chosen.add(a.id); t.setAttribute('aria-pressed', chosen.has(a.id)); }); t.setAttribute('aria-pressed', chosen.has(a.id)); return t; }));
  const a = !view.project && areaOf(view.area), old = a && b.shelved?.includes(a.id), k = $('shelve'); k.hidden = !a || !b.areas?.includes(a.id); if (a) k.textContent = old ? 'Bring back from the archive' : `Archive in ${a.name}`;
  k.onclick = async () => { b.shelved = old ? b.shelved.filter(i => i !== a.id) : [...(b.shelved || []), a.id]; $('editPanel').close(); await saveBook(b); drawShelf(); };
  $('editPanel').showModal();
}
$('allBack').onclick = () => go({at: 'home'});

/* ---------- reader ---------- */
let doc, book, two = false, s = 0, slot = {w: 1, h: 1}, natural = {w: 1, h: 1}, crop = null, gen = 0;
let sheets = new Map(), z = {k: 1, x: 0, y: 0}, flip = null, animating = false, painting = null, session = 0;
const reader = $('reader'), stage = $('stage'), B = $('book');
const dpr = () => Math.min(devicePixelRatio || 1, 2.5);

const spreads = () => two ? (doc.numPages >> 1) + 1 : doc.numPages;
const pagesOf = i => i < 0 || i >= spreads() ? null : !two ? [i + 1] : [i ? 2 * i : 0, 2 * i + 1].map(n => n && n <= doc.numPages ? n : 0);
const spreadOf = p => two ? p >> 1 : p - 1;

async function openBook(b) {
  const mine = ++session; toast('Opening…', 0);
  let d;
  try {
    const data = await loadFile(b.id); if (!data) throw new Error('missing');
    d = await openPdf(data);
    const mid = (await d.getPage(Math.ceil((d.numPages + 1) / 2))).getViewport({scale: 1});
    if (mine !== session) return d.destroy();
    natural = {w: mid.width, h: mid.height};
  } catch (e) { console.error(e); d?.destroy(); if (mine === session) toast('Couldn’t open this PDF.'); return; }
  doc = d; book = b; crop = null; b.opened = Date.now(); b.read = true; saveBook(b);
  $('title').textContent = b.title; const from = inside()?.area.name || 'Library'; $('back').textContent = from; $('leave').lastChild.textContent = from; $('scrub').max = doc.numPages;
  $('library').hidden = true; reader.hidden = false; reader.classList.remove('quiet');
  applyLight(); if (set.trim) await findCrop();
  if (mine !== session) return;
  layout(); $('toast').classList.remove('on'); fillOutline(mine); awake();
  setTimeout(() => { if (mine === session && !document.querySelector('dialog[open]')) reader.classList.add('quiet'); }, 2600);
}
function closeBook() {
  closePad(); setMarking(false); history.length = future.length = 0; hidePop(); $('toast').classList.remove('on');
  session++; painting?.cancel?.(); clearFlip(); for (const x of sheets.values()) drop(x); sheets.clear(); B.replaceChildren();
  doc?.destroy(); doc = null; lock?.release().catch(() => {}); lock = null;
  reader.hidden = true; $('library').hidden = false; applyLight(); drawShelf();
}
function drop(x) { const c = x.el.querySelector('canvas'); if (c) c.width = c.height = 0; x.el.remove(); }

/* margins: ink bounds in PDF units */
async function inkBox(n) {
  const page = await doc.getPage(n), v = page.getViewport({scale: 1}), k = 300 / Math.max(v.width, v.height);
  const [c, g] = await raster(page, k), {width: W, height: H} = c, d = g.getImageData(0, 0, W, H).data;
  let x0 = W, y0 = H, x1 = -1, y1 = -1;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const i = (y * W + x) * 4; if (d[i] + d[i + 1] + d[i + 2] < 690) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; } }
  c.width = 0; if (x1 < 0) return null;
  const pad = v.width * .035, l = Math.max(0, x0 / k - pad), t = Math.max(0, y0 / k - pad);
  return {x: l, y: t, w: Math.min(v.width, (x1 + 1) / k + pad) - l, h: Math.min(v.height, (y1 + 1) / k + pad) - t};
}
const union = (a, b) => { if (!a || !b) return a || b; const x = Math.min(a.x, b.x), y = Math.min(a.y, b.y); return {x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y}; };
async function findCrop() {
  const N = doc.numPages, picks = new Set(); for (let i = 1; i <= 7; i++) picks.add(clamp(Math.round(N * i / 8), 1, N));
  let box = null;
  for (const n of picks) { if (!doc) return; try { box = union(box, await inkBox(n)); } catch {} }
  crop = box;
}

/* layout */
function layout() {
  if (!doc) return;
  clearFlip();
  const W = stage.clientWidth, H = stage.clientHeight, a = crop && set.trim ? crop.w / crop.h : natural.w / natural.h;
  two = set.layout === 'two' || (set.layout === 'auto' && W > H * 1.1 && a < 1 && doc.numPages > 1);
  const m = Math.min(W, H) * .018 + 6, cs = getComputedStyle(document.documentElement), top = (parseFloat(cs.getPropertyValue('--stpx')) || 0) + 38; // room for the Library button
  const h = Math.min(H - m - top, (W - 2 * m - 8) / (two ? 2 : 1) / a);
  slot = {w: Math.round(h * a), h: Math.round(h)};
  const bw = slot.w * (two ? 2 : 1);
  Object.assign(B.style, {width: bw + 'px', height: slot.h + 'px', left: Math.round((W - bw) / 2) + 'px', top: Math.round(top + (H - top - m - slot.h) / 2) + 'px'});
  s = clamp(spreadOf(book.page), 0, spreads() - 1);
  gen++; resetZoom(); rest();
}
function sheet(n) {
  let x = sheets.get(n);
  if (!x) { x = {n, key: '', el: el('div', 'sheet')}; sheets.set(n, x); }
  return x.el;
}
function holder(cls, side, n) { const d = el('div', cls + ' ' + side); if (n) d.append(sheet(n)); d.append(el('div', 'shade')); return d; }
function base(left, right) { // for one-page layout only `right` is used
  const out = [], put = (side, n, x) => { if (!n) return; const d = holder('slot', side, n); d.style.left = x + 'px'; d.style.width = slot.w + 'px'; out.push(d); };
  if (two) { put('L', left, 0); put('R', right, slot.w); } else put('S', right, 0);
  return out;
}
function edges(i) { // the thickness of the pages on each side
  const f = i / Math.max(1, spreads() - 1), T = Math.min(9, 2 + doc.numPages / 30), out = [];
  const e = (w, x) => { w = Math.round(w); if (w < 1) return; const d = el('div', 'edge'); d.style.width = w + 'px'; d.style.left = (x < 0 ? -w : x) + 'px'; out.push(d); };
  if (two && i > 0) e(T * f, -1);
  if (!two || i < spreads() - 1 || pagesOf(i)[1]) e(T * (1 - f), slot.w * (two ? 2 : 1));
  return out;
}
const split = p => !p ? [0, 0] : two ? p : [0, p[0]];
function rest() {
  hidePop(); drawKit();
  const [l, r] = split(pagesOf(s));
  B.replaceChildren(...edges(s), ...base(l, r));
  const first = pagesOf(s).find(Boolean); 
  if (spreadOf(book.page) !== s) { book.page = first; saveBook(book); }
  $('scrub').value = book.page; label(book.page); drawMark(); pump();
}
function label(p) { const q = pagesOf(spreadOf(p)).filter(Boolean); $('count').textContent = `${q.join('–')} of ${doc.numPages}`; $('scrub').setAttribute('aria-valuetext', $('count').textContent); }

/* painting: visible pages first, then neighbours */
const quality = vis => { const q = dpr() * (vis ? z.k : 1); return Math.min(q, Math.sqrt(14e6 / (slot.w * slot.h))); };
function wanted() {
  const out = [];
  for (const [i, vis] of [[s, true], [s + 1, false], [s - 1, false]]) for (const n of pagesOf(i) || []) if (n) out.push([n, quality(vis)]);
  return out;
}
const keyOf = q => gen + '|' + q.toFixed(2);
let pumping = false;
async function pump() {
  if (painting && !wanted().some(([n, q]) => n === painting.n && keyOf(q) === painting.key)) painting.cancel();
  if (pumping) return; pumping = true;
  try {
    while (doc && !flip && !animating) {
      const list = wanted(), keep = new Set(list.map(x => x[0]));
      for (const [n, x] of sheets) if (!keep.has(n)) { drop(x); sheets.delete(n); }
      const job = list.find(([n, q]) => { sheet(n); return sheets.get(n).key !== keyOf(q); });
      if (!job) break;
      await paint(sheets.get(job[0]), job[1]);
    }
  } finally { pumping = false; }
}
async function paint(x, q) {
  const key = keyOf(q), W = Math.round(slot.w * q), H = Math.round(slot.h * q), d = doc;
  let task, dead = false; const me = painting = {n: x.n, key, cancel() { dead = true; task?.cancel(); }};
  const c = el('canvas');
  try {
    const page = await d.getPage(x.n), v1 = page.getViewport({scale: 1});
    let box = {x: 0, y: 0, w: v1.width, h: v1.height};
    if (set.trim && crop) box = union(crop, x.ink ??= await inkBox(x.n) || crop); // never cut anything off
    if (dead) return;
    const k = Math.min(W / box.w, H / box.h);
    c.width = W; c.height = H;
    const g = c.getContext('2d', {alpha: false});
    task = page.render({canvasContext: g, background: '#fff', viewport: page.getViewport({scale: k, offsetX: (W - box.w * k) / 2 - box.x * k, offsetY: (H - box.h * k) / 2 - box.y * k})});
    await task.promise;
    if (dead) return;
    toPaper(g, W, H, tones(), set.grain, q);
    const old = x.el.querySelector('canvas'); x.map = {k: k / q, x: ((W - box.w * k) / 2 - box.x * k) / q, y: ((H - box.h * k) / 2 - box.y * k) / q};
    x.el.replaceChildren(c, x.layer ??= el('div', 'marks'), x.svg ??= inkSvg()); drawMarks(x); placeInk(x); if (old) old.width = old.height = 0;
    x.key = key; page.cleanup();
  } catch (e) {
    if (!dead && doc === d) { console.error(e); x.key = key; toast(`Page ${x.n} couldn’t be drawn.`); }
  } finally { if (x.key !== key) c.width = c.height = 0; if (painting === me) painting = null; }
}

/* page turning */
function startFlip(dir) {
  hidePop();
  const to = pagesOf(s + dir); if (!to) return false;
  const [cl, cr] = split(pagesOf(s)), [tl, tr] = split(to), fwd = dir > 0;
  const leaf = el('div', 'leaf'); leaf.style.width = slot.w + 'px'; leaf.style.left = (two ? slot.w : 0) + 'px';
  const front = holder('face f', two ? 'R' : 'S', fwd ? cr : tr), back = holder('face b', two ? 'L' : 'S', two ? (fwd ? tl : cl) : 0);
  const folds = [front, back].map(f => { const d = el('div', 'fold'); f.append(d); return d; });
  leaf.append(front, back);
  const under = two ? (fwd ? base(cl, tr) : base(tl, cr)) : base(0, fwd ? tr : cr);
  B.replaceChildren(...edges(s), ...under, leaf);
  flip = {dir, leaf, folds, p: 0}; setFlip(0); return true;
}
function setFlip(p) {
  flip.p = p; const a = flip.dir > 0 ? p : 1 - p; // a: 0 flat right, 1 flat left
  flip.leaf.style.transform = `rotateY(${-180 * a}deg)`;
  const sh = Math.sin(a * Math.PI) * .28; flip.folds.forEach(f => f.style.opacity = sh);
}
function clearFlip() { flip = null; animating = false; }
function endFlip(go) {
  const f = flip, from = f.p, to = go ? 1 : 0, t0 = performance.now(), ms = matchMedia('(prefers-reduced-motion:reduce)').matches ? 0 : 140 + 380 * Math.abs(to - from);
  animating = true;
  const step = now => {
    if (flip !== f) return;
    const t = ms ? clamp((now - t0) / ms, 0, 1) : 1; setFlip(from + (to - from) * (1 - (1 - t) ** 3));
    if (t < 1) return requestAnimationFrame(step);
    if (go) s += f.dir; clearFlip(); rest();
  };
  requestAnimationFrame(step);
}
function turn(dir) {
  if (animating) { const go = flip.dir; clearFlip(); s += go; rest(); } // quick taps finish the last turn at once
  if (z.k > 1) { if (!pagesOf(s + dir)) return; s += dir; z.y = 0; z.x = two ? 0 : z.x; place(); rest(); return; }
  if (startFlip(dir)) endFlip(true); else toast(dir > 0 ? 'That’s the last page.' : 'This is the first page.', 1500);
}
function goTo(p) { clearFlip(); book.page = clamp(p, 1, doc.numPages); s = spreadOf(book.page); saveBook(book); rest(); }

/* zoom */
function place() {
  const W = stage.clientWidth, H = stage.clientHeight; z.x = clamp(z.x, W - W * z.k, 0); z.y = clamp(z.y, H - H * z.k, 0);
  $('zoom').style.transform = z.k === 1 ? '' : `translate(${z.x}px,${z.y}px) scale(${z.k})`;
}
function resetZoom() { z = {k: 1, x: 0, y: 0}; place(); }
function zoomTo(k, cx, cy) { k = clamp(k, 1, 5); z.x = cx - (cx - z.x) * k / z.k; z.y = cy - (cy - z.y) * k / z.k; z.k = k; place(); }

/* touch */
const pts = new Map(); let g0 = null, tapTimer = 0, lastTap = 0;
stage.addEventListener('pointerdown', e => {
  if (e.button) return;
  if (e.pointerType === 'touch' && g0?.pen) return; // a resting palm while the Pencil is down
  if (e.pointerType === 'touch' && performance.now() - penAt < 350) return; // or just after it lifts
  if (e.pointerType === 'pen') { pts.clear(); clearTimeout(g0?.hold); cancelSel(g0); cancelInk(g0); if (flip && !animating) { clearFlip(); rest(); } sawPencil(); }
  try { stage.setPointerCapture(e.pointerId); } catch {} pts.set(e.pointerId, {x: e.clientX, y: e.clientY});
  if (pts.size === 1) g0 = {x: e.clientX, y: e.clientY, zx: z.x, zy: z.y, t: performance.now(), moved: false, v: 0, lx: e.clientX, lt: performance.now(), pen: e.pointerType === 'pen', ink: marking && set.tool === 'text' && draws(e), popped: hidePop()};
  if (pts.size === 1 && marking && set.tool !== 'text' && draws(e) && !animating) { const x = sheetAt(e.clientX, e.clientY); if (x?.strokes) { startInk(g0, surfaceOf(x), e); armRing(g0, e); return; } }
  if (pts.size === 1 && g0.pen && marking && !animating) armRing(g0, e);
  else if (pts.size === 1) { const g = g0; if (!animating) g.hold = setTimeout(() => { if (g0 === g && !g.moved && pts.size === 1) { beginSel(g); g.held = !!g.sel; } }, 380); }
  else if (pts.size === 2) {
    clearTimeout(g0?.hold); cancelSel(g0); cancelInk(g0);
    if (flip && !animating) { clearFlip(); rest(); }
    const [a, b] = [...pts.values()]; g0 = {pinch: true, d: Math.hypot(a.x - b.x, a.y - b.y) || 1, cx: (a.x + b.x) / 2, cy: (a.y + b.y) / 2, k: z.k};
  }
});
stage.addEventListener('pointermove', e => {
  if (!pts.has(e.pointerId) || !g0) return;
  pts.set(e.pointerId, {x: e.clientX, y: e.clientY});
  if (g0.pinch) {
    if (pts.size < 2 || animating) return;
    const [a, b] = [...pts.values()], cx = (a.x + b.x) / 2, cy = (a.y + b.y) / 2;
    zoomTo(g0.k * Math.hypot(a.x - b.x, a.y - b.y) / g0.d, cx, cy); z.x += cx - g0.cx; z.y += cy - g0.cy; g0.cx = cx; g0.cy = cy; place(); return;
  }
  if (ringMove(g0, e)) return;
  if (g0.st) { moveInk(g0, e); return; }
  const dx = e.clientX - g0.x, dy = e.clientY - g0.y, now = performance.now();
  if (now > g0.lt) g0.v = (e.clientX - g0.lx) / (now - g0.lt); g0.lx = e.clientX; g0.lt = now;
  if (!g0.moved && Math.hypot(dx, dy) > 9) { g0.moved = true; clearTimeout(g0.hold); if (!g0.sel && g0.ink && !animating) beginSel(g0); if (!g0.sel && z.k === 1 && !animating && Math.abs(dx) > Math.abs(dy)) g0.drag = startFlip(dx < 0 ? 1 : -1); }
  if (!g0.moved) return;
  if (g0.sel) { moveSel(g0.sel, e.clientX, e.clientY); return; }
  if (z.k > 1) { z.x = g0.zx + dx; z.y = g0.zy + dy; place(); }
  else if (g0.drag && flip && !animating) setFlip(clamp(-dx * flip.dir / (slot.w * (two ? 1.7 : 1.05)), 0, 1));
});
function up(e) {
  if (e.pointerType === 'pen') penAt = performance.now();
  if (!pts.delete(e.pointerId) || !g0) return;
  const g = g0;
  if (g.pinch) { if (pts.size === 0) { g0 = null; if (z.k < 1.08) resetZoom(); pump(); } return; }
  g0 = null; clearTimeout(g.hold); if (ringUp(g, e)) return;
  if (g.st) { e.type === 'pointerup' ? endInk(g) : cancelInk(g); return; }
  if (g.sel) { if (e.type === 'pointerup') endSel(g.sel); else cancelSel(g); return; }
  if (g.drag) { if (flip && !animating) { const v = -g.v * flip.dir; endFlip(e.type === 'pointerup' && (v > .3 || (flip.p > .4 && v > -.3))); } return; }
  if (g.moved || e.type !== 'pointerup' || performance.now() - g.t > 500) return;
  if (tapMark(e.clientX, e.clientY) || g.popped) return;
  const x = e.clientX / stage.clientWidth;
  if (x < .22) return turn(-1);
  if (x > .78) return turn(1);
  const now = performance.now();
  if (now - lastTap < 300) { clearTimeout(tapTimer); lastTap = 0; if (z.k > 1) resetZoom(); else zoomTo(2, e.clientX, e.clientY); pump(); }
  else { lastTap = now; tapTimer = setTimeout(() => reader.classList.toggle('quiet'), 290); }
}
stage.addEventListener('pointerup', up); stage.addEventListener('pointercancel', up);
document.addEventListener('gesturestart', e => e.preventDefault());
stage.addEventListener('touchmove', e => e.preventDefault(), {passive: false});
stage.addEventListener('wheel', e => { if (z.k > 1) { e.preventDefault(); z.x -= e.deltaX; z.y -= e.deltaY; place(); } }, {passive: false});
addEventListener('keydown', e => {
  if (!doc || document.querySelector('dialog[open]') || e.target.matches?.('input,textarea')) return;
  if (['ArrowRight', 'PageDown'].includes(e.key) || (e.key === ' ' && e.target.tagName !== 'BUTTON')) { e.preventDefault(); turn(1); }
  else if (['ArrowLeft', 'PageUp'].includes(e.key)) turn(-1);
  else if (e.key === 'Escape') closeBook();
});
let sizeTimer, lastSize = '';
new ResizeObserver(() => { const k = stage.clientWidth + 'x' + stage.clientHeight; if (!doc || k === lastSize || !stage.clientWidth) return; lastSize = k; clearTimeout(sizeTimer); sizeTimer = setTimeout(layout, 80); }).observe(stage);

/* ---------- highlights and notes ----------
   A note is {id, page, color, text, rects, note, at}. Rects are in PDF page units, so they
   stay put whatever the zoom, trim or layout. A note on a whole page has no rects. */
const INKS = [['Yellow', '#f2c230'], ['Green', '#6fae5a'], ['Blue', '#4f9ccc'], ['Pink', '#dd6f8f']];
const notesOf = n => (book.notes || []).filter(h => h.page === n);
const sorted = () => [...(book.notes || [])].sort((a, b) => a.page - b.page || (a.rects[0]?.y ?? -1) - (b.rects[0]?.y ?? -1));
let marking = false, picked = null, penAt = -1e9;
function setMarking(v) {
  marking = v; hidePop(); closeRing(); drawKit(); if (v) reader.classList.add('quiet');
  for (const b of document.querySelectorAll('.pen')) b.setAttribute('aria-pressed', v);
  $('pen').lastChild.textContent = v ? 'Done' : 'Mark up';
}
$('pen').onclick = $('pen2').onclick = () => setMarking(!marking);

/* ---------- handwriting ----------
   A stroke is {c: colour, w: width, m: marker?, p: [x, y, pressure, ...]} in PDF page units. */
// Colours are a number (a preset, which lightens itself on Night paper) or a '#hex' the reader picked.
const HUES = [['Black', '#1c1b1a'], ['Blue', '#1d4f91'], ['Red', '#b5342b'], ['Green', '#2c6b43'], ['Purple', '#64408f'], ['Orange', '#c2611a'], ['Teal', '#1b7480'], ['Brown', '#6b4326']];
const MARKS = [...INKS, ['Orange', '#f0953a'], ['Purple', '#a987dd'], ['Turquoise', '#45b8ac'], ['Grey', '#8f8d86']];
const hex = st => typeof st.c === 'string' ? st.c : ((st.m ? MARKS : HUES)[st.c] || HUES[0])[1];
const WIDTHS = {pen: [.8, 1.5, 2.6, 4.2, 7], marker: [6, 10, 15, 22, 32]}, PAD = {w: 600, h: 800};
const NS = 'http://www.w3.org/2000/svg', svgEl = t => document.createElementNS(NS, t);
const inkSvg = () => { const s = svgEl('svg'); s.setAttribute('class', 'ink'); s.setAttribute('preserveAspectRatio', 'none'); return s; };
const half = v => Math.round(v * 20) / 20;
function outline(st, map = (x, y) => [x, y], last = true) {
  const pt = []; for (let i = 0; i < st.p.length; i += 3) pt.push([st.p[i], st.p[i + 1], st.p[i + 2]]);
  const o = getStroke(pt, {size: st.w, thinning: st.m ? 0 : .55, smoothing: .5, streamline: .35, simulatePressure: !!st.f, last}).map(([x, y]) => map(x, y));
  if (o.length < 3) return '';
  const n = v => v.toFixed(2); let d = `M${n(o[0][0])} ${n(o[0][1])}Q`;
  o.forEach(([x, y], i) => { const [a, b] = o[(i + 1) % o.length]; d += `${n(x)} ${n(y)} ${n((x + a) / 2)} ${n((y + b) / 2)} `; });
  return d + 'Z';
}
function pathOf(st) { const p = svgEl('path'); p.setAttribute('d', outline(st)); p.setAttribute('class', st.m ? 'mk' : 'pn'); p.style.fill = st.m || typeof st.c === 'string' ? hex(st) : `var(--h${st.c})`; return p; }
const drawInk = s => s.svg.replaceChildren(...s.strokes.map(pathOf));
function placeInk(x) {
  const {k, x: ox, y: oy} = x.map; x.svg.setAttribute('viewBox', `${-ox / k} ${-oy / k} ${slot.w / k} ${slot.h / k}`);
  if (!x.strokes && !x.loading) { x.loading = true; loadInk(book.id + '/' + x.n).then(v => { x.strokes = v; drawInk(x); }).catch(console.error); }
}
// A surface is anything you can write on: a page of the book, or a blank note.
function surfaceOf(x) {
  const b = book;
  return {key: b.id + '/' + x.n, get strokes() { return x.strokes; }, set strokes(v) { x.strokes = v; }, svg: x.svg, at: (cx, cy) => toPage(x, cx, cy),
    saved() { const on = x.strokes.length > 0, l = b.inked || []; if (on !== l.includes(x.n)) { b.inked = on ? [...l, x.n] : l.filter(n => n !== x.n); saveBook(b); } }};
}
const draws = e => e.pointerType === 'pen' || set.finger || !set.pencil;
function sawPencil() { if (!set.pencil) { set.pencil = true; set.tool = 'pen'; persist(); toast('Tip: hold the Pencil still on the page for a quick menu.', 5000); } if (!marking) setMarking(true); }
const history = [], future = []; // [surface key, strokes before, page, pad]
function commit(s, next) { history.push([s.key, s.strokes]); if (history.length > 200) history.shift(); future.length = 0; s.strokes = next; drawInk(s); saveInk(s.key, next); s.saved(); drawKit(); }
function addPoints(st, s, e) {
  const all = e.getCoalescedEvents?.() || [];
  for (const q of all.length ? all : [e]) { const p = s.at(q.clientX, q.clientY), n = st.p.length; if (n && Math.hypot(p.x - st.p[n - 3], p.y - st.p[n - 2]) < .25) continue; st.p.push(half(p.x), half(p.y), q.pointerType === 'pen' ? Math.round((q.pressure || .05) * 100) / 100 : .5); }
}
function startInk(g, s, e) {
  g.surf = s;
  if (set.tool === 'eraser') { g.st = {erase: true, before: s.strokes}; rub(g, e); return; }
  const m = set.tool === 'marker'; g.st = {c: m ? set.mark : set.hue, w: WIDTHS[m ? 'marker' : 'pen'][m ? set.markW : set.penW], p: []}; if (m) g.st.m = 1; else if (e.pointerType !== 'pen') g.st.f = 1;
  addPoints(g.st, s, e); g.path = pathOf(g.st); s.svg.append(g.path);
}
function moveInk(g, e) {
  if (g.st.erase) return rub(g, e);
  addPoints(g.st, g.surf, e); if (!g.due) g.due = requestAnimationFrame(() => { g.due = 0; g.path.setAttribute('d', outline(g.st, undefined, false)); });
}
function rub(g, e) {
  const s = g.surf, a = s.at(e.clientX, e.clientY), b = s.at(e.clientX + 10, e.clientY), r = Math.abs(b.x - a.x), was = g.rub || a; g.rub = a; // about 10 screen points
  const l2 = (a.x - was.x) ** 2 + (a.y - was.y) ** 2;
  const near = (x, y) => { const t = l2 ? clamp(((x - was.x) * (a.x - was.x) + (y - was.y) * (a.y - was.y)) / l2, 0, 1) : 0; return Math.hypot(x - was.x - t * (a.x - was.x), y - was.y - t * (a.y - was.y)); };
  const left = s.strokes.filter(st => { for (let i = 0; i < st.p.length; i += 3) if (near(st.p[i], st.p[i + 1]) < r + st.w / 2) return false; return true; });
  if (left.length < s.strokes.length) { s.strokes = left; drawInk(s); }
}
function endInk(g) {
  cancelAnimationFrame(g.due); const s = g.surf;
  if (g.st.erase) { const left = s.strokes; if (left !== g.st.before) { s.strokes = g.st.before; commit(s, left); } } else commit(s, [...s.strokes, g.st]);
}
function cancelInk(g) { clearTimeout(g?.ringT); if (!g?.st) return; cancelAnimationFrame(g.due); if (g.st.erase) g.surf.strokes = g.st.before; drawInk(g.surf); g.st = null; }
async function step(from, to) {
  const h = from.pop(); if (!h) return; const [key, strokes] = h, id = key.slice(book.id.length + 1);
  if (pad ? key !== pad.key : id.startsWith('pad-')) { drawKit(); return step(from, to); }
  if (!pad && !here().includes(+id)) goTo(+id);
  let s = pad; if (!s) { const x = sheets.get(+id); while (doc && !x.strokes) await new Promise(r => setTimeout(r, 30)); if (!doc) return; s = surfaceOf(x); }
  to.push([key, s.strokes]); s.strokes = strokes; drawInk(s); saveInk(key, strokes); s.saved(); drawKit();
}
$('undo').onclick = () => step(history, future); $('redo').onclick = () => step(future, history);

/* the tool strip */
function drawKit() {
  const on = marking || !!pad; $('kit').hidden = !on; if (!on) return;
  const tool = pad && set.tool === 'text' ? 'pen' : set.tool, m = tool === 'marker';
  for (const b of $('tools2').children) { b.setAttribute('aria-pressed', b.dataset.t === tool); b.hidden = !!pad && b.dataset.t === 'text'; }
  $('hues').hidden = tool === 'eraser'; $('widths').hidden = tool === 'eraser' || tool === 'text';
  const [list, field] = tool === 'text' ? [INKS, 'ink'] : m ? [MARKS, 'mark'] : [HUES, 'hue'], choose = (k, v) => { set[k] = v; persist(); drawKit(); };
  const dots = list.map(([name, c], i) => { const b = el('button'), d = el('i'); d.style.background = tool === 'pen' ? `var(--h${i})` : c; b.append(d); b.setAttribute('aria-label', name); b.setAttribute('aria-pressed', i === set[field]); b.onclick = () => choose(field, i); return b; });
  if (tool !== 'text') { // any colour at all
    const own = field + 'X', l = el('label', 'own'), d = el('i'), c = el('input'); c.type = 'color'; c.value = set[own]; c.setAttribute('aria-label', 'Choose your own colour');
    if (typeof set[field] === 'string') { l.dataset.on = ''; d.style.background = set[own]; }
    c.oninput = () => { set[own] = set[field] = c.value; l.dataset.on = ''; d.style.background = c.value; persist(); for (const b of $('hues').querySelectorAll('button')) b.setAttribute('aria-pressed', false); };
    l.append(d, c); dots.push(l);
  }
  $('hues').replaceChildren(...dots);
  const wide = m ? 'markW' : 'penW', px = m ? [8, 12, 16, 21, 27] : [3, 5, 8, 12, 17], tint = typeof set[field] === 'string' ? set[field] : m ? MARKS[set.mark][1] : `var(--h${set.hue})`;
  if (!$('widths').hidden) $('widths').replaceChildren(...['Very thin', 'Thin', 'Medium', 'Thick', 'Very thick'].map((name, i) => { const b = el('button'), d = el('i'); d.style.cssText = `width:${px[i]}px;height:${px[i]}px;background:${tint}`; b.append(d); b.setAttribute('aria-label', name); b.setAttribute('aria-pressed', i === set[wide]); b.onclick = () => choose(wide, i); return b; }));
  const can = l => l.some(([k]) => pad ? k === pad.key : !k.includes('/pad-')); $('undo').disabled = !can(history); $('redo').disabled = !can(future);
  $('finger').hidden = !set.pencil; $('finger').setAttribute('aria-pressed', set.finger); $('flip').hidden = !!pad || tool === 'text' || (set.pencil && !set.finger);
}
for (const b of $('tools2').children) b.onclick = () => { set.tool = b.dataset.t; persist(); drawKit(); if (set.tool === 'text') toast('Drag across the words to highlight them.', 2000); };
$('finger').onclick = () => { set.finger = !set.finger; persist(); drawKit(); };
$('kitPrev').onclick = () => turn(-1); $('kitNext').onclick = () => turn(1);

/* quick menu: hold the Pencil still and the tools open around its tip. Slide to one and lift,
   or lift first and tap. (iPadOS doesn't pass the Pencil's squeeze or double-tap to web apps.) */
let ring = null; // {x, y, on}
const ringTool = () => pad && set.tool === 'text' ? 'pen' : set.tool;
function armRing(g, e) {
  g.rx = e.clientX; g.ry = e.clientY;
  g.ringT = setTimeout(() => { if (g !== g0 && g !== padG) return; cancelInk(g); g.ring = true; openRing(g.rx, g.ry); }, 420);
}
function openRing(x, y) {
  const R = 166, W = reader.clientWidth, H = reader.clientHeight, fit = (v, n) => n < 2 * R ? n / 2 : clamp(v, R, n - R);
  ring = {x, y, on: null}; $('wheel').style.left = fit(x, W) + 'px'; $('wheel').style.top = fit(y, H) + 'px'; $('ring').hidden = false; drawRing();
}
function closeRing() { ring = null; ringId = null; $('ring').hidden = true; }
function drawRing() {
  const tool = ringTool(), soft = tool === 'marker', wide = soft ? 'markW' : 'penW', [list, field] = tool === 'text' ? [INKS, 'ink'] : soft ? [MARKS, 'mark'] : [HUES, 'hue'];
  const items = [], put = (r, a, name, inside, run, stay, on, off) => { const b = el('button'); b.append(inside); b.setAttribute('aria-label', name); b.setAttribute('aria-pressed', !!on); b.disabled = !!off; b.at = [r * Math.sin(a), -r * Math.cos(a)]; b.style.transform = `translate(${(r * Math.sin(a)).toFixed(1)}px,${(-r * Math.cos(a)).toFixed(1)}px)`; b.run = run; b.stay = stay; b.onclick = () => { if (ring) pick(b, false); }; items.push(b); };
  const icon = q => $('kit').querySelector(q + ' svg').cloneNode(true), dot = (bg, px) => { const i = el('i'); i.style.cssText = `background:${bg};width:${px}px;height:${px}px`; return i; };
  const use = t => () => { set.tool = t; }, sized = tool === 'pen' || soft, size = d => () => { set[wide] = clamp(set[wide] + d, 0, 4); };
  const inner = [['Pen', icon('[data-t=pen]'), use('pen'), true, tool === 'pen'], ['Marker', icon('[data-t=marker]'), use('marker'), true, soft], ['Eraser', icon('[data-t=eraser]'), use('eraser'), false, tool === 'eraser'],
    ['Thicker', dot('currentColor', 17), size(1), true, false, !sized || set[wide] === 4], ['Undo', icon('#undo'), () => $('undo').click(), true, false, $('undo').disabled], ['Thinner', dot('currentColor', 6), size(-1), true, false, !sized || !set[wide]]];
  if (!pad) inner.push(['Highlight text', icon('[data-t=text]'), use('text'), true, tool === 'text']);
  inner.forEach((v, i) => put(76, i / inner.length * 2 * Math.PI, ...v));
  if (tool !== 'eraser') list.forEach(([name, c], i) => put(134, i / list.length * 2 * Math.PI, name, dot(tool === 'pen' ? `var(--h${i})` : c, 26), () => { set[field] = i; }, false, set[field] === i));
  $('wheel').replaceChildren(...items, $('ringName')); $('ringName').textContent = sized ? ['Very thin', 'Thin', 'Medium', 'Thick', 'Very thick'][set[wide]] : '';
}
function pick(b, slid) { b.run(); persist(); drawKit(); if (slid || !b.stay) { const name = b.getAttribute('aria-label'); closeRing(); if (slid) toast(name, 900); } else { ring.on = null; drawRing(); } }
function ringMove(g, e) { // true while the menu, not the ink, has the Pencil
  if (g.ringT && !g.ring && Math.hypot(e.clientX - g.rx, e.clientY - g.ry) > 5) { clearTimeout(g.ringT); g.ringT = 0; }
  if (!g.ring) return false; if (!ring) return true;
  if (Math.hypot(e.clientX - ring.x, e.clientY - ring.y) > 20) ring.slid = true;
  aim(ring.slid ? ringAt(e) : null); return true;
}
function ringAt(e) { // the nearest choice, so the tip needn't land exactly on it
  const o = $('wheel').getBoundingClientRect(), x = e.clientX - o.left, y = e.clientY - o.top, d = Math.hypot(x, y); if (d < 38 || d > 190) return null;
  let best = null, near = 1e9; for (const b of $('wheel').querySelectorAll('button')) { const q = Math.hypot(b.at[0] - x, b.at[1] - y); if (q < near) { near = q; best = b; } }
  return best.disabled ? null : best;
}
function aim(b) { if (b === ring.on) return; ring.on?.classList.remove('on'); b?.classList.add('on'); ring.on = b; if (b) $('ringName').textContent = b.getAttribute('aria-label'); }
function ringUp(g, e) {
  clearTimeout(g.ringT); if (!g.ring) return false; if (!ring) return true;
  if (e.type === 'pointerup' && ring.on) pick(ring.on, true); else aim(null); // lifted without choosing, or iPadOS cut in: stay open for taps
  return true;
}
/* Once open, the menu follows the Pencil or finger itself. iPadOS often sends no click for a
   Pencil tap, because the tip moves a little. A mouse still uses click. */
const RG = $('ring'); let ringId = null;
RG.addEventListener('pointerdown', e => {
  if (e.pointerType === 'mouse') { if (e.target === RG) closeRing(); return; }
  if (e.pointerType === 'touch' && (ringId !== null || performance.now() - penAt < 500)) return; // a resting palm
  ringId = e.pointerId; try { RG.setPointerCapture(e.pointerId); } catch {}
  ring.out = Math.hypot(e.clientX - $('wheel').getBoundingClientRect().left, e.clientY - $('wheel').getBoundingClientRect().top) > 190; aim(ringAt(e));
});
RG.addEventListener('pointermove', e => { if (ring && e.pointerId === ringId) aim(ringAt(e)); });
for (const t of ['pointerup', 'pointercancel']) RG.addEventListener(t, e => {
  if (e.pointerType === 'pen') penAt = performance.now(); if (e.pointerId !== ringId) return; ringId = null; if (!ring) return;
  if (t === 'pointerup' && ring.on) pick(ring.on, false); else if (t === 'pointerup' && ring.out) closeRing(); else aim(null);
});
for (const n of [RG, stage, $('padSheet')]) for (const t of ['touchstart', 'touchmove']) n.addEventListener(t, e => e.preventDefault(), {passive: false}); // no text loupe or Scribble

/* the same for other buttons: the Pencil presses one when the tip lifts. The file picker and
   share sheet are left alone, as Safari opens those only from its own tap. */
let pressed = null, skipClick = -1e9;
const nearBtn = (b, e) => { const r = b.getBoundingClientRect(); return e.clientX > r.left - 14 && e.clientX < r.right + 14 && e.clientY > r.top - 14 && e.clientY < r.bottom + 14; };
addEventListener('pointerdown', e => { pressed = e.pointerType === 'pen' ? e.target.closest?.('button:not(:disabled,#add,#empty,#make,#pickFile)') : null; if (pressed && RG.contains(pressed)) pressed = null; if (e.pointerType !== 'pen') skipClick = -1e9; }, true);
addEventListener('pointerup', e => { const b = pressed; if (!b || e.pointerType !== 'pen') return; pressed = null; penAt = performance.now(); if (b.isConnected && nearBtn(b, e)) { skipClick = performance.now(); b.click(); } }, true);
addEventListener('pointercancel', () => { pressed = null; }, true);
addEventListener('click', e => { if (e.isTrusted && performance.now() - skipClick < 600) { skipClick = -1e9; e.preventDefault(); e.stopPropagation(); } }, true); // iPadOS did send one too

/* blank pages for longer handwritten notes */
let pad = null, padG = null;
async function openPad(h) {
  hidePop(); const b = book, key = b.id + '/pad-' + h.id, svg = inkSvg(); svg.setAttribute('viewBox', `0 0 ${PAD.w} ${PAD.h}`);
  let strokes = []; try { strokes = await loadInk(key); } catch (e) { console.error(e); toast('Couldn’t open that note.'); return; } if (book !== b || !doc) return;
  if (set.tool === 'text') { set.tool = 'pen'; persist(); }
  pad = {key, h, strokes, svg, saved() {}, at(cx, cy) { const r = $('padSheet').getBoundingClientRect(); return {x: (cx - r.left) / r.width * PAD.w, y: (cy - r.top) / r.height * PAD.h}; }};
  $('padWhere').textContent = 'Note for page ' + h.page; $('padSheet').replaceChildren(svg); drawInk(pad); $('pad').hidden = false; drawKit();
}
function closePad() {
  if (!pad) return; closeRing(); const {h, strokes} = pad; cancelInk(padG); padG = null; pad = null; $('pad').hidden = true;
  if (!strokes.length) removeNote(h); else remark(h.page); drawKit();
}
$('padDone').onclick = closePad; $('padDel').onclick = () => { if (pad.strokes.length) commit(pad, []); else closePad(); };
$('padNew').onclick = () => { const h = {id: Date.now().toString(36), page: here()[0], pad: true, color: 0, text: '', rects: [], note: '', at: Date.now()}; (book.notes ??= []).push(h); saveBook(book); $('notesPanel').close(); openPad(h); };
const PS = $('padSheet');
PS.addEventListener('pointerdown', e => {
  if (e.button || !pad) return; if (e.pointerType === 'pen') { if (!set.pencil) { set.pencil = true; persist(); } cancelInk(padG); padG = null; } else if (!draws(e) || padG || performance.now() - penAt < 350) return;
  try { PS.setPointerCapture(e.pointerId); } catch {} padG = {id: e.pointerId}; startInk(padG, pad, e); armRing(padG, e);
});
PS.addEventListener('pointermove', e => { if (padG?.id === e.pointerId && !ringMove(padG, e)) moveInk(padG, e); });
for (const t of ['pointerup', 'pointercancel']) PS.addEventListener(t, e => { if (e.pointerType === 'pen') penAt = performance.now(); if (padG?.id !== e.pointerId) return; const g = padG; padG = null; if (ringUp(g, e)) return; t === 'pointerup' ? endInk(g) : cancelInk(g); });
$('pad').addEventListener('touchmove', e => e.preventDefault(), {passive: false});
function picture(strokes, whole) { // a small drawing for the notes list
  const s = inkSvg(); s.setAttribute('class', 'ink pic'); s.setAttribute('preserveAspectRatio', 'xMinYMid meet'); if (!strokes.length) return null;
  let a = 1e9, b = 1e9, c = -1e9, d = -1e9; for (const {p} of strokes) for (let i = 0; i < p.length; i += 3) { a = Math.min(a, p[i]); c = Math.max(c, p[i]); b = Math.min(b, p[i + 1]); d = Math.max(d, p[i + 1]); }
  s.setAttribute('viewBox', `${a - 6} ${b - 6} ${Math.max(60, c - a + 12)} ${Math.max(20, d - b + 12)}`); s.append(...strokes.map(pathOf)); return s;
}


const ruler = el('canvas').getContext('2d');
async function wordsOf(n) {
  const page = await doc.getPage(n), v = page.getViewport({scale: 1}), out = [];
  for (const it of (await page.getTextContent()).items) {
    if (!it.str?.trim()) continue;
    const m = pdfjs.Util.transform(v.transform, it.transform), h = Math.hypot(m[2], m[3]);
    if (Math.abs(Math.atan2(m[1], m[0])) > .1 || !h) continue;
    ruler.font = '20px serif'; const f = it.width / (ruler.measureText(it.str).width || 1);
    for (const w of it.str.matchAll(/\S+/g)) out.push({t: w[0], x: m[4] + ruler.measureText(it.str.slice(0, w.index)).width * f, y: m[5] - h * .82, w: ruler.measureText(w[0]).width * f, h: h * 1.06});
  }
  return out;
}
function sheetAt(cx, cy) {
  for (const n of here()) { const x = sheets.get(n), r = x?.el.getBoundingClientRect(); if (x?.map && cx >= r.left && cx <= r.right && cy >= r.top && cy <= r.bottom) return x; }
}
function toPage(x, cx, cy) { const r = x.el.getBoundingClientRect(), k = slot.w / r.width; return {x: ((cx - r.left) * k - x.map.x) / x.map.k, y: ((cy - r.top) * k - x.map.y) / x.map.k}; }
const away = (v, a, b) => v < a ? a - v : v > b ? v - b : 0;
function nearest(words, p) { let best = -1, d = 1e9; words.forEach((w, i) => { const s = away(p.y, w.y, w.y + w.h) * 4 + away(p.x, w.x, w.x + w.w); if (s < d) { d = s; best = i; } }); return best; }

function beginSel(g) {
  const x = sheetAt(g.x, g.y); if (!x) return;
  const p = toPage(x, g.x, g.y), sel = g.sel = {x, a: p, b: p, words: null, live: true};
  sel.ready = (x.words ??= wordsOf(x.n)).catch(() => []).then(w => { sel.words = w; if (sel.live) showSel(sel); });
}
function moveSel(sel, cx, cy) { sel.b = toPage(sel.x, cx, cy); if (sel.words) showSel(sel); }
function measure(sel) {
  const {a, b, words} = sel;
  if (!words.length) return {text: '', rects: [{x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(a.x - b.x), h: Math.abs(a.y - b.y)}]};
  const [i, j] = [nearest(words, a), nearest(words, b)].sort((p, q) => p - q), rects = []; let text = '';
  for (const w of words.slice(i, j + 1)) {
    const l = rects.at(-1), same = l && Math.abs(w.y - l.y) < w.h * .5 && w.x >= l.x + l.w - w.h && w.x - l.x - l.w < w.h * 3;
    text += (text && !(same && w.x - l.x - l.w < w.h * .1) ? ' ' : '') + w.t;
    if (same) { l.h = Math.max(l.y + l.h, w.y + w.h) - Math.min(l.y, w.y); l.y = Math.min(l.y, w.y); l.w = w.x + w.w - l.x; } else rects.push({x: w.x, y: w.y, w: w.w, h: w.h});
  }
  return {text, rects};
}
function showSel(sel) { drawMarks(sel.x, {color: set.ink, ...measure(sel)}); }
function cancelSel(g) { if (g?.sel) { g.sel.live = false; drawMarks(g.sel.x); g.sel = null; } }
async function endSel(sel) {
  const b = book; await sel.ready; sel.live = false; if (book !== b || !doc) return;
  const m = measure(sel);
  if (!m.text && (m.rects[0].w < 8 || m.rects[0].h < 8)) { drawMarks(sel.x); if (!sel.words.length) toast('This page has no selectable text. Drag a box around the part you want.', 4000); return; }
  const h = {id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6), page: sel.x.n, color: set.ink, ...m, note: '', at: Date.now()};
  (book.notes ??= []).push(h); saveBook(book); drawMarks(sel.x); showPop(h);
}
function drawMarks(x, extra) {
  if (!x.layer || !x.map || !book) return;
  const {k, x: ox, y: oy} = x.map, pc = (v, t) => v / t * 100 + '%', out = [];
  for (const h of extra ? [...notesOf(x.n), extra] : notesOf(x.n)) {
    for (const r of h.rects) { const d = el('i'); d.style.cssText = `left:${pc(r.x * k + ox, slot.w)};top:${pc(r.y * k + oy, slot.h)};width:${pc(r.w * k, slot.w)};height:${pc(r.h * k, slot.h)};background:${INKS[h.color]?.[1] || INKS[0][1]}`; out.push(d); }
    if (h.note || h.pad) { const d = el('b'), r = h.rects.at(-1); if (r) d.style.cssText = `left:${pc((r.x + r.w) * k + ox, slot.w)};top:${pc(r.y * k + oy, slot.h)}`; else d.className = 'whole'; out.push(d); }
  }
  x.layer.replaceChildren(...out);
}
const remark = n => { const x = sheets.get(n); if (x) drawMarks(x); };
function tapMark(cx, cy) {
  const x = sheetAt(cx, cy); if (!x) return false;
  const p = toPage(x, cx, cy), r = x.el.getBoundingClientRect(), pad = 5 / x.map.k;
  const hit = notesOf(x.n).findLast(h => h.rects.some(q => p.x > q.x - pad && p.x < q.x + q.w + pad && p.y > q.y - pad && p.y < q.y + q.h + pad));
  if (hit) { showPop(hit); return true; }
  const whole = notesOf(x.n).filter(h => !h.rects.length);
  if (whole.length && r.right - cx < 52 && cy - r.top < 52) { whole.length > 1 ? $('notes').click() : whole[0].pad ? openPad(whole[0]) : openNote(whole[0]); return true; }
  return false;
}
function showPop(h) {
  const x = sheets.get(h.page); if (!x?.map) return; picked = h;
  $('inks').replaceChildren(...INKS.map(([name, c], i) => { const b = el('button'), dot = el('i'); dot.style.background = c; b.append(dot); b.setAttribute('aria-label', name); b.setAttribute('aria-pressed', i === h.color); b.onclick = () => { h.color = set.ink = i; persist(); saveBook(book); remark(h.page); showPop(h); }; return b; }));
  $('popCopy').hidden = !h.text; $('popNote').textContent = h.note ? 'Edit note' : 'Note'; $('pop').hidden = false;
  const r = x.el.getBoundingClientRect(), f = r.width / slot.w, q = h.rects, m = x.map, P = $('pop'), W = reader.clientWidth, H = reader.clientHeight;
  const y0 = r.top + (Math.min(...q.map(a => a.y)) * m.k + m.y) * f, y1 = r.top + (Math.max(...q.map(a => a.y + a.h)) * m.k + m.y) * f, mid = r.left + ((q[0].x + q[0].w / 2) * m.k + m.x) * f;
  P.style.left = clamp(mid - P.offsetWidth / 2, 8, W - P.offsetWidth - 8) + 'px';
  P.style.top = clamp(y0 - P.offsetHeight - 12 > 60 ? y0 - P.offsetHeight - 12 : y1 + 12, 8, H - P.offsetHeight - 12) + 'px';
}
function hidePop() { const was = !$('pop').hidden; $('pop').hidden = true; picked = null; return was; }
function removeNote(h) { if (h.pad) saveInk(book.id + '/pad-' + h.id, []); book.notes = book.notes.filter(n => n !== h); saveBook(book); remark(h.page); hidePop(); }
$('popDel').onclick = () => removeNote(picked);
$('popCopy').onclick = () => { navigator.clipboard?.writeText(picked.text).then(() => toast('Copied.', 1200), () => toast('Couldn’t copy.')); hidePop(); };
$('popNote').onclick = () => openNote(picked);

let writing = null, writeTimer;
function openNote(h) {
  hidePop(); writing = h; $('noteWhere').textContent = 'Page ' + h.page; $('quote').textContent = h.text; $('quote').hidden = !h.text; $('noteText').value = h.note; $('notePanel').showModal(); $('noteText').focus();
}
function keepNote() { if (!writing) return; clearTimeout(writeTimer); writing.note = $('noteText').value.trim(); saveBook(book); remark(writing.page); }
$('noteText').oninput = () => { clearTimeout(writeTimer); writeTimer = setTimeout(keepNote, 400); };
$('noteDone').onclick = () => $('notePanel').close();
$('noteDel').onclick = () => { const h = writing; writing = null; clearTimeout(writeTimer); removeNote(h); $('notePanel').close(); };
$('notePanel').addEventListener('close', () => { const h = writing; if (!h) return; keepNote(); writing = null; if (!h.rects.length && !h.note) removeNote(h); });
$('pageNote').onclick = () => {
  const n = here()[0]; let h = notesOf(n).find(q => !q.rects.length && !q.pad);
  if (!h) { h = {id: Date.now().toString(36), page: n, color: 0, text: '', rects: [], note: '', at: Date.now()}; (book.notes ??= []).push(h); }
  $('notesPanel').close(); openNote(h);
};
$('notes').onclick = async () => {
  const list = sorted(), id = book.id;
  for (const p of book.inked || []) list.push({page: p, inked: true, rects: []}); list.sort((a, b) => a.page - b.page);
  for (const h of list) if (h.pad || h.inked) h.pic = picture(await loadInk(id + '/' + (h.pad ? 'pad-' + h.id : h.page)), h.pad);
  if (book?.id !== id) return; $('send').hidden = !list.length;
  $('noteList').replaceChildren(...(list.length ? list.map(h => {
    const li = el('li'), b = el('button'), d = el('span', 'q');
    b.append(el('small', '', 'Page ' + h.page + (h.pad ? ', handwritten note' : h.inked ? ', written on the page' : ''))); if (h.pic) b.append(h.pic); delete h.pic; if (h.rects.length) { d.textContent = h.text || 'Marked area'; d.style.borderColor = INKS[h.color][1]; b.append(d); } if (h.note) b.append(el('span', 'n', h.note));
    b.onclick = () => { $('notesPanel').close(); goTo(h.page); if (h.pad) openPad(h); }; li.append(b); return li;
  }) : [el('li', 'none', 'Write anywhere with your Apple Pencil, or hold your finger on a word and drag to highlight.')]));
  $('notesPanel').showModal();
};

/* sending a PDF copy to Goodnotes, through the iPad share sheet */
async function buildPdf(kind) {
  const L = await import('./vendor/pdf-lib.min.mjs'), list = sorted(), rgbOf = c => L.rgb(...rgb(c).map(v => v / 255));
  const out = kind === 'book' ? await L.PDFDocument.load(await loadFile(book.id)) : await L.PDFDocument.create();
  if (kind === 'book') for (const h of list) {
    const v = (await doc.getPage(h.page)).getViewport({scale: 1}), page = out.getPage(h.page - 1);
    for (const r of h.rects) { const [ax, ay] = v.convertToPdfPoint(r.x, r.y), [bx, by] = v.convertToPdfPoint(r.x + r.w, r.y + r.h); page.drawRectangle({x: Math.min(ax, bx), y: Math.min(ay, by), width: Math.abs(ax - bx), height: Math.abs(ay - by), color: rgbOf(INKS[h.color][1]), opacity: .5, blendMode: L.BlendMode.Multiply}); }
  }
  const pages = [...(book.inked || [])].sort((a, b) => a - b), inkOf = k => loadInk(book.id + '/' + k);
  const stamp = (page, strokes, to) => { for (const st of strokes) page.drawSvgPath(outline(st, (x, y) => { const [a, b] = to(x, y); return [a, -b]; }), {x: 0, y: 0, color: rgbOf(hex(st)), opacity: st.m ? .45 : 1, ...(st.m ? {blendMode: L.BlendMode.Multiply} : {})}); };
  if (kind === 'book') for (const n of pages) { const v = (await doc.getPage(n)).getViewport({scale: 1}); stamp(out.getPage(n - 1), await inkOf(n), (x, y) => v.convertToPdfPoint(x, y)); }
  const serif = await out.embedFont(L.StandardFonts.TimesRoman), sans = await out.embedFont(L.StandardFonts.Helvetica), W = 595, H = 842, M = 60;
  let page, y; const fresh = () => { page = out.addPage([W, H]); y = H - M; };
  const css = (font, size) => `${size}px ${font === serif ? 'Times New Roman,serif' : 'Helvetica,sans-serif'}`;
  const width = (s, font, size) => { try { return font.widthOfTextAtSize(s, size); } catch { ruler.font = css(font, size); return ruler.measureText(s).width; } };
  const wrap = (s, font, size, max) => {
    const lines = [];
    for (const para of s.replace(/[\u0000-\u0009\u000b-\u001f]/g, ' ').split('\n')) {
      let l = '';
      for (let w of para.split(' ')) {
        if (l && width(l + ' ' + w, font, size) > max) { lines.push(l); l = ''; }
        while (width(w, font, size) > max) { let n = 1; while (width(w.slice(0, n + 1), font, size) <= max) n++; lines.push(w.slice(0, n)); w = w.slice(n); }
        l = l ? l + ' ' + w : w;
      }
      lines.push(l);
    }
    return lines;
  };
  // Characters the built-in PDF fonts lack (Chinese, Arabic, emoji) are drawn as a picture of the line.
  const line = async (s, x, font, size, color) => {
    if (!s) return;
    try { page.drawText(s, {x, y, font, size, color: rgbOf(color)}); } catch {
      const c = el('canvas'), g = c.getContext('2d'), w = width(s, font, size) + 4; c.width = Math.ceil(w * 3); c.height = Math.ceil(size * 4.5); g.scale(3, 3); g.font = css(font, size); g.fillStyle = color; g.fillText(s, 0, size * 1.1);
      page.drawImage(await out.embedPng(c.toDataURL()), {x, y: y - size * .4, width: c.width / 3, height: c.height / 3});
    }
  };
  const block = async (s, x, font, size, color, bar) => {
    for (const l of wrap(s, font, size, W - M - x)) { if (y < M + size) fresh(); y -= size * 1.4; if (bar) page.drawRectangle({x: x - 12, y: y - size * .35, width: 3, height: size * 1.4, color: rgbOf(bar)}); await line(l, x, font, size, color); }
  };
  fresh(); await block(book.title, M, serif, 26, '#222222'); y -= 4;
  await block(`${list.length + pages.length} ${list.length + pages.length === 1 ? 'highlight or note' : 'highlights and notes'}, ${new Date().toLocaleDateString()}`, M, sans, 11, '#666666'); y -= 14;
  for (const h of list.filter(h => !h.pad)) {
    if (y < M + 90) fresh();
    y -= 8; await block('Page ' + h.page, M, sans, 10, '#666666'); y -= 2;
    if (h.text) await block(h.text, M + 14, serif, 14, '#222222', INKS[h.color][1]);
    else if (h.rects.length) {
      const r = h.rects[0], [c] = await raster(await doc.getPage(h.page), 2), k = el('canvas'); k.width = Math.max(1, r.w * 2); k.height = Math.max(1, r.h * 2); k.getContext('2d').drawImage(c, -r.x * 2, -r.y * 2);
      const f = Math.min(1, (W - 2 * M) / r.w, 420 / r.h); if (y - r.h * f < M) fresh(); y -= r.h * f + 6; page.drawImage(await out.embedPng(k.toDataURL()), {x: M, y, width: r.w * f, height: r.h * f}); c.width = 0;
    }
    if (h.note) { y -= 4; await block(h.note, M + 14, sans, 12, '#2b4a6b'); }
    y -= 12;
  }
  if (kind === 'notes') for (const n of pages) { // the page as a picture, with the writing on it
    const p = await doc.getPage(n), [c, g] = await raster(p, 2), v = p.getViewport({scale: 1}); g.setTransform(2, 0, 0, 2, 0, 0);
    for (const st of await inkOf(n)) { g.globalAlpha = st.m ? .45 : 1; g.globalCompositeOperation = st.m ? 'multiply' : 'source-over'; g.fillStyle = hex(st); g.fill(new Path2D(outline(st))); }
    fresh(); y -= 4; await line('Page ' + n, M, sans, 10, '#666666'); const f = Math.min((W - 2 * M) / v.width, (y - M - 12) / v.height), jpg = await out.embedJpg(c.toDataURL('image/jpeg', .85)); c.width = 0;
    page.drawImage(jpg, {x: M, y: y - 12 - v.height * f, width: v.width * f, height: v.height * f});
  }
  for (const h of list.filter(h => h.pad)) { const p = out.addPage([PAD.w, PAD.h]); page = p; y = PAD.h - 30; await line('Page ' + h.page, 30, sans, 10, '#666666'); stamp(p, await inkOf('pad-' + h.id), (x, yy) => [x, PAD.h - yy]); }
  return new File([await out.save()], `${book.title.replace(/[\\/:*?"<>|]/g, ' ')} ${kind === 'book' ? 'highlighted' : 'notes'}.pdf`, {type: 'application/pdf'});
}
async function sendFile(file) {
  if (navigator.canShare?.({files: [file]})) return navigator.share({files: [file]});
  const a = el('a'); a.href = URL.createObjectURL(file); a.download = file.name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 60000);
}
let kind = 'notes', ready = null;
function drawSend() {
  ready = null; $('make').disabled = false; $('make').textContent = 'Prepare PDF';
  for (const b of $('kind').children) b.setAttribute('aria-pressed', b.dataset.v === kind);
  $('kindText').textContent = kind === 'notes' ? 'A short PDF of your highlights, notes and handwriting, with page numbers.' : 'The full PDF with your highlights and handwriting on the pages, and your notes at the end.';
}
for (const b of $('kind').children) b.onclick = () => { kind = b.dataset.v; drawSend(); };
$('send').onclick = () => { $('notesPanel').close(); drawSend(); $('sendPanel').showModal(); };
$('make').onclick = async () => {
  if (ready) { try { await sendFile(ready); $('sendPanel').close(); } catch (e) { if (e?.name !== 'AbortError') toast('Couldn’t share the PDF.'); } return; }
  const k = kind; $('make').disabled = true; $('make').textContent = 'Preparing…';
  try { const f = await buildPdf(k); if (k !== kind) return; ready = f; $('make').textContent = 'Share, then choose Goodnotes'; $('make').disabled = false; }
  catch (e) { console.error(e); drawSend(); $('kindText').textContent = k === 'book' ? 'This PDF is locked or damaged, so a highlighted copy can’t be made. Notes only still works.' : 'The PDF couldn’t be made. Please try again.'; }
};

/* bars */
$('back').onclick = $('leave').onclick = closeBook;
$('scrub').oninput = e => label(+e.target.value);
$('scrub').onchange = e => goTo(+e.target.value);
const here = () => pagesOf(s).filter(Boolean);
function drawMark() { $('mark').setAttribute('aria-pressed', here().some(p => book.marks.includes(p))); }
$('mark').onclick = () => {
  const h = here(), on = h.some(p => book.marks.includes(p));
  book.marks = on ? book.marks.filter(p => !h.includes(p)) : [...book.marks, h[0]].sort((a, b) => a - b); saveBook(book); drawMark();
};
function row(text, p, depth = 0) {
  const li = el('li'), b = el('button'), t = el('span', '', text); t.style.paddingLeft = depth * 16 + 'px';
  b.append(t, el('span', '', p)); b.onclick = () => { $('tocPanel').close(); goTo(p); }; li.append(b); return li;
}
$('toc').onclick = () => { $('marks').replaceChildren(...(book.marks.length ? book.marks.map(p => row('Page ' + p, p)) : [el('li', 'none', 'Tap the ribbon at the top to bookmark a page.')])); $('tocPanel').showModal(); };
async function fillOutline(mine) {
  $('outline').replaceChildren(el('li', 'none', 'Loading…')); const rows = [], d = doc;
  const walk = async (items, depth) => {
    for (const it of items) {
      if (mine !== session || rows.length > 400) return;
      try {
        const dest = typeof it.dest === 'string' ? await d.getDestination(it.dest) : it.dest;
        if (dest) rows.push(row(it.title, (typeof dest[0] === 'object' ? await d.getPageIndex(dest[0]) : dest[0]) + 1, depth));
      } catch {}
      if (depth < 2 && it.items?.length) await walk(it.items, depth + 1);
    }
  };
  try { await walk(await d.getOutline() || [], 0); } catch {}
  if (mine === session) $('outline').replaceChildren(...(rows.length ? rows : [el('li', 'none', 'This PDF has no contents list.')]));
}

/* paper and light */
function applyLight() {
  const t = tones(), r = document.documentElement.style, on = !reader.hidden;
  r.setProperty('--paper', css(t.paper)); r.setProperty('--desk', css(t.desk)); r.setProperty('--print', css(t.ink)); document.documentElement.toggleAttribute('data-dark', t.dark);
  $('dim').style.opacity = on ? (100 - set.light) / 100 * .95 : 0;
  document.body.style.background = on ? css(t.desk) : '';
  document.querySelector('meta[name=theme-color]').content = on ? css(t.desk) : '#2b322d';
}
let redrawTimer;
const persist = () => { try { localStorage.setItem('deckle', JSON.stringify(set)); } catch {} };
function redraw() { persist(); applyLight(); clearTimeout(redrawTimer); redrawTimer = setTimeout(() => { gen++; if (doc) pump(); }, 120); }
const LOOK = ['paper', 'light', 'warmth', 'grain'], FORMAT = ['layout', 'trim'];
function useView(v) { const f = v.layout !== undefined && FORMAT.some(k => v[k] !== set[k]); for (const k of [...LOOK, ...FORMAT]) if (v[k] !== undefined) set[k] = v[k]; drawLook(); redraw(); if (f) relayout(); }
async function relayout() { if (set.trim && !crop) { toast('Measuring margins…', 0); await findCrop(); $('toast').classList.remove('on'); } layout(); }
$('keep').onclick = () => { set.mine = Object.fromEntries([...LOOK, ...FORMAT].map(k => [k, set[k]])); persist(); drawLook(); toast('Saved as My view.', 1500); };
function drawLook() {
  const all = Object.values(VIEWS); if (set.mine && PAPERS[set.mine.paper]) all.push({name: 'My view', ...set.mine});
  $('views').replaceChildren(...all.map(v => {
    const b = el('button'), t = tones(v.paper, v.warmth), a = el('span', '', 'Aa'); a.style.cssText = `background:linear-gradient(rgba(0,0,0,${(100 - v.light) / 100 * .95}) 0 0),var(--grain),${css(t.paper)};color:${css(t.ink)}`;
    b.append(a, v.name); b.setAttribute('aria-pressed', [...LOOK, ...FORMAT].every(k => v[k] === undefined || v[k] === set[k])); b.onclick = () => useView(v); return b;
  }));
  $('papers').replaceChildren(...Object.entries(PAPERS).map(([k, p]) => {
    const b = el('button', '', p.name); b.style.cssText = `background:var(--grain),${p.paper};color:${p.ink}`; b.setAttribute('aria-pressed', k === set.paper);
    b.onclick = () => { set.paper = k; drawLook(); redraw(); }; return b;
  }));
  for (const k of ['light', 'warmth', 'grain']) $(k).value = set[k];
  $('trim').checked = set.trim;
  for (const b of $('layout').children) b.setAttribute('aria-pressed', b.dataset.v === set.layout);
}
$('light').oninput = e => { set.light = +e.target.value; applyLight(); persist(); };
$('warmth').oninput = e => { set.warmth = +e.target.value; redraw(); };
$('grain').oninput = e => { set.grain = +e.target.value; redraw(); };
for (const b of $('layout').children) b.onclick = () => { set.layout = b.dataset.v; persist(); drawLook(); layout(); };
$('trim').onchange = async e => { set.trim = e.target.checked; persist(); drawLook(); relayout(); };
for (const k of ['light', 'warmth', 'grain']) $(k).onchange = drawLook;
$('look').onclick = () => { drawLook(); $('lookPanel').showModal(); };
for (const d of document.querySelectorAll('dialog')) { d.querySelector('.close')?.addEventListener('click', () => d.close()); d.addEventListener('click', e => { if (e.target === d) { const r = d.getBoundingClientRect(); if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) d.close(); } }); }

/* keep the screen on while reading */
let lock = null;
async function awake() { try { if (doc && !lock && document.visibilityState === 'visible') { lock = await navigator.wakeLock?.request('screen'); lock?.addEventListener('release', () => lock = null); } } catch {} }
document.addEventListener('visibilitychange', awake);

/* start */
const probe = el('div'); probe.style.cssText = 'position:fixed;height:env(safe-area-inset-top,0px)'; document.body.append(probe);
new ResizeObserver(() => { document.documentElement.style.setProperty('--stpx', probe.offsetHeight); if (doc) layout(); }).observe(probe);
const ios = /iPad|iPhone/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
$('install').hidden = !ios || navigator.standalone || localStorage.getItem('deckle-hint') === '1';
$('hideInstall').onclick = () => { localStorage.setItem('deckle-hint', '1'); $('install').hidden = true; };
drawShelf().catch(e => { console.error(e); $('empty').hidden = false; toast('Storage is unavailable. Private Browsing may be on.', 0); });
navigator.serviceWorker?.register('/sw.js').catch(console.error);
