#!/bin/sh
set -eu
root=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
cd "$root"
. ./editor/upstream.env
# Isolate each build context; a removed or renamed output must not survive.
mkdir -p .artifacts
out=$(mktemp -d "$root/.artifacts/build.XXXXXX")
trap 'rm -rf "$out"' EXIT
revision=$(git rev-parse HEAD)
# Build and publish matching sources only. Ignored developer files never enter
# the docker context; release tools consume the tracked tree below.
git archive HEAD | tar -xf - -C "$out"
context="$out/context"
sh "$out/scripts/compile-editor-assets.sh" "$context"
git archive --format=tar.gz --prefix=MagicDoc/ HEAD > "$context/studio/magicdoc-source.tar.gz"
docker build --build-arg BASE_IMAGE="$BASE_IMAGE" --build-arg REVISION="$revision" \
 --build-arg WEB_APPS_COMMIT="$WEB_APPS_COMMIT" -f "$out/editor/Dockerfile" \
 -t "magicdoc/editor:$revision" -t magicdoc/editor:local "$context"
