# Deckle

A PDF reader for iPad that shows pages on soft, dim, textured paper. Live at https://deckle-reader.netlify.app

Static site with no build step: everything is in `public/`. PDFs are kept in the browser's IndexedDB and never uploaded.

- `app.js`: library, reader, page turning and paper rendering
- `sw.js`: offline cache. Change the `CACHE` name whenever a file in `public/` changes, or installed copies keep the old version.
- `vendor/`: pdf.js 4.10.38 (legacy build), with its character maps and fonts; pdf-lib for exports; perfect-freehand (MIT) for ink strokes
- Handwriting is stored per page in the `ink` store of IndexedDB, as strokes in PDF page units
- The home page lists areas of study (after the PARA method). Areas and their projects are in the `areas` store; a book lists its areas in `areas`, and where it's archived in `shelved`
- Holding the Pencil still opens a quick menu at its tip. iPadOS gives web apps no squeeze or double-tap event.
- `netlify.toml`: publish folder and security headers

Run locally: `npx http-server public`

The classics shelf in `public/classics/` is typeset from public-domain texts by `tools/classics.py` and `tools/classics.js`.

Preview copy with sample books: `sh tools/preview.sh <folder>` writes a standalone version that never touches the live site.
