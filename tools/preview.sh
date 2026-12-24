#!/bin/sh
# Build a preview copy: same app, plus sample books, minus the offline worker.
set -e
cd "$(dirname "$0")/.."
out="$1"; mkdir -p "$out/vendor"
cp public/style.css "$out/"
mkdir -p "$out/classics"; cp public/classics/*.jpg public/classics/index.json "$out/classics/"
cp public/vendor/pdf.min.mjs "$out/vendor/pdf.min.js"
cp public/vendor/pdf.worker.min.mjs "$out/vendor/pdf.worker.min.js"
cp public/vendor/perfect-freehand.min.mjs "$out/vendor/perfect-freehand.min.js"
cp public/vendor/pdf-lib.min.mjs "$out/vendor/pdf-lib.min.js"
grep -v -e 'serviceWorker' public/app.js | sed 's/\.min\.mjs/.min.js/g' | cat - tools/preview-samples.js > "$out/app.js"
grep -v -e 'rel="manifest"' -e 'rel="icon"' -e 'apple-touch-icon' public/index.html | sed 's#<title>Deckle</title>#<title>Deckle preview</title>\n<meta name="claude:search" content="Preview of Deckle, a PDF reader app that shows pages on soft, dim, textured paper. Add PDFs, browse the library, turn pages like a book and adjust paper, light and warmth. Opens with sample books on a dark green shelf.">#' > "$out/index.html"
