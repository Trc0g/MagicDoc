#!/bin/sh
# Run after stopping the old writer. Never mount a live backup in a public directory.
set -eu
umask 077
db=${1:?Usage: sh deploy/import-workspace.sh /private/path/workspace.sqlite3}
case "$db" in /*) ;; *) db=$PWD/$db;; esac
cd "$(dirname "$0")/.."
test -f "$db"
test -s magicdoc-assets/current/server/studio-amd64
test -s magicdoc-assets/current/server/studio-arm64
scratch=$(mktemp -d)
trap 'rm -r "$scratch"' EXIT
sh scripts/export-workspace.sh "$db" > "$scratch/workspace.json"
docker compose -f compose.deploy.yaml run --rm --no-deps -T --entrypoint /bin/sh editor \
    -c 'install -m 0700 "/opt/magicdoc-assets/current/server/studio-$(dpkg --print-architecture)" /tmp/studio-import && exec /tmp/studio-import import' < "$scratch/workspace.json"
