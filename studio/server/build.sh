#!/bin/sh
set -eu
dest=${1:?absolute output directory required}
mkdir -p "$dest"
cd "$(dirname "$0")"
for arch in amd64 arm64; do
  CGO_ENABLED=0 GOOS=linux GOARCH=$arch go build -tags nodynamic -mod=readonly -trimpath -ldflags="-s -w" -o "$dest/studio-$arch" .
done
cp supervisor.conf "$dest/"
