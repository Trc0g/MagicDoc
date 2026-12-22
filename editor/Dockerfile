ARG BASE_IMAGE
FROM ${BASE_IMAGE}
ARG REVISION
ARG WEB_APPS_COMMIT
LABEL org.opencontainers.image.title="MagicDoc" \
      org.opencontainers.image.source="https://github.com/chaitin/MagicDoc" \
      org.opencontainers.image.revision="${REVISION}" \
      cloud.magicdoc.web-apps.upstream="${WEB_APPS_COMMIT}"
COPY slide-transitions/ /tmp/magicdoc-slide-transitions/
RUN python3 /tmp/magicdoc-slide-transitions/install.py /var/www/euro-office/documentserver/sdkjs/slide && rm -r /tmp/magicdoc-slide-transitions
COPY web-apps/ /var/www/euro-office/documentserver/web-apps/
COPY build-editor-entry.py magicdoc-first-paint.css magicdoc-appearance.css magicdoc-opening.css magicdoc-loading.html /tmp/magicdoc-entry/
RUN python3 /tmp/magicdoc-entry/build-editor-entry.py \
    /var/www/euro-office/documentserver/web-apps/apps /tmp/magicdoc-entry && rm -r /tmp/magicdoc-entry
RUN install -d -m 0700 -o ds -g ds /var/lib/magicdoc/storage
COPY studio/ /srv/studio/
COPY nginx.conf /etc/nginx/includes/ds-studio.conf
ARG TARGETARCH
COPY server/studio-${TARGETARCH} /usr/local/bin/magicdoc-studio
COPY precompress.py /usr/local/bin/magicdoc-precompress.py
COPY server/supervisor.conf /etc/supervisor/conf.d/magicdoc-studio.conf
COPY noto-sans-sc/ /var/www/euro-office/documentserver/core-fonts/noto-sans-sc/
