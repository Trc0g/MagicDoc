ARG BASE_IMAGE
FROM ${BASE_IMAGE}
ARG REVISION
ARG WEB_APPS_COMMIT
LABEL org.opencontainers.image.title="MagicDoc" \
      org.opencontainers.image.source="https://github.com/chaitin/MagicDoc" \
      org.opencontainers.image.revision="${REVISION}" \
      cloud.magicdoc.web-apps.upstream="${WEB_APPS_COMMIT}"
COPY web-apps/ /var/www/euro-office/documentserver/web-apps/
COPY studio/ /srv/studio/
COPY nginx.conf /etc/nginx/includes/ds-studio.conf
