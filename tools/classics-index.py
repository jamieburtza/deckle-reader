"""Covers and index for the shelf. Usage: python3 classics-index.py BOOKS_DIR PDF_DIR OUT (needs poppler)."""
import json, os, re, shutil, subprocess, sys
books, pdfs, out = sys.argv[1:4]; os.makedirs(out, exist_ok=True); m = json.load(open(f'{books}/index.json'))
for c in m:
    f = shutil.copy(f'{pdfs}/{c["id"]}.pdf', out); f = f'{out}/{c["id"]}.pdf'; c['bytes'] = os.path.getsize(f); c['mb'] = max(1, round(c['bytes'] / 1e6))
    c['pages'] = int(re.search(r'^Pages:\s+(\d+)', subprocess.run(['pdfinfo', f], capture_output=True, text=True, check=True).stdout, re.M)[1])
    subprocess.run(['pdftoppm', '-jpeg', '-jpegopt', 'quality=82', '-singlefile', '-scale-to-x', '270', '-scale-to-y', '360', '-f', '1', '-l', '1', f, f'{out}/{c["id"]}'], check=True)
json.dump(m, open(f'{out}/index.json', 'w'), ensure_ascii=False, indent=1)
