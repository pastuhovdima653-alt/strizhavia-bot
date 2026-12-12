# Стриж Авиабилеты — сборщик цен и Mini App «Календарь цен»

Собственный (не связанный с живым ботом `@SakhalinTenderDesk2026Bot`) Cloudflare Worker
`strizh-prices`, который:

* раз в час опрашивает источники цен и складывает минимальную цену по маршруту и дате в KV;
* отдаёт интерактивный календарь цен в стиле Ozon Travel (Mini App) — HTML/CSS/JS, не картинка;
* рисует PNG-график (календарь + столбики) для Telegram и для скачивания;
* хранит историю замеров: текущее значение, предыдущее (`prev_price`), дельту и последние 12 замеров.

## Адреса

| Что | URL |
|---|---|
| Mini App (календарь цен) | https://strizh-prices.strizhavia.workers.dev/ |
| API цен | https://strizh-prices.strizhavia.workers.dev/api/prices?origin=UFO&destination=SVO&from=2026-12-14&to=2027-01-20 |
| API по всем маршрутам | https://strizh-prices.strizhavia.workers.dev/api/prices |
| График PNG | https://strizh-prices.strizhavia.workers.dev/chart.png?origin=UFO&destination=SVO&from=2026-12-14&to=2027-01-20&mode=both |
| График SVG | .../chart.svg?... (`mode=calendar` \| `bars` \| `both`) |
| Статус | https://strizh-prices.strizhavia.workers.dev/api/health |
| Telegram-вебхук (только свой бот) | .../webhook |

KV namespace `PRICES` (id `8a5f248bdef94100bf9c6e7999425605`), cron `0 * * * *` (раз в час, UTC).

## Источники цен (проверено curl-ом)

1. **Авиакасса — работает БЕЗ ключа и без регистрации, отдаёт реальные цены по датам** (основной источник):
   * `GET https://www.aviakassa.com/api/v4/avia/prices-calendar/date-prices-by-categories?calendar_date_start=2027-01-01&calendar_date_end=2027-01-31&departure_airport_iata_code=UUS&arrival_airport_iata_code=SVO`
   * ответ: `{"success":true,"data":{"19947..30806":[{"date":"2027-01-02","price":19947}, …]}}` — цены по каждой дате, ₽;
   * важно: Южно-Сахалинск у Авиакассы = **UUS** (по коду `UFO` их база пустая, код подставляется автоматически);
   * данные есть примерно на 90 дней вперёд, поэтому календарь показывает те даты, где есть перелёты.
2. **Travelpayouts Data API** — реальные цены, **требует токен**:
   * `GET https://api.travelpayouts.com/v1/prices/calendar?depart_date=2026-12&origin=UFO&destination=SVO&calendar_type=departure_date&currency=RUB&one_way=true&token=…`
   * без токена → `HTTP 401 {"error":"Unauthorized"}`
   * запасной вариант: `GET https://api.travelpayouts.com/aviasales/v3/prices_for_dates?origin=…&destination=…&departure_at=YYYY-MM-DD&one_way=true&currency=rub&token=…`
3. **Aviasales explore-api** — ключ не нужен, но на практике отдаёт пустой `prices`:
   * `GET https://explore-api.aviasales.com/api/v7/calendar.json?origin_iata=UFO&origin_type=airport&destination_iata=SVO&destination_type=airport&brand=AS&locale=ru_RU&currency=rub&one_way=true&depart_date_from=…&depart_date_to=…`
4. **Демо-режим** — детерминированные цены, помечены источником `demo` (видно в Mini App и в подписи графика).

Порядок: Авиакасса → Travelpayouts (если задан токен) → Aviasales explore-api → demo.

### Как получить ещё один источник (необязательно, нужен Дима)

Авиакасса уже работает без ключа. Если нужен Travelpayouts:

1. Зарегистрироваться на <https://www.travelpayouts.com> и получить токен Data API.
2. Положить его в секрет воркера (ни в коде, ни в git):

```bash
cd prices-worker
npx wrangler secret put TRAVELPAYOUTS_TOKEN   # вставить токен
npx wrangler deploy
```

Код менять не нужно: `src/providers.js` подхватит токен автоматически, метка источника в Mini App
станет `travelpayouts`.

### Руччное обновление цен

```bash
curl 'https://strizh-prices.strizhavia.workers.dev/api/refresh?origin=UFO&destination=SVO'
curl 'https://strizh-prices.strizhavia.workers.dev/api/refresh'   # один маршрут по кругу (час)
```

Cron `0 * * * *` обновляет по 3 маршрута за час (ограничение числа подзапросов Workers), за 3 часа
проходит весь список.

## Telegram-интерфейс (безопасный, свой бот)

Живой бот не трогается: его токен (`TELEGRAM_BOT_TOKEN`) в этот воркер не попадает, `setWebhook`
на нём не вызывается, `getUpdates` по нему не запускается.

Чтобы получить график прямо в Telegram:

1. Создать **нового** бота через @BotFather (например `@strizhavia_prices_bot`) и получить токен.
2. Положить токен в секрет воркера и задать секрет проверки вебхука:

```bash
npx wrangler secret put PRICE_BOT_TOKEN   # токен нового бота
npx wrangler secret put WEBHOOK_SECRET    # любая длинная строка
npx wrangler deploy
```

3. Включить вебхук на **свой** бот:

```bash
curl -sS -X POST "https://api.telegram.org/bot<PRICE_BOT_TOKEN>/setWebhook" \
  --data-urlencode "url=https://strizh-prices.strizhavia.workers.dev/webhook" \
  --data-urlencode "secret_token=<WEBHOOK_SECRET>" \
  --data-urlencode "allowed_updates=[\"message\"]"
```

