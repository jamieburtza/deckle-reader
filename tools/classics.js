// Print the HTML books to PDF. Usage: node classics.js HTML_DIR OUT_DIR [id...]
const {chromium} = require('playwright'), fs = require('fs'), path = require('path');
const [dir, out, ...only] = process.argv.slice(2);
(async () => {
  const meta = JSON.parse(fs.readFileSync(path.join(dir, 'index.json'))), ids = only.length ? only : meta.map(m => m.id), b = await chromium.launch();
  const ctx = await b.newContext({javaScriptEnabled: false, offline: true}); fs.mkdirSync(out, {recursive: true});
  const work = async () => { for (let id; (id = ids.shift());) { const p = await ctx.newPage(), t = Date.now(); await p.goto('file://' + path.resolve(dir, id + '.html')); await p.pdf({path: path.join(out, id + '.pdf'), preferCSSPageSize: true, printBackground: true, outline: true, tagged: true, timeout: 0}); console.log(id, (fs.statSync(path.join(out, id + '.pdf')).size / 1e6).toFixed(1) + ' MB', Date.now() - t + ' ms'); await p.close(); } };
  await Promise.all([work(), work(), work()]); await b.close();
})();
