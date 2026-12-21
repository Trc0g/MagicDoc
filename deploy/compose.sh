#!/bin/sh
# Keep the original digest reference available for direct Compose pulls.
set -eu
cd "$(dirname "$0")/.."
. ./editor/upstream.env
export PRODUCT_VERSION

prepare_editor() {
    tag="magicdoc/editor:$PRODUCT_VERSION"
    if ! docker image inspect "$BASE_IMAGE" >/dev/null 2>&1; then
        docker pull "$BASE_IMAGE"
    fi
    expected=$(docker image inspect --format '{{.Id}}' "$BASE_IMAGE")
    if current=$(docker image inspect --format '{{.Id}}' "$tag" 2>/dev/null); then
        if [ "$current" != "$expected" ]; then
            echo "Local $tag differs from $BASE_IMAGE. Check the existing tag before upgrading." >&2
            exit 1
        fi
    else
        docker image tag "$BASE_IMAGE" "$tag"
    fi
}

for arg do
    case "$arg" in
        pull) exec docker compose -f compose.deploy.yaml "$@" ;;
        up|create|run) prepare_editor; break ;;
    esac
done
exec docker compose -f compose.deploy.yaml -f deploy/compose.names.yaml "$@"
