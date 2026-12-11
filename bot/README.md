# Админ-бот «Стриж Авиабилеты»

Служебный Telegram-бот для правки лендинга «Стриж Авиабилеты»:
админ пишет боту → бот меняет `site/index.html` или `site/assets/*` → коммит в `main` →
GitHub Actions деплоит сайт (Cloudflare Pages) → бот отдаёт статус и ссылку на run.

Бот: **@strizhavia_admin_bot** (отдельный от клиентского бота, свой токен).

## Команды

| Команда | Что делает | Пример |
|---|---|---|
| `/start`, `/help` | справка | `/help` |
| `/list` | текущие тексты редактируемых блоков | `/list` |
| `/set <блок> <текст>` | заменить текст блока (`data-content="..."` в `site/index.html`) | `/set hero_h1 Пишем, когда билет подешевеет` |
| `/text "фрагмент" новый текст` | произвольная правка текста в `site/index.html` (меняется **первое** вхождение, фрагмент от 3 символов; фрагмент с пробелами — в кавычках) | `/text "подорожает" подешевеет` |
| `/preview "фрагмент" новый текст` | **dry-run**: показывает «было/станет», ничего не коммитится | `/preview "Пишем, когда" Ловим момент` |
| `/photo <файл> <url>` | положить картинку по URL в `site/assets` | `/photo og-cover.png https://site.com/cover.png` |
| `/photo <файл> <путь>` | положить картинку из локального файла (ищется в `/workspace/files/inbound` и `bot/media`) | `/photo og-cover.png cover.png` |
| `/photo <файл>` + фото | прислать фото из Telegram — бот положит его в `site/assets` | `/photo og-cover`, затем фото |
| `/deploy` | запустить деплой вручную (workflow_dispatch) | `/deploy` |
| `/status` | последние деплои: статус (🟢/🔴) и ссылка на run | `/status` |
| `/log [N]` | последние коммиты: sha, автор, сообщение и статус деплоя | `/log 10` |
| `/rollback <sha>` | откатить сайт на состояние до указанного коммита (с деплоем) | `/rollback 65b40ff` |
| `/revoke [id]` | снять доступ администратора (без id — свой) | `/revoke` |

Текстовые блоки: `hero_h1`, `hero_lead`, `how_h2`, `how_lead`, `join_h2`, `join_lead`,
`cta_final_h2`, `cta_final_text`.

### Как работает деплой

1. Бот меняет файл через GitHub Contents API и делает коммит в `main`.
2. Бот запускает workflow `Deploy site` через **workflow_dispatch**
   (нужно право `Actions: Read and write` у токена).
3. Бот ждёт run и показывает его статус и ссылку.
4. Если dispatch недоступен (нет прав Actions) — бот делает запасной коммит-«пинг»
   (`.deploy-ping`), а push сам запускает workflow.

Коммиты, сделанные ботом, помечаются `[админ-бот]` в сообщении: push-триггер
такие коммиты пропускает, чтобы деплой шёл ровно один раз (через dispatch).

`/rollback` восстанавливает файлы `site/**` к состоянию до указанного коммита
(Git data API) и деплоит результат.

## Настройка

```bash
cd bot
cp .env.example .env   # заполнить токены
```

Обязательные переменные: `TELEGRAM_ADMIN_BOT_TOKEN`, `GITHUB_TOKEN`, `GITHUB_REPO`.
Опционально: `TELEGRAM_ADMIN_IDS` (whitelist), `GITHUB_BRANCH` (main),
`GITHUB_FILE_PATH` (site/index.html), `GITHUB_ASSETS_DIR` (site/assets),
`WEBHOOK_SECRET`, `BOT_WEBHOOK`, `BOT_STATE_PATH`.

Полный список — в `.env.example`.

Если `TELEGRAM_ADMIN_IDS` пуст, бот работает в **bootstrap-режиме**: первый
написавший боту получает ответ «Ваш Telegram ID: <id>», его ID сохраняется в
`bot/state/admins.json` (`user:<id>`), и дальше бот работает только с ним.
`/revoke` снимает доступ.

## Токен GitHub

