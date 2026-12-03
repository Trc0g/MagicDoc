#!/bin/sh
# Keep one set of credentials for the lifetime of the service volumes.
set -eu
cd "$(dirname "$0")/.."
umask 077
touch .env
chmod 600 .env
for key in MAGICDOC_DB_PASSWORD MAGICDOC_AMQP_PASSWORD MAGICDOC_REDIS_PASSWORD; do
    if ! grep -Eq "^[[:space:]]*(export[[:space:]]+)?${key}[[:space:]]*=" .env; then
        value=$(od -An -N32 -tx1 /dev/urandom | tr -d ' \n')
        [ "${#value}" -eq 64 ]
        printf '\n%s=%s\n' "$key" "$value" >> .env
    fi
done
