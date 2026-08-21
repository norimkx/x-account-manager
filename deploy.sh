#!/usr/bin/env bash
# Deploys this repo's git-tracked files to DEPLOY_DIR, replacing its contents.
set -euo pipefail

DEPLOY_DIR="${DEPLOY_DIR:-/mnt/c/Users/norim/AppData/Local/Programs/x-account-manager/}"

cd "$(dirname "${BASH_SOURCE[0]}")"

rm -rf "$DEPLOY_DIR"
mkdir -p "$DEPLOY_DIR"

git ls-files -z | tar --null -T - -cf - | tar -xf - -C "$DEPLOY_DIR"

file_count=$(git ls-files | wc -l)
echo "Deployed ${file_count} files to ${DEPLOY_DIR}"
