#!/usr/bin/env bash
# Инициализация локального git-репозитория проекта «Стриж Авиабилеты».
# Скрипт НЕ пушит никуда и не заходит в аккаунты — только git init + коммит.
set -euo pipefail

REPO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$REPO_DIR"

echo "→ Каталог репозитория: $REPO_DIR"

if [ -d .git ]; then
  echo "→ Репозиторий уже инициализирован (.git существует)."
else
  git init -b main
  echo "→ git init -b main"
fi

# Синхронизируем лендинг в site/ (источник правок — ../landing)
if [ -d ../landing ]; then
  echo "→ Копирую ../landing в site/"
  rm -rf site
  mkdir -p site
  cp -r ../landing/. site/
  rm -f site/DESIGN.md
  echo "→ site/ обновлён."
else
  echo "→ ../landing не найден — site/ оставлен как есть."
fi

git add -A

if git diff --cached --quiet; then
  echo "→ Изменений нет, коммит не создаётся."
else
  git -c user.name="${GIT_AUTHOR_NAME:-Стриж Авиабилеты}" \
      -c user.email="${GIT_AUTHOR_EMAIL:-dev@example.com}" \
      commit -m "chore: старт репозитория «Стриж Авиабилеты» (лендинг, workflows, бот)"
  echo "→ Коммит создан."
fi

cat <<'EOF'

Готово. Дальше (вручную, когда появится аккаунт GitHub):

  cd <этот каталог>
  git remote add origin https://github.com/<owner>/<repo>.git
  git push -u origin main

Затем:
  1) GitHub → Settings → Secrets and variables → Actions: добавить секреты
     CLOUDFLARE_API_TOKEN, CLOUDFLARE_ACCOUNT_ID, TELEGRAM_BOT_TOKEN, WEBHOOK_SECRET,
     GITHUB_TOKEN, TELEGRAM_ADMIN_IDS (если админ-бот запускается вручную).
  2) Settings → Environments: создать production и включить Required reviewers.
  3) Cloudflare Pages → Connect to Git, output directory = site.
EOF
