#!/bin/sh
# Package the prepared frontend and its matching public sources for another server.
set -eu
archive=${1:?usage: sh scripts/package-deploy.sh /path/to/magicdoc-deploy.tar.gz}
case "$archive" in /*) ;; *) archive="$PWD/$archive";; esac
cd "$(dirname "$0")/.."
revision=$(git rev-parse HEAD)
if [ "$(readlink magicdoc-assets/current || true)" != "$revision" ] || [ ! -s "magicdoc-assets/$revision/studio/magicdoc-source.tar.gz" ]; then
    echo 'Prepare the current release first: docker compose -f compose.deploy.yaml -f deploy/compose.source.yaml run --rm prepare' >&2
    exit 1
fi
tmp=$(mktemp "$archive.XXXXXXXX")
trap 'rm -f "$tmp"' EXIT
COPYFILE_DISABLE=1 tar -czf "$tmp" compose.deploy.yaml editor/upstream.env \
    deploy/compose.sh deploy/compose.names.yaml deploy/compose.admin.yaml deploy/compose.oidc.yaml deploy/compose.oidc-ca.yaml deploy/compose.app.yaml \
    deploy/start.sh deploy/init-env.sh deploy/import-workspace.sh scripts/export-workspace.sh \
    README.md studio/README.md docs/admin-api.md docs/storage.md magicdoc-assets/current "magicdoc-assets/$revision"
mv "$tmp" "$archive"
