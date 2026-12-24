
/* ---------- preview only: sample books made in the browser ---------- */
function samplePdf(title, author, rgbFill, dark, text, pages) {
  const esc = s => s.replace(/[\\()]/g, '\\$&'), objs = [], add = s => objs.push(s), W = 420, H = 595;
  const wrap = (s, n) => s.split(' ').reduce((l, w) => { (l.at(-1) + ' ' + w).trim().length > n ? l.push(w) : l[l.length - 1] = (l.at(-1) + ' ' + w).trim(); return l; }, ['']);
  add('<</Type/Catalog/Pages 2 0 R>>'); add(''); add('<</Type/Font/Subtype/Type1/BaseFont/Times-Roman>>');
  const kids = [], lines = [...wrap(text, 58), ''];
  for (let p = 0; p < pages; p++) {
    let c;
    if (!p) c = `${rgbFill} rg 0 0 ${W} ${H} re f ${dark ? '1 1 1' : '0.1 0.1 0.1'} rg BT /F 40 Tf 44 TL 40 470 Td ${wrap(title, 16).map(l => `(${esc(l)}) Tj T*`).join(' ')} ET BT /F 18 Tf 40 60 Td (${esc(author)}) Tj ET`;
    else c = `BT /F 13 Tf 19 TL 52 520 Td ${Array.from({length: 24}, (_, i) => `(${esc(lines[((p - 1) * 24 + i) % lines.length])}) Tj T*`).join(' ')} ET BT /F 11 Tf 205 36 Td (${p + 1}) Tj ET`;
    add(`<</Length ${c.length}>>\nstream\n${c}\nendstream`);
    add(`<</Type/Page/Parent 2 0 R/MediaBox[0 0 ${W} ${H}]/Resources<</Font<</F 3 0 R>>>>/Contents ${objs.length} 0 R>>`); kids.push(objs.length + ' 0 R');
  }
  objs[1] = `<</Type/Pages/Count ${pages}/Kids[${kids.join(' ')}]>>`;
  let out = '%PDF-1.4\n'; const at = objs.map((o, i) => { const n = out.length; out += `${i + 1} 0 obj\n${o}\nendobj\n`; return n; }), x = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${at.map(n => String(n).padStart(10, '0') + ' 00000 n \n').join('')}trailer<</Size ${objs.length + 1}/Root 1 0 R>>\nstartxref\n${x}\n%%EOF`;
  return new File([out], title + '.pdf', {type: 'application/pdf'});
}
const SAMPLES = [
  ['Walden', 'Henry David Thoreau', '0.27 0.42 0.33', 1, 'When I wrote the following pages, or rather the bulk of them, I lived alone, in the woods, a mile from any neighbor, in a house which I had built myself, on the shore of Walden Pond, in Concord, Massachusetts, and earned my living by the labor of my hands only.', 48, 1],
  ['Frankenstein', 'Mary Shelley', '0.16 0.2 0.3', 1, 'You will rejoice to hear that no disaster has accompanied the commencement of an enterprise which you have regarded with such evil forebodings. I arrived here yesterday, and my first task is to assure my dear sister of my welfare and increasing confidence in the success of my undertaking.', 62, 62],
  ['The Time Machine', 'H. G. Wells', '0.86 0.62 0.24', 0, 'The Time Traveller (for so it will be convenient to speak of him) was expounding a recondite matter to us. His pale grey eyes shone and twinkled, and his usually pale face was flushed and animated.', 30, 1],
  ['A Tale of Two Cities', 'Charles Dickens', '0.55 0.18 0.17', 1, 'It was the best of times, it was the worst of times, it was the age of wisdom, it was the age of foolishness, it was the epoch of belief, it was the epoch of incredulity, it was the season of Light, it was the season of Darkness, it was the spring of hope, it was the winter of despair.', 80, 24],
  ['Pride and Prejudice', 'Jane Austen', '0.93 0.88 0.8', 0, 'It is a truth universally acknowledged, that a single man in possession of a good fortune, must be in want of a wife. However little known the feelings or views of such a man may be on his first entering a neighbourhood, this truth is so well fixed in the minds of the surrounding families, that he is considered the rightful property of some one or other of their daughters.', 72, 9],
  ['Alice in Wonderland', 'Lewis Carroll', '0.36 0.58 0.68', 1, 'Alice was beginning to get very tired of sitting by her sister on the bank, and of having nothing to do: once or twice she had peeped into the book her sister was reading, but it had no pictures or conversations in it.', 36, 1],
  ['Moby-Dick', 'Herman Melville', '0.13 0.33 0.4', 1, 'Call me Ishmael. Some years ago - never mind how long precisely - having little or no money in my purse, and nothing particular to interest me on shore, I thought I would sail about a little and see the watery part of the world. It is a way I have of driving off the spleen and regulating the circulation.', 90, 31],
];
// The preview frame has no share sheet, so save the file there instead.
sendFile = async file => { const d = await window.claude?.use('downloads'); if (!d) return toast('Sharing works in the live app, not in this view of the preview.', 5000); await d.save({filename: file.name, data: file}); };
// Books can't be served from the preview, only listed.
getClassic = async c => { toast(`In the live app, this adds ${c.title} and opens it.`, 4000); };
$('note').textContent = 'Preview with sample books. Nothing here touches your live library.'; $('note').hidden = false; $('install').hidden = true;
if (!(await books()).length) {
  await addFiles(SAMPLES.map(a => samplePdf(...a)));
  for (const b of await books()) { const i = SAMPLES.findIndex(a => a[0] === b.title); if (i < 0) continue; b.page = SAMPLES[i][6]; b.read = b.page > 1; b.opened = Date.now() - (SAMPLES.length - i) * 1e6; await saveBook(b); }
}
if (!(await loadAreas()).length && (await books()).some(b => b.title === 'Walden')) {
  // sample areas, to show how books link them
  const lib = await books(), id = t => lib.find(b => b.title === t)?.id, put = async (ts, a, old = []) => { for (const b of lib) if (ts.includes(b.title)) { (b.areas ??= []).push(a); if (old.includes(b.title)) (b.shelved ??= []).push(a); await saveBook(b); } };
  const A = [['s1', 'Nature and science', 'nature', 'How things work, by looking closely.', [
      {id: 'p1', name: 'How do we decide what counts as alive?', about: 'Where the line sits between made and living things.', steps: [{text: 'Read Frankenstein, chapters 1 to 5', done: true}, {text: 'List what each book says makes something alive', done: true}, {text: 'Compare that with a real definition', done: false}, {text: 'Write one page in my own words', done: false}], books: [id('Frankenstein'), id('The Time Machine')], notes: 'Shelley seems less worried about the science than about who looks after the thing once it exists.', at: 1},
      {id: 'p2', name: 'Draw a tide chart from memory', about: '', steps: [], books: [], notes: '', at: 2, archived: true}]],
    ['s2', 'Philosophy', 'mind', 'How to think, and how to live.', [{id: 'p3', name: 'What is a simple life?', about: 'And would I actually want one?', steps: [{text: 'Mark every place Thoreau counts a cost', done: false}], books: [id('Walden')], notes: '', at: 3}]],
    ['s3', 'Poetry and story', 'story', 'Myths, poems and the people in them.', []], ['s4', 'History and power', 'power', 'How people rule, and are ruled.', []]];
  for (const [i, [aid, name, kind, about, projects]] of A.entries()) await saveArea({id: aid, name, kind, about, at: i, projects});
  await put(['Frankenstein', 'The Time Machine', 'Walden', 'Moby-Dick'], 's1', ['Moby-Dick']); await put(['Walden', 'Frankenstein'], 's2');
  await put(['Moby-Dick', 'Alice in Wonderland', 'Pride and Prejudice', 'Frankenstein'], 's3'); await put(['A Tale of Two Cities'], 's4');
  drawShelf();
}
