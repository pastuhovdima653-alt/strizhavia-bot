# Админ-бот: правка лендинга через Telegram

Задача: Леонид пишет боту в Telegram («поменяй заголовок», «новое фото») → бот коммитит
изменение в `main` → GitHub Actions деплоит сайт → бот пишет в Telegram статус деплоя.

## Почему aiogram 3

Выбран **aiogram 3** (async, `Dispatcher`/`Router`, `FSM` из коробки, официальная документация
на русском). Альтернатива — `python-telegram-bot` (sync, `JobQueue`): она проще в установке,
но хуже масштабируется на длинные polling-сессии и в ней сложнее разделить хендлеры.
Учитывая, что бот работает один на VPS за ~332 ₽/мес (или вообще на бесплатном Worker),
async-вариант с aiogram — меньше сюрпризов при перезапусках и таймаутах.

Второй довод: aiogram 3 умеет работать и в webhook-режиме (`set_webhook`), если бот
размещён за HTTPS — это даёт вариант без публичного IP.

## Установка

```bash
cd bot
python -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt
cp .env.example .env   # заполнить
```

## Переменные окружения

| Переменная | Обязательна | Значение |
|---|---|---|
| `TELEGRAM_BOT_TOKEN` | да | токен от @BotFather |
| `TELEGRAM_ADMIN_IDS` | да | whitelist Telegram ID через запятую, например `11111111,22222222`. Узнать свой: @userinfobot |
| `GITHUB_TOKEN` | да | fine-grained Personal Access Token: репозиторий → **Contents: Read and write** |
| `GITHUB_REPO` | да | `owner/name` |
| `GITHUB_BRANCH` | нет | `main` |
| `GITHUB_FILE_PATH` | нет | `site/index.html` |
| `GITHUB_ASSETS_DIR` | нет | `site/assets` |
| `WEBHOOK_SECRET` | нет | секрет для `setWebhook` |
| `BOT_WEBHOOK` | нет | если задан — бот работает в webhook-режиме |

Токен бота и PAT **не хранятся в репозитории**. Файл `.env` добавьте в `.gitignore`.

## Запуск

```bash
cd bot
python main.py            # long polling
```

Webhook-режим (за HTTPS-прокси):

```bash
BOT_WEBHOOK=https://example.com/hook python main.py
```

## Команды

- `/start` — справка
- `/list` — текущие тексты всех редактируемых блоков
- `/set <блок> <новый текст>` — заменить текст блока и задеплоить
- `/photo <блок>` — затем прислать фото: бот загрузит его в `site/assets/` и подставит
  в `<img data-content="<блок>">`
- `/deploy` — запустить деплой вручную
- `/status` — последние запуски workflow

Редактируются элементы с атрибутом `data-content="имя"` в `site/index.html`:
`hero_h1`, `hero_lead`, `how_h2`, `how_lead`, `join_h2`, `join_lead`, `cta_final_h2`, `cta_final_text`.

## Безопасность

- Доступ — только по whitelist `TELEGRAM_ADMIN_IDS`; все прочие сообщения игнорируются.
- Токены — только в переменных окружения.
- Деплой идёт через workflow `deploy.yml` с окружением `production`; если в GitHub Environment
  включены **Required reviewers**, публикация потребует ручного подтверждения — это
  рекомендуемый режим: бот сам коммитит, но релиз подтверждает человек.
- Каждое изменение — отдельный коммит с понятным сообщением: история правок видна в GitHub.

## Ограничения

- Бот правит только текстовые блоки с `data-content` и картинки с `<img data-content>`.
  Для более сложных правок (структура секций) нужен ручной коммит или расширение `BLOCKS`.
- Одновременные правки одного блока перетирают друг друга (обычный last-write-wins) —
  это осознанно: правки делает один админ.
