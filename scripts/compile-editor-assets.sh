#!/bin/sh
# Compile a clean source snapshot into the overlay used by both deployment paths.
set -eu
out=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
context=${1:?output directory required}
. "$out/editor/upstream.env"
export PRODUCT_VERSION BUILD_NUMBER THEME=euro-office NODE_ENV=production BUILD_ROOT="$out"
mkdir -p "$context"
python3 "$out/scripts/check-toolbar-dependencies.py"
(
 cd "$out/editor/web-apps/build"
 npm ci --include=dev --no-audit --no-fund
 for editor in spreadsheeteditor documenteditor pdfeditor presentationeditor visioeditor; do
   node node_modules/webpack-cli/bin/cli.js --config "webpack.$editor.mjs"
 done
)
( cd "$out/studio" && npm ci --include=dev --no-audit --no-fund && sh build.sh )
mv "$out/web-apps" "$context/"
mv "$out/studio/dist" "$context/studio"
cp "$out/studio/nginx.conf" "$context/nginx.conf"
if [ -n "${STUDIO_PREBUILT_DIR:-}" ]; then
    cp -R "$STUDIO_PREBUILT_DIR" "$context/server"
else
    sh "$out/studio/server/build.sh" "$context/server"
fi
cp -R "$out/editor/slide-transitions" "$context/slide-transitions"
cp -R "$out/editor/fonts/noto-sans-sc" "$context/noto-sans-sc"
cp "$out/editor/precompress.py" "$out/editor/build-editor-entry.py" "$context/"
cp "$out/editor/web-apps/apps/documenteditor/main/resources/less/magicdoc-first-paint.css" "$context/"
cp "$out/editor/web-apps/apps/common/main/resources/less/magicdoc-appearance.css" "$out/editor/web-apps/apps/common/main/resources/less/magicdoc-opening.css" "$out/editor/web-apps/apps/common/main/resources/less/magicdoc-loading.html" "$context/"
