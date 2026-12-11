#!/usr/bin/env bash
# Синхронизация исходников лендинга (../landing) в deploy-каталог site/.
set -euo pipefail
REPO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$REPO_DIR"
[ -d ../landing ] || { echo "Нет каталога ../landing" >&2; exit 1; }
rm -rf site && mkdir -p site
cp -r ../landing/. site/
rm -f site/DESIGN.md
echo "site/ обновлён из ../landing"
