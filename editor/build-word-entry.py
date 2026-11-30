"""Inline first-paint CSS in the matching upstream, already-inlined release HTML.

Keep the base image's embedded SDK bootstrap, SVG sprites and CSP untouched.
Fail explicitly if an upstream upgrade changes the entry structure.
"""
from pathlib import Path
import sys

directory, stylesheet = map(Path, sys.argv[1:])
style = stylesheet.read_bytes()
for name in ("index.html", "index_loader.html"):
    entry = directory / name
    html = entry.read_bytes()
    if html.count(b"</head>") != 1 or b'magicdoc-first-paint' in html:
        raise ValueError(f"Unexpected desktop word bootstrap: {entry}")
    entry.write_bytes(html.replace(b"</head>", b'<style id="magicdoc-first-paint">\n'
                                   + style + b"\n</style>\n</head>"))
    # Never serve a precompressed copy of an older entry.
    for suffix in (".gz", ".br"):
        Path(str(entry) + suffix).unlink(missing_ok=True)
