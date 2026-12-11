# Backend бота на Cloudflare Worker (пример)

Пример минимального backend-а: принимает webhook Telegram, проверяет цены по расписанию
и отправляет уведомления о снижении. Без внешних зависимостей — только встроенные fetch и Cron-триггеры Workers.

## Файлы

- `src/index.js` — весь код Worker: `/webhook`, `/health`, обработчик cron.
- `wrangler.toml` — имя воркера, расписание cron, привязка KV.

## Настройка

```bash
npm install
npx wrangler login                 # или задайте CLOUDFLARE_API_TOKEN в CI
npx wrangler secret put BOT_TOKEN        # токен @BotFather
npx wrangler secret put WEBHOOK_SECRET   # секрет для заголовка X-Telegram-Bot-Api-Secret-Token
npx wrangler secret put AVIASALES_TOKEN  # токен Aviasales Data API (необязательно)
npx wrangler secret put ADMIN_BOT_URL    # https://.../hook — админ-бот (необязательно)
npx wrangler secret put ADMIN_BOT_SECRET # (необязательно)
npx wrangler kv namespace create SUBSCRIPTIONS
# впишите полученный id в wrangler.toml (секция [[kv_namespaces]])
npx wrangler deploy
```

Проверка:

```bash
curl https://strizh-bot.<ваш-субдомен>.workers.dev/health
curl -X POST "https://api.telegram.org/bot<TOKEN>/setWebhook?url=https://strizh-bot.<субдомен>.workers.dev/webhook&secret_token=<WEBHOOK_SECRET>"
npx wrangler tail
```

## Источник цен

Без `AVIASALES_TOKEN` используется заглушка: цена считается из строки «маршрут + дата»
(детерминированно, 9 000–12 990 ₽). Это нужно, чтобы код запускался и был тестируем
без ключа. С реальным токеном Worker ходит в официальный endpoint Aviasales Data API:

```
GET https://api.travelpayouts.com/aviasales/v3/prices_for_dates
    ?origin=UFO&destination=SVO&departure_at=2026-07-14&one_way=false&currency=rub&token=...
```

Код метода — в `fetchPrice()` файла `src/index.js`. Интерфейс функции:

```js
fetchPrice(env, {origin, destination, departDate, returnDate, lastPrice}) -> Promise<number|null>
```

Чтобы добавить второй агрегатор, достаточно написать ещё одну функцию с тем же контрактом
и вызвать её в `runPriceChecks` рядом с `fetchPrice`.

## Подписки

Хранятся в KV-namespace `SUBSCRIPTIONS` с ключом `sub:<chatId>:<origin>-<destination>`,
значение — JSON `{id, origin, destination, departDate, returnDate?, maxPrice?, lastPrice?}`.
Ключи пользователя — `user:<chatId>`.

Команды, которые обрабатывает сам Worker: `/start`, `/stop`, `/unsubscribe`,
`/delete_my_data` (удаляет все ключи пользователя). Остальные апдейты пересылаются
на `ADMIN_BOT_URL`, если он задан.

## Cron

Расписание задано в `wrangler.toml`: `*/30 * * * *` — каждые 30 минут (UTC).
Частота проверки в секунду/минуту меняется одной строкой. Cron-триггеры на бесплатном
тарифе Workers ограничены, но 30-минутный интервал укладывается в лимиты.

## Прод-заметки

- Секреты — только через `wrangler secret put`, никогда в `wrangler.toml` и не в git.
- `WEBHOOK_SECRET` обязателен: без него любой может слать апдейты от имени бота.
- Логи смотрите через `npx wrangler tail`; ошибки API Авиасейлс сейчас молча возвращают
  `null` (уведомление не отправляется) — добавьте счётчик ошибок, когда появится прод-мониторинг.
