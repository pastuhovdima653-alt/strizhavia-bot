# «Поделись рублём» — MVP платформы (Telegram Mini App + лендинг)

Статус проекта: **закрытая разработка и тестирование**. Реальных платежей нет,
платёжные интеграции не подключены, все суммы демонстрационные.

## Публичные адреса

| Что | Адрес |
|---|---|
| Лендинг | https://podelis-landing.pages.dev |
| Правовая информация | https://podelis-landing.pages.dev/legal.html |
| Telegram Mini App | https://podelis-miniapp.pages.dev |
| API (Worker + KV) | https://podelis-api.strizhavia.workers.dev |

## Структура

```
podelis/
  design/
    tokens.css        # дизайн-система: тёмная изумрудно-бирюзовая палитра, стекло, типографика
    build.sh          # сборка style.css = tokens.css + *.page.css
  landing/
    index.html        # лендинг: hero, как это работает, копилки, «День добрых дел»,
                      # розыгрыши, отчётность, помощь детям, два контура средств,
                      # масштабирование, юридический блок, форма обратной связи
    legal.html        # «Правовая информация»
    app.js            # подгрузка демо-данных с API, форма, мобильное меню
    style.page.css    # специфика лендинга (исходник)
    style.css         # сгенерирован (design/build.sh)
    assets/           # logo.svg, favicon.svg
  miniapp/
    index.html        # Mini App: копилки / «День добрых дел» / розыгрыши / отчётность / профиль
    app.js            # загрузка JSON с Worker, вкладки, город, демо-профиль
    style.page.css, style.css, assets/
  api/
    src/index.js      # Cloudflare Worker podelis-api
    src/data.js       # демо-данные: копилки, задания, розыгрыши, отчётность, города
    wrangler.toml     # KV PODELIS, DEMO_MODE=1
  scripts/deploy_pages.py  # вспомогательный скрипт прямого деплоя в Pages
```

## Деплой

```bash
# Worker + KV
cd api
npx wrangler kv namespace create PODELIS   # id вписать в wrangler.toml
npx wrangler deploy

# Лендинг и Mini App (Cloudflare Pages)
cd ..
npx wrangler pages deploy landing --project-name=podelis-landing --branch=main
npx wrangler pages deploy miniapp --project-name=podelis-miniapp --branch=main

# Пересборка CSS после правок дизайн-системы
bash design/build.sh
```

## API

- `GET /api/health` — статус
- `GET /api/state` — все демо-данные
- `GET /api/pots?city=<id>`, `/api/tasks`, `/api/giveaways`, `/api/report`, `/api/cities`

Данные лежат в KV (binding `PODELIS`), при первом запросе сидируются из `src/data.js`.
Если дневной лимит записей KV исчерпан, Worker отдаёт демо-данные без записи.

## Что дальше (за Димой)

- Бот в BotFather + привязка Mini App по HTTPS-адресу.
- Юридическая модель (фонд или коммерческая организация) и формулировки оферты.
- Подключение рекламной сети (единственный источник дохода площадки).
- Регистрация платформы, решение по приёму платежей (сейчас — только демо).
