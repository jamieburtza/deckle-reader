# Deckle

A PDF reader for iPad that shows pages on soft, dim, textured paper. Live at https://deckle-reader.netlify.app

Static site with no build step: everything is in `public/`. PDFs are kept in the browser's IndexedDB and never uploaded.

- `app.js`: library, reader, page turning and paper rendering
- `sw.js`: offline cache. Change the `CACHE` name whenever a file in `public/` changes, or installed copies keep the old version.
- `vendor/`: pdf.js 4.10.38 (legacy build), with its character maps and fonts
- `netlify.toml`: publish folder and security headers

Run locally: `npx http-server public`

Preview copy with sample books: `sh tools/preview.sh <folder>` writes a standalone version that never touches the live site.
