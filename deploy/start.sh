#!/bin/sh
# Install the matching frontend overlay before the official image starts its services.
set -eu
if [ -n "${MAGICDOC_OIDC_ISSUER:-}" ] && [ -z "${MAGICDOC_OIDC_CLIENT_SECRET_FILE:-}" ]; then
    echo "OIDC issuer configured. Include deploy/compose.oidc.yaml when starting MagicDoc." >&2
    exit 1
fi
release=$(readlink -f /opt/magicdoc-assets/current)
test -s "$release/studio/magicdoc-source.tar.gz"
root=/var/www/euro-office/documentserver
baseline=/opt/magicdoc-vendor
stamp=/opt/magicdoc-installed
if [ "$(cat "$stamp" 2>/dev/null || true)" != "$release" ]; then
    cd "$root"
    # Preserve clean inputs once, so an interrupted installation can be retried.
    if [ ! -d "$baseline" ]; then
        saved=$(mktemp -d)
        cp --parents sdkjs/slide/sdk-all-min.js sdkjs/slide/sdk-all.js "$saved"
        for app in documenteditor spreadsheeteditor presentationeditor pdfeditor visioeditor; do
            cp --parents "web-apps/apps/$app/main/index.html" "web-apps/apps/$app/main/index_loader.html" "$saved"
        done
        mv "$saved" "$baseline"
    fi
    cp -a "$baseline"/sdkjs "$baseline"/web-apps "$root/"
    python3 "$release/slide-transitions/install.py" "$root/sdkjs/slide"
    cp -a "$release/web-apps/." "$root/web-apps/"
    python3 "$release/build-editor-entry.py" "$root/web-apps/apps" "$release"
    ln -sfnT "$release/studio" /srv/studio
    install -m 0644 "$release/nginx.conf" /etc/nginx/includes/ds-studio.conf
    arch=$(dpkg --print-architecture)
    install -m 0755 "$release/server/studio-$arch" /usr/local/bin/magicdoc-studio
    install -m 0644 "$release/server/supervisor.conf" /etc/supervisor/conf.d/magicdoc-studio.conf
    cp -a "$release/noto-sans-sc" "$root/core-fonts/"
    printf '%s\n' "$release" > "$stamp"
fi
if [ -n "${MAGICDOC_OIDC_CLIENT_SECRET_FILE:-}" ]; then
    test -x /usr/local/bin/magicdoc-studio || { echo "Release does not support OIDC" >&2; exit 1; }
    install -d -m 0700 -o ds -g ds /run/magicdoc-oidc
    test -s /run/secrets/magicdoc_oidc_secret || { echo "Missing OIDC client secret" >&2; exit 1; }
    install -m 0400 -o ds -g ds /run/secrets/magicdoc_oidc_secret "$MAGICDOC_OIDC_CLIENT_SECRET_FILE"
fi
exec /entrypoint.sh "$@"
