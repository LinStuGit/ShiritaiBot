#!/usr/bin/env bash
set -euo pipefail

if [[ ${1:-} == --help || ${1:-} == -h ]]; then
    cat <<'HELP'
Usage: bash scripts/deploy-docker.sh  (from the source tree)
       bash deploy-docker.sh          (downloaded separately, or piped to bash -s)
Requires Linux, a running Docker Engine and Compose with up --wait support.
A standalone run also requires curl, Git and flock. It deploys the latest
official release and updates a clean release checkout on later runs.
Optional environment variables:
  SHIRITAI_DOCKER_DIR      Standalone checkout (default: ${XDG_DATA_HOME:-~/.local/share}/shiritaibot-docker)
  SHIRITAI_DATA_DIR        Persistent data directory (default: ./.local/docker-data)
  SHIRITAI_PORT            Local WebUI port (default: 8765)
  SHIRITAI_ALLOWED_HOSTS   Space-separated reverse-proxy hosts
HELP
    exit 0
fi
if (( $# )); then
    printf 'Unknown argument: %s\n' "$1" >&2
    exit 2
fi

if [[ $(uname -s) != Linux ]]; then
    printf 'This Docker deployment requires Linux host networking.\n' >&2
    exit 1
fi
if ! docker compose version >/dev/null 2>&1; then
    printf 'Docker and the Docker Compose plugin are required.\n' >&2
    exit 1
fi
if [[ $(docker compose up --help) != *--wait-timeout* ]]; then
    printf 'Update Docker Compose to a version supporting up --wait-timeout.\n' >&2
    exit 1
fi
if ! docker info >/dev/null 2>&1; then
    printf 'Cannot connect to Docker Engine. Start Docker and check your Docker permissions.\n' >&2
    exit 1
fi

deploy_checkout() {
    local checkout=${SHIRITAI_DOCKER_DIR:-${XDG_DATA_HOME:-$HOME/.local/share}/shiritaibot-docker}
    local project=https://github.com/ShiritaiBot-Devs/ShiritaiBot
    local tool origin release_url tag release_commit status file
    for tool in git curl flock; do
        if ! command -v "$tool" >/dev/null; then
            printf 'Standalone deployment requires %s.\n' "$tool" >&2
            exit 1
        fi
    done
    release_url=$(curl --fail --silent --show-error --head --location --retry 2 \
        --output /dev/null --write-out '%{url_effective}' "$project/releases/latest")
    tag=${release_url#"$project/releases/tag/"}
    tag=${tag//%2[Bb]/+}
    if [[ $tag == "$release_url" || ! $tag =~ ^[a-zA-Z0-9][a-zA-Z0-9._+-]{0,99}$ ]]; then
        printf 'Could not identify a published release at %s/releases/latest.\n' "$project" >&2
        exit 1
    fi
    mkdir -p -- "$checkout"
    cd -P -- "$checkout"
    # Lock the directory itself so it remains empty for a first git clone.
    exec 9<.
    if ! flock -n 9; then
        printf 'Another deployment is using %s. Retry when it finishes.\n' "$PWD" >&2
        exit 1
    fi
    if [[ -z $(ls -A) ]]; then
        git clone --depth 1 --branch "$tag" -- "$project.git" .
    else
        origin=$(git config --local --get remote.origin.url 2>/dev/null || true)
        if [[ $(git rev-parse --show-toplevel 2>/dev/null) != "$PWD" ]] ||
           [[ ${origin%.git} != "$project" && ${origin%.git} != git@github.com:ShiritaiBot-Devs/ShiritaiBot ]]; then
            printf 'Choose an empty SHIRITAI_DOCKER_DIR or an existing ShiritaiBot checkout: %s\n' "$PWD" >&2
            exit 1
        fi
        if git symbolic-ref -q HEAD >/dev/null || ! git describe --exact-match --tags HEAD >/dev/null 2>&1; then
            printf 'Expected a detached release tag in %s. Choose an empty SHIRITAI_DOCKER_DIR for a release installation.\n' "$PWD" >&2
            exit 1
        fi
        status=$(git status --porcelain --untracked-files=normal)
        if [[ -n $status ]]; then
            printf 'The release checkout has local changes. Save them before deploying: %s\n' "$PWD" >&2
            exit 1
        fi
        git fetch --depth 1 --no-tags origin "refs/tags/$tag:refs/tags/$tag"
    fi
    release_commit=$(git rev-parse --verify "refs/tags/$tag^{commit}")
    for file in Dockerfile compose.yaml scripts/docker-entrypoint.sh scripts/deploy-docker.sh; do
        if ! git cat-file -e "$release_commit:$file"; then
            printf 'Release %s lacks %s and cannot be deployed with Docker.\n' "$tag" "$file" >&2
            exit 1
        fi
    done
    git checkout --detach --no-overwrite-ignore "$release_commit"
    printf 'Deploying release %s from %s\n' "$tag" "$PWD"
    exec bash scripts/deploy-docker.sh
}

script=${BASH_SOURCE[0]:-}
source_root=''
if [[ -n $script ]]; then
    source_root=$(cd -- "$(dirname -- "$script")/.." && pwd -P)
fi
if [[ -n $script && $script -ef "$source_root/scripts/deploy-docker.sh" &&
      -f "$source_root/compose.yaml" && -f "$source_root/src/shiritaibot/cli.py" ]]; then
    cd -- "$source_root"
else
    deploy_checkout
fi

export SHIRITAI_UID="$(id -u)" SHIRITAI_GID="$(id -g)"
export SHIRITAI_DATA_DIR="${SHIRITAI_DATA_DIR:-./.local/docker-data}"
export SHIRITAI_PORT="${SHIRITAI_PORT:-8765}"
if [[ ! "$SHIRITAI_PORT" =~ ^[1-9][0-9]{0,4}$ ]] || (( SHIRITAI_PORT > 65535 )); then
    printf 'SHIRITAI_PORT must be between 1 and 65535.\n' >&2
    exit 2
fi
umask 077
mkdir -p -- "$SHIRITAI_DATA_DIR"
if [[ ! -w "$SHIRITAI_DATA_DIR" ]]; then
    printf 'The data directory must be writable: %s\n' "$SHIRITAI_DATA_DIR" >&2
    exit 1
fi
printf 'Deployment directory: %s\n' "$PWD"
if ! docker compose up --detach --build --wait --wait-timeout 300; then
    printf 'Deployment did not become healthy. Inspect it with docker compose logs bot.\n' >&2
    exit 1
fi
printf 'WebUI: http://127.0.0.1:%s\n' "$SHIRITAI_PORT"
printf 'Admin token: docker compose exec bot shiritaibot token --home /data\n'
