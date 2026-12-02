#!/bin/sh
set -eu
root=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
cd "$root"
. ./editor/upstream.env
export PRODUCT_VERSION BUILD_NUMBER THEME=euro-office NODE_ENV=production
# Isolate each build context; a removed or renamed output must not survive.
mkdir -p .artifacts
out=$(mktemp -d "$root/.artifacts/build.XXXXXX")
trap 'rm -rf "$out"' EXIT
export BUILD_ROOT="$out"
revision=$(git rev-parse HEAD)
# Build and publish matching sources only. Ignored developer files never enter
# the docker context; release tools consume the tracked tree below.
git archive HEAD | tar -xf - -C "$out"
python3 "$out/scripts/check-toolbar-dependencies.py"
(
 cd "$out/editor/web-apps/build"
 npm ci --include=dev --no-audit --no-fund
 for editor in spreadsheeteditor documenteditor pdfeditor presentationeditor visioeditor; do
   node node_modules/webpack-cli/bin/cli.js --config "webpack.$editor.mjs"
 done
)
( cd "$out/studio" && npm ci --include=dev --no-audit --no-fund && sh build.sh )
context="$out/context"
mkdir "$context"
mv "$out/web-apps" "$context/"
mv "$out/studio/dist" "$context/studio"
git archive --format=tar.gz --prefix=MagicDoc/ HEAD > "$context/studio/magicdoc-source.tar.gz"
cp "$out/studio/nginx.conf" "$context/nginx.conf"
cp -R "$out/studio/markdown" "$context/markdown"
cp -R "$out/editor/slide-transitions" "$context/slide-transitions"
cp -R "$out/editor/fonts/noto-sans-sc" "$context/noto-sans-sc"
cp "$out/editor/build-editor-entry.py" "$context/"
cp "$out/editor/web-apps/apps/documenteditor/main/resources/less/magicdoc-first-paint.css" "$context/"
cp "$out/editor/web-apps/apps/common/main/resources/less/magicdoc-opening.css" "$out/editor/web-apps/apps/common/main/resources/less/magicdoc-loading.html" "$context/"
docker build --build-arg BASE_IMAGE="$BASE_IMAGE" --build-arg REVISION="$revision" \
 --build-arg WEB_APPS_COMMIT="$WEB_APPS_COMMIT" -f "$out/editor/Dockerfile" \
 -t "magicdoc/editor:$revision" -t magicdoc/editor:local "$context"