Команды бота:

* `/chart 2026-12-14 2027-01-20 UFO SVO` — PNG-график (календарь + столбики) с подписью «лучшая дата»;
* `/prices UFO SVO` — текущие цены текстом;
* `/start` — справка.

Пока секрет `PRICE_BOT_TOKEN` не задан, воркер отвечает на `/webhook` кодом 200 и текстом
«Telegram-интерфейс выключен» — живой бот при этом не задет.

## Как получить график без Telegram-бота

* В Mini App есть ссылка «скачать» — PNG-график по выбранному маршруту и периоду.
* Прямая ссылка: `https://strizh-prices.strizhavia.workers.dev/chart.png?origin=UFO&destination=SVO&from=2026-12-14&to=2027-01-20&mode=both`.

## Подключение к живому боту (когда появится доступ к коду)

Живой бот (@SakhalinTenderDesk2026Bot) крутится на чужом сервере, его кода у нас нет.
Когда доступ появится, в бот добавляются две правки (готовый, проверенный модуль —
`bot-prices/`, 26 тестов зелёные):

1. В цикле проверки цен, сразу после получения цены и даты:

```python
from strizh_chart import storage
conn = storage.connect()          # один раз при старте бота
storage.record_sample(
    conn,
    route=f"{origin_title} → {destination_title}",
    depart_date=depart_date,       # 'YYYY-MM-DD'
    source=source_name,
    price=price,
)
```

2. При сборке Dispatcher:

```python
from strizh_chart.commands import chart_router
dp.include_router(chart_router)
```

Проверка без Telegram: `cd bot-prices && PYTHONPATH=. python3 tests/test_smoke.py` и
`PYTHONPATH=. python3 integrate_snippet.py`.

## Файлы

```
prices-worker/
  src/index.js        — воркер: API, Mini App, cron, Telegram-вебхук
  src/miniapp.js      — HTML/CSS/JS календарь цен (Mini App)
  src/chart.js        — layout календаря/столбиков → SVG и PNG
  src/png.js          — свой PNG-рендерер (в Workers нет Canvas API)
  src/fontdata.js     — растровый шрифт (генерируется scripts/make_font.py)
  src/providers.js    — источники цен: Travelpayouts → Aviasales → demo
  scripts/seed_prices.py / seed_prices.json — загрузка текущих цен в KV
  scripts/make_font.py — пересборка шрифта
  wrangler.toml       — воркер, KV PRICES, cron
```

## Деплой

`prices-worker` деплоится автоматически из GitHub Actions (`.github/workflows/prices-deploy.yml`)
при пуше в `main`. Локально: `cd prices-worker && npx wrangler deploy`.
Секреты — только в Cloudflare (`wrangler secret put`), в git их нет.

## Поиск по МЕСТАМ (ветка feature/places)

Поиск билетов не только по IATA-коду, но и по названию места/района/курорта
(«Патонг», «Паттайя», «Алматы», «Стамбул», «Сочи, Адлер» и т.д.), с расчётом
ближайшего аэропорта и обратным маршрутом.

### API

- `GET /api/places?q=<текст>&lang=ru|en` — список мест:
  `[{name, name_en, country, lat, lon, type:'district'|'city'|'airport', airport:{iata,name,city,distance_km}, nearby_airports:[...]}]`
- `GET /api/place?q=<текст>&lang=ru|en` — одно лучшее совпадение (`{ok, result}`).

Пустой `q` → 400 с понятным сообщением; отсутствие совпадений → 200 с пустым
списком (не ошибка). Ответы на русском и английском, поддержан транслит.

### Устройство

- `src/places-data.js` — сгенерированные данные: аэропорты OurAirports (IATA +
  координаты), русские/английские названия аэропортов и стран, справочник мест
  (161 точка: РФ, СНГ, Турция, ОАЭ, Китай, Таиланд, Вьетнам, Индонезия, Малайзия,
  Индия, Израиль/Египет, Япония, Корея, Гонконг/Макао/Сингапур, Шри-Ланка,
  Мальдивы, Камбоджа, Лаос, Америка).
- `src/places.js` — поиск: сначала справочник, затем аэропорты, затем Nominatim
  (OpenStreetMap) с фолбэком-транслитом; кеш в KV (`place:v1:*`, TTL 30 дней),
  лимит Nominatim — не чаще 1 запроса в секунду, корректный User-Agent,
  таймаут 8 с.
- Пересборка данных: `python3 scripts/gen-places-data.py airports.csv > src/places-data.js`
  (файл `airports.csv` — OurAirports `airports.csv`).

### Mini App

Поиск места с живыми подсказками (debounce 300 мс), кнопка ⇄ для обратного
маршрута, чипы популярных мест, честное сообщение «по направлению данных пока нет».
Цены всегда считаются по аэропорту выбранного места — это показано под полем.

### Тесты

```
node scripts/test-places.mjs   # 45 кейсов «место → аэропорт» (рус/англ)
node scripts/test-api.mjs      # роуты /api/places, /api/place, пустой /api/prices
node scripts/make-demo-html.mjs  # демо-HTML для скриншотов
```

### Деплой

Из этой ветки деплой **не выполнялся** (чтобы не конфликтовать с параллельной
правкой `providers.js`). Шаги: смержить ветку `feature/places` в `main`
(или деплойнуть руками из worktree), затем:

```
cd prices-worker && npx wrangler deploy
```

Секреты (`TRAVELPAYOUTS_TOKEN`) — в Cloudflare, в git их нет.
