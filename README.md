# Стриж Авиабилеты — лендинг и бот

Репозиторий проекта «Стриж Авиабилеты»: Telegram-бот, который следит за ценами на авиабилеты
по маршрутам и датам и сообщает, когда билет подешевеет.

```
landing/            одностраничный лендинг (исходники; копия — в site/)
site/               та же папка, что идёт в деплой (создаётся скриптом scripts/sync_site.sh)
bot/                админ-бот на Python (aiogram 3): правка лендинга через Telegram → коммит → деплой
bot-backend/        пример backend-а на Cloudflare Worker: webhook Telegram + проверка цен
.github/workflows/  деплой статики (Cloudflare Pages / GitHub Pages) и деплой backend-а
scripts/init_repo.sh  инициализация локального git-репозитория
```

## Что делает продукт

- Пользователь задаёт маршрут, даты и (необязательно) желаемую цену.
- Бот периодически сверяется с агрегаторами (Авиасейлс, UniTicket, Билетопа — см. `landing/index.html`,
  раздел «Откуда берутся цены») и присылает в Telegram уведомление, когда цена снизилась.
- Бот **не продаёт билеты** и **не добавляет наценку**. Доход — партнёрская комиссия агрегатора.
- Данные: Telegram ID, маршрут, даты, желаемая цена. Удаление — командой `/delete_my_data`.

## Как задеплоить

Вариант A — Cloudflare Pages (рекомендуется, 0 ₽):

1. Создать проект в Cloudflare Pages → «Connect to Git» → выбрать этот репозиторий,
   ветка `main`, «Build command» — пусто, «Build output directory» — `site`.
2. В `Settings → Environments` создать окружение `production` с required reviewers (см. workflow).
3. В `Settings → Variables and Secrets` добавить:
   - `CLOUDFLARE_API_TOKEN` (секрет) — токен с правами Cloudflare Pages: Edit,
   - `CLOUDFLARE_ACCOUNT_ID` (секрет).
4. Задеплоить: `Actions → deploy.yml → Run workflow` (или пуш в `main`).

Вариант B — GitHub Pages (запасной, 0 ₽):

1. `Settings → Pages → Source: GitHub Actions`.
2. В workflow `deploy.yml` выбрать target `github-pages` (или задать входной параметр `target`).
3. Важно: на бесплатном плане GitHub Pages публикуется только из **публичного** репозитория.
   Для приватного репозитория нужен платный план Team (~$4/мес за пользователя) — тогда
   лучше вариант A.

Проверка формы на лендинге: `<form action="/f/subscribe">` — это endpoint форм Spru Pages.
На Cloudflare Pages / GitHub Pages такого endpoint нет: форма вернёт ошибку, и `landing/app.js`
покажет запасной вариант со ссылкой на бота. Чтобы форма заработала на своём хостинге,
укажите свой обработчик: `window.SPRU_FORM_ENDPOINT = 'https://<ваш-worker>/f/subscribe'` (см. `bot-backend/`).

На лендинге две формы:

| id | action | что это |
|----|--------|---------|
| `join-form` | `/f/subscribe` | оставить контакт для подписки на снижение цены |
| `request-form` | `/f/request` | заявки и обратная связь: ошибка, жалоба, новый город/маршрут, предложение |

Заявки выгружаются экспортом submissions сайта Spru Pages (site id `792c92`) с фильтром
`form_name=request` — инструкция в `/workspace/files/leonid/zayavki/README.md`.
Обе формы используют один общий обработчик в `site/app.js`; на Cloudflare Pages (где `/f/` не существует)
при ошибке показывается запасной вариант со ссылкой на бота.

## Деплой backend-а (Cloudflare Worker)

`bot-backend/` — пример Worker-а: принимает webhook Telegram, раз в N минут проверяет цены
через API Авиасейлс и шлёт уведомления.

```bash
cd bot-backend
npm install
npx wrangler secret put BOT_TOKEN        # токен от @BotFather
npx wrangler secret put AVIASALES_TOKEN  # токен Aviasales Data API (или заглушка)
npx wrangler secret put WEBHOOK_SECRET   # секрет для проверки заголовка X-Telegram-Bot-Api-Secret-Token
npx wrangler secret put ADMIN_BOT_URL    # webhook python-админ-бота (см. bot/)
npm wrangler deploy
```

Workflow `bot-deploy.yml` делает то же самое автоматически: `secrets.CLOUDFLARE_API_TOKEN`,
`secrets.CLOUDFLARE_ACCOUNT_ID`, `vars.WORKER_NAME`.

## Секреты (см. .env.example)

