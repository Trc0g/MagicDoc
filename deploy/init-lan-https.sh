#!/bin/sh
# Issue an IP SAN certificate. Never mount the CA signing key in a container.
set -eu
cd "$(dirname "$0")/.."
ip=${1:?Pass the LAN IPv4 address}
case "$ip" in *[!0-9.]*|'') exit 2;; esac
test ! -e .env.https || { echo "Existing .env.https, refusing overwrite" >&2; exit 1; }
umask 077
dir=.env.magicdoc-tls
mkdir "$dir"
(
 cd "$dir"
 openssl req -new -newkey ec -pkeyopt ec_paramgen_curve:P-256 -nodes -x509 -days 1825 -sha256 \
   -subj "/CN=MagicDoc LAN CA $ip" -keyout ca.key -out ca.crt \
   -addext 'basicConstraints=critical,CA:TRUE,pathlen:0' -addext 'keyUsage=critical,keyCertSign,cRLSign'
 openssl req -new -newkey ec -pkeyopt ec_paramgen_curve:P-256 -nodes \
   -subj "/CN=$ip" -keyout server.key -out server.csr
 printf '%s\n' 'basicConstraints=critical,CA:FALSE' 'keyUsage=critical,digitalSignature' \
   'extendedKeyUsage=serverAuth' "subjectAltName=IP:$ip" >server.ext
 openssl x509 -req -in server.csr -CA ca.crt -CAkey ca.key -CAcreateserial -days 365 -sha256 \
   -extfile server.ext -out server.crt
 openssl verify -CAfile ca.crt -purpose sslserver -verify_ip "$ip" server.crt
 chmod 644 ca.crt server.crt
)
printf 'MAGICDOC_TLS_IP=%s\n' "$ip" >.env.https
