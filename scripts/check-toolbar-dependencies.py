"""Reject the retired toolbar API (including literal property lookups) in app sources."""
import re
import sys
from pathlib import Path

apps = Path(__file__).resolve().parents[1] / "editor/web-apps/apps"
router = apps / "common/main/lib/component/Mixtbar.js"
legacy = re.compile(r"\bsetTab\b")
native = re.compile(r"\bactivateNativeRibbonTab\b")
extensions = {".js", ".jsx", ".ts", ".tsx", ".mjs", ".cjs", ".vue", ".template", ".html"}
violations = []
for path in apps.rglob("*"):
    if path.suffix not in extensions or not path.is_file():
        continue
    text = path.read_text(encoding="utf-8")
    for rule in ([legacy] if path == router else [legacy, native]):
        for match in rule.finditer(text):
            violations.append(f"{path.relative_to(apps)}:{text.count(chr(10), 0, match.start()) + 1}: {match[0]}")
if violations:
    sys.exit("Toolbar API dependency outside its boundary:\n" + "\n".join(violations))
print("Toolbar source check passed.")
