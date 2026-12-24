const CACHE = 'deckle-v4';
const F = ['FoxitDingbats.pfb','FoxitFixed.pfb','FoxitFixedBold.pfb','FoxitFixedBoldItalic.pfb','FoxitFixedItalic.pfb','FoxitSerif.pfb','FoxitSerifBold.pfb','FoxitSerifBoldItalic.pfb','FoxitSerifItalic.pfb','FoxitSymbol.pfb','LiberationSans-Bold.ttf','LiberationSans-BoldItalic.ttf','LiberationSans-Italic.ttf','LiberationSans-Regular.ttf'];
const SHELL = ['/', '/style.css', '/app.js', '/manifest.webmanifest', '/icons/180.png', '/classics/index.json', '/vendor/pdf.min.mjs', '/vendor/pdf.worker.min.mjs', '/vendor/pdf-lib.min.mjs', '/vendor/perfect-freehand.min.mjs', ...F.map(f => '/vendor/standard_fonts/' + f), ...'leonardo vasari ovid dante prince plato aurelius seneca montaigne darwin candle emerson'.split(' ').map(i => `/classics/${i}.jpg`)];
self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL.map(u => new Request(u, {cache: 'reload'})))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin || u.pathname.endsWith('.pdf')) return; // books go to the library, not the cache
  const key = e.request.mode === 'navigate' ? '/' : e.request;
  e.respondWith((async () => {
    const c = await caches.open(CACHE), hit = await c.match(key);
    if (hit) return hit;
    const r = await fetch(e.request);
    if (r.ok) c.put(key, r.clone()).catch(() => {});
    return r;
  })());
});