Нужен **fine-grained PAT** (или classic PAT) с правами на репозиторий:

| Право | Уровень | Зачем |
|---|---|---|
| Contents | Read and write | коммиты в `site/**` (правки текста и картинок) |
| Workflows | Read and write | чтобы workflow-файл можно было менять/запускать |
| Actions | Read and write | запуск деплоя через `workflow_dispatch` (`/deploy`, `/set`, `/photo`) |
| Metadata | Read-only | GitHub добавляет сам, обязателен |

Без `Actions: Read and write` бот сможет только коммитить, а деплой пойдёт
запасным путём (коммит-«пинг» → push-триггер).

Классический PAT (`repo`, `workflow`) тоже подходит — положите его в `GITHUB_TOKEN`.

Токен хранится только в `bot/.env` (права 600) и в окружении; в git не попадает.

## Запуск

### Разовый запуск

```bash
cd bot
python3 -m venv .venv && . .venv/bin/activate
pip install -r requirements.txt
python main.py
```

### Фоновый запуск (nohup) в песочнице

```bash
cd bot
mkdir -p logs state
nohup .venv/bin/python main.py >> logs/bot.log 2>&1 &
echo $! > state/bot.pid
tail -f bot/logs/bot.log
```

Перезапуск:

```bash
cd bot
[ -f state/bot.pid ] && kill "$(cat state/bot.pid)" 2>/dev/null
nohup .venv/bin/python main.py >> logs/bot.log 2>&1 &
echo $! > state/bot.pid
```

### Автоперезапуск: systemd (systemd-подобная схема)

Файл `bot/strizh-admin-bot.service`:

```ini
[Unit]
Description=Стриж Авиабилеты — админ-бот
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=www-data
WorkingDirectory=/opt/strizhavia-bot/bot
EnvironmentFile=/opt/strizhavia-bot/bot/.env
ExecStart=/opt/strizhavia-bot/bot/.venv/bin/python main.py
Restart=always
RestartSec=10
StandardOutput=append:/var/log/strizh-admin-bot.log
StandardError=append:/var/log/strizh-admin-bot.log

[Install]
WantedBy=multi-user.target
```

Установка:

```bash
sudo cp bot/strizh-admin-bot.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now strizh-admin-bot
sudo systemctl status strizh-admin-bot
journalctl -u strizh-admin-bot -f
```

Альтернатива без systemd — `supervisord` (`autostart=true`, `autorestart=true`)
или `screen -dmS strizh-admin-bot bash -lc 'cd /opt/strizhavia-bot/bot && .venv/bin/python main.py'`.

## Как поднять на своём сервере

1. Склонировать репозиторий, установить зависимости:

```bash
git clone https://github.com/pastuhovdima653-alt/strizhavia-bot.git
cd strizhavia-bot/bot
python3 -m venv .venv && . .venv/bin/activate
pip install -r requirements.txt
```

2. Создать `.env` из `.env.example`, заполнить:
   * `TELEGRAM_ADMIN_BOT_TOKEN` — токен админ-бота (создать у @BotFather);
   * `GITHUB_TOKEN` — PAT с правами Contents/Actions/Workflows (см. раздел выше);
   * `GITHUB_REPO` — `владелец/репозиторий` (например `pastuhovdima653-alt/strizhavia-bot`);
   * `TELEGRAM_ADMIN_IDS` — ваш Telegram ID (необязательно: есть bootstrap-режим).

3. Запустить через systemd (юнит выше) или nohup + `screen`/`supervisor`.
   Бот работает через long polling, отдельный домен для webhook не нужен.

4. Проверить: `tail -f logs/bot.log` (в логе — «запущен админ-бот @…»),
   затем написать боту `/help` и `/list`.

5. Секреты (`CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`) нужны самому
   GitHub Actions — их задают в **Settings → Secrets → Actions** репозитория,
   а не в `.env` бота.

## Важно

* Токен админ-бота **нельзя** ставить на webhook, пока он работает через long polling.
* Основной клиентский бот живёт на отдельном токене — не смешивать.
* `.env` и `bot/state/` не коммитятся (см. `.gitignore`).
