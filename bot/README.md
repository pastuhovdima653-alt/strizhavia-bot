# Админ-бот «Стриж Авиабилеты»

Служебный Telegram-бот для правки лендинга «Стриж Авиабилеты»:
админ пишет боту → бот меняет `site/index.html` → коммит в `main` →
GitHub Actions деплоит сайт (Cloudflare Pages) → бот отдаёт статус.

Бот: **@strizhavia_admin_bot** (отдельный от клиентского бота, свой токен).

## Команды

| Команда | Что делает |
|---|---|
| `/start` | справка |
| `/list` | текущие тексты редактируемых блоков |
| `/set <блок> <текст>` | заменить текст блока (`data-content="..."` в `site/index.html`) |
| `/text "фрагмент" новый текст` | произвольная правка текста в `site/index.html` (меняется **первое** вхождение, фрагмент от 3 символов; фрагмент с пробелами — в кавычках) |
| `/photo <блок>` | прислать фото — бот положит его в `site/assets` и подставит в блок |
| `/deploy` | запустить деплой вручную |
| `/status` | последние деплои: статус (🟢/🔴) и ссылка на run |
| `/revoke [id]` | снять доступ администратора (без id — свой) |

Блоки: `hero_h1`, `hero_lead`, `how_h2`, `how_lead`, `join_h2`, `join_lead`,
`cta_final_h2`, `cta_final_text`.

## Настройка

```bash
cd bot
cp .env.example .env   # заполнить токены
```

Обязательные переменные: `TELEGRAM_ADMIN_BOT_TOKEN`, `GITHUB_TOKEN`, `GITHUB_REPO`.
Опционально: `TELEGRAM_ADMIN_IDS` (whitelist), `GITHUB_BRANCH` (main),
`GITHUB_FILE_PATH` (site/index.html), `GITHUB_ASSETS_DIR` (site/assets),
`WEBHOOK_SECRET`, `BOT_WEBHOOK`.

Если `TELEGRAM_ADMIN_IDS` пуст, бот работает в **bootstrap-режиме**: первый
написавший боту получает ответ «Ваш Telegram ID: <id>», его ID сохраняется в
`bot/state/admins.json` (`user:<id>`), и дальше бот работает только с ним.
`/revoke` снимает доступ.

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
tail -f logs/bot.log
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

## Важно

* Токен админ-бота **нельзя** ставить на webhook, пока он работает через long polling.
* Основной клиентский бот живёт на отдельном токене — не смешивать.
* `.env` и `bot/state/` не коммитятся (см. `.gitignore`).
