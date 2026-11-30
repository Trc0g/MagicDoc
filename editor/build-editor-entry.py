"""Inline first-paint CSS in the matching upstream, already-inlined release HTML.

Keep the base image's embedded SDK bootstrap, SVG sprites and CSP untouched.
Fail explicitly if an upstream upgrade changes the entry structure.
"""
from pathlib import Path
import sys

directory, assets = map(Path, sys.argv[1:])
shared = (assets / "magicdoc-opening.css").read_bytes()
template = (assets / "magicdoc-loading.html").read_bytes()
labels = {"documenteditor":"文档","spreadsheeteditor":"表格","presentationeditor":"演示","pdfeditor":"PDF","visioeditor":"图页"}
for entry in (directory / app / "main" / filename
              for app in labels
              for filename in ("index.html", "index_loader.html")):
    word = entry.parent.parent.name == "documenteditor"
    style = shared + ((assets / "magicdoc-first-paint.css").read_bytes() if word else b"")
    scene = template.replace(b"{{label}}", ("正在打开"+labels[entry.parent.parent.name]).encode())
    html = entry.read_bytes()
    if html.count(b"</head>") != 1 or b'magicdoc-first-paint' in html:
        raise ValueError(f"Unexpected desktop editor bootstrap: {entry}")
    anchor = b'<div id="viewport"'
    if html.count(anchor) != 1:
        raise ValueError(f"Unexpected desktop editor viewport: {entry}")
    entry.write_bytes(html.replace(anchor, scene + b"\n" + anchor).replace(b"</head>", b'<style id="magicdoc-first-paint">\n'
                                   + style + b"\n</style>\n</head>"))
    # Never serve a precompressed copy of an older entry.
    for suffix in (".gz", ".br"):
        Path(str(entry) + suffix).unlink(missing_ok=True)
