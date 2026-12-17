#!/bin/sh
# Build once per committed revision. A packaged deployment already has the assets.
set -eu
if [ ! -e /source/.git ]; then
    test -s /assets/current/studio/magicdoc-source.tar.gz || {
        echo 'Missing application assets. Use a MagicDoc checkout or unpack the complete deployment bundle.' >&2
        exit 1
    }
    exit 0
fi

git_source() { git -c safe.directory=/source -C /source "$@"; }
revision=$(git_source rev-parse HEAD)
if [ ! -d "/assets/$revision" ]; then
    scratch=$(mktemp -d)
    staging=$(mktemp -d /assets/.building.XXXXXXXX)
    trap 'rm -rf "$scratch" "$staging"' EXIT
    git_source archive --format=tar.gz --prefix=MagicDoc/ HEAD > "$scratch/source.tar.gz"
    tar -xzf "$scratch/source.tar.gz" -C "$scratch"
    if ! command -v zip >/dev/null; then
        apt-get update
        apt-get install -y --no-install-recommends zip
    fi
    export STUDIO_PREBUILT_DIR="/assets/.go-$revision"
    test -s "$STUDIO_PREBUILT_DIR/studio-amd64"
    test -s "$STUDIO_PREBUILT_DIR/studio-arm64"
    sh "$scratch/MagicDoc/scripts/compile-editor-assets.sh" "$staging"
    mv "$scratch/source.tar.gz" "$staging/studio/magicdoc-source.tar.gz"
    chmod 755 "$staging"
    mv -T "$staging" "/assets/$revision"
fi
link="/assets/.current.$$"
ln -s "$revision" "$link"
mv -Tf "$link" /assets/current
