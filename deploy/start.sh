#!/bin/sh
# Install the matching frontend overlay before the official image starts its services.
set -eu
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
    mkdir -p /srv/magicdoc/markdown
    cp "$release"/markdown/*.py /srv/magicdoc/markdown/
    install -m 0644 "$release/markdown/supervisor.conf" /etc/supervisor/conf.d/magicdoc-markdown.conf
    cp -a "$release/noto-sans-sc" "$root/core-fonts/"
    printf '%s\n' "$release" > "$stamp"
fi
exec /entrypoint.sh "$@"
