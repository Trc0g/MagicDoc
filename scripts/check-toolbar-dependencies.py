"""Reject retired toolbar APIs and browser dropdowns in desktop UI sources."""
import re
import sys
from pathlib import Path

apps = Path(__file__).resolve().parents[1] / "editor/web-apps/apps"
router = apps / "common/main/lib/component/Mixtbar.js"
legacy = re.compile(r"\bsetTab\b")
native = re.compile(r"\bactivateNativeRibbonTab\b")
dropdown = re.compile(r"""<(?:select|datalist)\b|\b(?:createElement|el|element)\(\s*['"](?:select|datalist)['"]|\bnew\s+Option\s*\(""", re.I)
extensions = {".js", ".jsx", ".ts", ".tsx", ".mjs", ".cjs", ".vue", ".template", ".html"}
violations = []
for path in apps.rglob("*"):
    if path.suffix not in extensions or not path.is_file():
        continue
    text = path.read_text(encoding="utf-8")
    for rule in [legacy, native]:
        for match in rule.finditer(text):
            violations.append(f"{path.relative_to(apps)}:{text.count(chr(10), 0, match.start()) + 1}: {match[0]}")
studio = apps.parents[2] / "studio/src"
for root in [studio, *apps.glob("*/main/app"), apps / "common/main/lib", apps / "richtexteditor", apps / "markdowneditor"]:
    for path in root.rglob("*"):
        if path.suffix in extensions and path.is_file():
            text = path.read_text(encoding="utf-8")
            for match in dropdown.finditer(text):
                violations.append(f"{path.relative_to(apps.parents[2])}:{text.count(chr(10), 0, match.start()) + 1}: {match[0]}")
if violations:
    sys.exit("Toolbar API dependency outside its boundary:\n" + "\n".join(violations))
print("Toolbar source check passed.")
