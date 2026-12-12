#!/usr/bin/env bash
# Сборка CSS: дизайн-система (design/tokens.css) + специфика страницы.
# Результат: landing/style.css и miniapp/style.css (исходники правятся в *.page.css).
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"

build() {
  local out="$1" extra="$2"
  {
    echo "/* Сгенерировано design/build.sh — правьте design/tokens.css и *.page.css, не этот файл. */"
    cat "$ROOT/design/tokens.css"
    cat "$ROOT/$extra"
  } > "$out"
  echo "built $out"
}

build "$ROOT/landing/style.css" "landing/style.page.css"
build "$ROOT/miniapp/style.css" "miniapp/style.page.css"