| Переменная | Где используется | Смысл |
|---|---|---|
| `TELEGRAM_BOT_TOKEN` | бот, worker | токен @BotFather |
| `TELEGRAM_ADMIN_IDS` | бот | whitelist Telegram ID через запятую |
| `GITHUB_TOKEN` | бот | fine-grained PAT: Contents: Read and write |
| `GITHUB_REPO` | бот | `owner/name` репозитория |
| `GITHUB_BRANCH` | бот | ветка для коммитов, по умолчанию `main` |
| `GITHUB_FILE_PATH` | бот | путь файла лендинга в репозитории, по умолчанию `site/index.html` |
| `CLOUDFLARE_API_TOKEN` | workflows | деплой Pages/Workers |
| `CLOUDFLARE_ACCOUNT_ID` | workflows | аккаунт Cloudflare |
| `CLOUDFLARE_PAGES_PROJECT` | deploy.yml | имя проекта Pages |
| `AVIASALES_TOKEN` | worker | токен Aviasales Data API |
| `WEBHOOK_SECRET` | worker, бот | проверка подлинности webhook |
| `CHECK_INTERVAL_MINUTES` | worker | как часто проверять цены, по умолчанию 30 |

## Продуктовые параметры, которые нужно подтвердить

Лендинг написан без выдуманных цифр. Перед публикацией заполните значения, помеченные
в `landing/index.html` комментарием `<!-- ПАРАМЕТР: ... -->`:

1. Частота проверки цен и порог «подешевел» (в тексте — обтекаемая формулировка).
2. Где физически размещены серверы (в тексте — «в РФ», нужно подтвердить).
3. Срок хранения данных после удаления.
4. Реквизиты оператора персональных данных (ИП/ООО) и контакт ответственного.
5. Username бота: сейчас в тексте `@SakhalinTenderDesk2026Bot`. Рекомендуется переименовать
   в читаемый `@strizhavia_bot` — тогда нужно заменить username во всех файлах
   (`landing/index.html`, `landing/app.js`, `bot/config.py`).

## Чек-лист продакшена

- [ ] Получить токен бота у @BotFather, задать имя, описание и команды (`/start`, `/subscribe`, `/my`, `/price`, `/help`, `/stop`, `/delete_my_data`).
- [ ] Создать репозиторий на GitHub, выполнить `scripts/init_repo.sh`, запушить вручную.
- [ ] Добавить секреты в GitHub (Settings → Secrets and variables → Actions).
- [ ] Задеплоить статику (вариант A или B), проверить сайт с телефона.
- [ ] Задеплоить Worker, выполнить `curl -X POST "https://<worker>/webhook?set=1"` — проверить ответ.
- [ ] Заполнить `TELEGRAM_ADMIN_IDS` (свой ID) — получить через @userinfobot.
- [ ] Проверить, что в Worker приходит webhook и цены проверяются (логи `wrangler tail`).
- [ ] Опубликовать тексты политики ПДн с реальными реквизитами; убедиться, что ссылка «Данные и согласие» в подвале работает.
- [ ] Подключить форму: настроить свой endpoint `/f/subscribe` или оставить запасной вариант со ссылкой на бота.
- [ ] Проверить OG-превью (assets/og-cover.svg → при необходимости конвертировать в PNG 1200×630).
- [ ] Добавить домен .ru и настроить CNAME на Pages/Workers.
- [ ] Написать в боте офлайн-поддержку (живой аккаунт) — это главный аргумент против конкурентов.

## Лицензия и данные

Код — под вашей лицензией (по умолчанию MIT, файл `LICENSE` при необходимости добавить).
Цены, показанные на лендинге, — примеры оформления; фактические суммы зависят от агрегатора и даты поиска.

---

## Сборщик цен + Mini App «Календарь цен» (`prices-worker/`)

Отдельный Cloudflare Worker `strizh-prices` (не связан с живым ботом):

- Mini App с интерактивным календарём цен в стиле Ozon Travel —
  <https://strizh-prices.strizhavia.workers.dev/>;
- API цен: `/api/prices?origin=UFO&destination=SVO&from=…&to=…`;
- PNG-график: `/chart.png?origin=…&destination=…&from=…&to=…&mode=both`;
- KV `PRICES`, cron `0 * * * *`, деплой — `.github/workflows/prices-deploy.yml`.

Источники цен: Travelpayouts Data API (нужен токен `TRAVELPAYOUTS_TOKEN`), Aviasales explore-api
(без ключа, но отдаёт пустой массив), иначе — демо-цены с явной пометкой. Инструкция для Димы
(как получить ключ, как подключить свой Telegram-бот) — в `prices-worker/README.md`.

Модуль для живого бота (`bot-prices/`, история цен + команда `/chart`): инструкция по двум правкам —
`bot-prices/README.md` и `bot-prices/integrate_snippet.py`.
