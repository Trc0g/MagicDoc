ARG BASE_IMAGE
FROM ${BASE_IMAGE}
ARG REVISION
ARG WEB_APPS_COMMIT
LABEL org.opencontainers.image.title="MagicDoc" \
      org.opencontainers.image.source="https://github.com/chaitin/MagicDoc" \
      org.opencontainers.image.revision="${REVISION}" \
      cloud.magicdoc.web-apps.upstream="${WEB_APPS_COMMIT}"
COPY web-apps/ /var/www/euro-office/documentserver/web-apps/
COPY build-word-entry.py magicdoc-first-paint.css magicdoc-loading.html /tmp/magicdoc-entry/
RUN python3 /tmp/magicdoc-entry/build-word-entry.py \
    /var/www/euro-office/documentserver/web-apps/apps/documenteditor/main \
    /tmp/magicdoc-entry/magicdoc-first-paint.css && rm -r /tmp/magicdoc-entry
COPY studio/ /srv/studio/
COPY nginx.conf /etc/nginx/includes/ds-studio.conf
