#!/bin/sh
# Install the matching frontend overlay before the official image starts its services.
set -eu
if [ -n "${MAGICDOC_OIDC_ISSUER:-}" ] && [ -z "${MAGICDOC_OIDC_CLIENT_SECRET_FILE:-}" ]; then
    echo "OIDC issuer configured. Include deploy/compose.oidc.yaml when starting MagicDoc." >&2
    exit 1
fi
install -d -m 0700 -o ds -g ds /var/lib/magicdoc/storage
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
    if [ -f "$release/precompress.py" ]; then
        install -m 0644 "$release/precompress.py" /usr/local/bin/magicdoc-precompress.py
    fi
    install -m 0644 "$release/server/supervisor.conf" /etc/supervisor/conf.d/magicdoc-studio.conf
    cp -a "$release/noto-sans-sc" "$root/core-fonts/"
    printf '%s\n' "$release" > "$stamp"
fi
if [ -n "${MAGICDOC_OIDC_CLIENT_SECRET_FILE:-}" ]; then
    test -x /usr/local/bin/magicdoc-studio || { echo "Release does not support OIDC" >&2; exit 1; }
    install -d -m 0700 -o ds -g ds /run/magicdoc-oidc
    secret=/run/secrets/magicdoc_oidc_secret
    # Compose may omit the mount for an explicitly empty environment secret.
    if [ ! -s "$secret" ]; then
        echo "OIDC client secret unavailable. Sign-in can start, but sessions and data access are disabled." >&2
        secret=/dev/null
    fi
    install -m 0400 -o ds -g ds "$secret" "$MAGICDOC_OIDC_CLIENT_SECRET_FILE"
fi
if [ -n "${MAGICCHAT_APP_SECRET_FILE:-}" ]; then
    if [ -z "${MAGICDOC_OIDC_CLIENT_SECRET_FILE:-}" ] || [ ! -s /run/secrets/magicchat_app_secret ]; then
        echo "MagicChat app requires deploy/compose.oidc.yaml and MAGICCHAT_APP_SECRET." >&2
        exit 1
    fi
    install -m 0400 -o ds -g ds /run/secrets/magicchat_app_secret "$MAGICCHAT_APP_SECRET_FILE"
fi
# A TLS-terminating proxy may omit X-Forwarded-Proto on WebSocket upgrades.
# DocumentServer uses $the_scheme for redirects and signed Editor.bin URLs.
# Match only the configured public host, leaving local HTTP callbacks alone.
origin_conf=/etc/nginx/includes/ds-magicdoc-origin.conf
case "${MAGICDOC_OIDC_ORIGIN:-}" in
    https://*)
        python3 - "$MAGICDOC_OIDC_ORIGIN" > "$origin_conf" <<'PYTHON'
import re
import sys
from urllib.parse import urlsplit

host = urlsplit(sys.argv[1]).hostname
if not host or not re.fullmatch(r'[a-z0-9_.:-]+', host):
    raise SystemExit("Invalid MagicDoc public host")
if ':' in host:
    host = f'[{host}]'
print(f'if ($host = "{host}") {{ set $the_scheme https; }}')
PYTHON
        ;;
    *) rm -f "$origin_conf" ;;
esac
# The official entrypoint generates http://localhost/example/ URLs for both
# conversion and save callbacks. Its TLS template omits the example proxy on
# the loopback HTTP server. Keep the public TLS server and its ACLs unchanged.
if [ -n "${SSL_CERTIFICATE_PATH:-}" ] && [ -n "${SSL_KEY_PATH:-}" ]; then
    template=/etc/euro-office/documentserver/nginx/ds-ssl.conf.tmpl
    python3 - "$template" <<'PYTHON'
from pathlib import Path
import sys

template = Path(sys.argv[1])
source = template.read_text()
anchor = '  include /etc/nginx/includes/ds-docservice.conf;'
proxy = '\n'.join(f'  location = /example/{route} {{ proxy_pass http://example/{route}; }}'
                  for route in ('download', 'track'))
block = source.split(anchor, 1)[0].rsplit('server {', 1)[-1]
if source.count(anchor) != 1 or 'listen 127.0.0.1:80;' not in block or '}' in block:
    raise SystemExit("Unexpected DocumentServer loopback nginx configuration")
if anchor + '\n' + proxy not in source:
    template.write_text(source.replace(anchor, anchor + '\n' + proxy))
PYTHON
fi
exec /entrypoint.sh "$@"
