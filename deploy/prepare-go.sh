#!/bin/sh
set -eu
git_source() { git -c safe.directory=/source -C /source "$@"; }
revision=$(git_source rev-parse HEAD)
dest=/assets/.go-$revision
if [ -s "$dest/studio-amd64" ] && [ -s "$dest/studio-arm64" ]; then exit 0; fi
scratch=$(mktemp -d)
out=$(mktemp -d /assets/.building-go.XXXXXXXX)
trap 'rm -rf "$scratch" "$out"' EXIT
git_source archive HEAD studio/server > "$scratch/source.tar"
tar -xf "$scratch/source.tar" -C "$scratch"
sh "$scratch/studio/server/build.sh" "$out"
chmod 755 "$out"
mv -T "$out" "$dest"
