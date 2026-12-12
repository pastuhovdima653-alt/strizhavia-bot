# Расширение бота «Стриж Авиабилеты»: история цен + диаграмма изменений

Что делает: бот запоминает каждую проверку цены, а по запросу пользователя
рисует **календарь цен в стиле Ozon Travel**: сетка «месяц → дни» (7 колонок),
в каждой ячейке дата и цена, цвет от зелёного (дёшево) к красному (дорого),
лучшая дата обведена и подписана «дешевле всего», стрелка в ячейке показывает,
как цена изменилась с прошлой проверки. Ниже (или отдельно) — **столбиковая
диаграмма** минимальной цены по датам с подписями сумм. Рядом идёт текстовый
список самых дешёвых вариантов с «было/стало».

## Файлы

    strizh_chart/storage.py   — SQLite-хранилище истории цен (схема, запросы)
    strizh_chart/chart.py     — отрисовка PNG (matplotlib) + SVG-запасной вариант
    strizh_chart/commands.py  — aiogram-роутер: /chart и /prices
    strizh_chart/cli.py       — CLI: record / ingest / chart / prices / stats / demo
    integrate_snippet.py      — кусок кода для вставки в живой бот
    tests/test_smoke.py       — быстрый смоук-тест без Telegram

База данных (по умолчанию) `bot-prices/data/prices.db`;
путь переопределяется переменной окружения `STRIZH_PRICE_DB`.

## Схема хранения истории

CREATE TABLE price_samples (
    id           INTEGER PRIMARY KEY AUTOINCREMENT,
    route        TEXT    NOT NULL,   -- «Южно-Сахалинск → Москва»
    origin       TEXT    NOT NULL DEFAULT '',
    destination  TEXT    NOT NULL DEFAULT '',
    depart_date  TEXT    NOT NULL,   -- YYYY-MM-DD
    source       TEXT    NOT NULL,   -- «Авиасейлс», «UniTicket», …
    price_rub    INTEGER NOT NULL,
    checked_at   TEXT    NOT NULL    -- ISO-8601 UTC
);
-- индексы: (route, depart_date), (checked_at), (source)
CREATE TABLE price_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);

Одна строка = один замер (дата × источник × момент проверки). Историю можно
переносить одним файлом, это обычная SQLite.

## Команды

    /chart <с> <по> [маршрут] [--calendar|--bars|--both]
    /prices <с> <по> [маршрут]  — тот же период текстом

Режимы `/chart`: `--calendar` — только календарь цен, `--bars` — только столбики,
`--both` — календарь + столбики (по умолчанию).

Период: `2026-07-14`, `14.07.2026`, `14.07` либо «следующие N дней»:
`7д`, `неделю`, `7` (в этом случае второй аргумент не нужен).
Маршрут: `Южно-Сахалинск → Москва` или двумя словами `Южно-Сахалинск Москва`.

Примеры:

    /chart 2026-07-14 2026-07-20 Южно-Сахалинск → Москва
    /chart 7д Южно-Сахалинск Москва
    /chart 7д Южно-Сахалинск Москва --calendar
    /prices 7д

## Как встроить в живой бот

Живой бот @SakhalinTenderDesk2026Bot сейчас живёт на чужом сервере, его кода
в этом репозитории нет — поэтому модуль сделан независимым и подключается
двумя правками (см. integrate_snippet.py):

1. В цикле проверки цен — одна строка после получения цены:

       storage.record_sample(conn, route, depart_date, source, price)

2. В сборке Dispatcher — одна строка:

       from strizh_chart.commands import chart_router
       dp.include_router(chart_router)

Требования: `pip install aiogram matplotlib` (matplotlib нужен только для PNG;
без него автоматически включается SVG-вариант). Файл бота должен видеть пакет
`strizh_chart` (положить папку рядом с main.py или добавить в PYTHONPATH).

## Локальная проверка (без Telegram)

    cd bot-prices
    PYTHONPATH=. python3 -m strizh_chart.cli --db /tmp/demo.db demo --out /tmp/chart.png
    PYTHONPATH=. python3 tests/test_smoke.py

`demo` создаёт синтетическую историю (цена падает к середине недели) и рисует
график — наглядно видно формат того, что получит пользователь.

## Загрузка истории из существующих данных

Если у Леонида уже есть выгрузка цен (JSONL), её можно загрузить без
изменения кода бота:

    python3 -m strizh_chart.cli --db /path/prices.db ingest samples.jsonl

Формат строки JSON: {"route": "...", "date": "2026-07-14", "source": "Авиасейлс",
"price": 18768, "checked_at": "2026-07-14T06:00:00+00:00"}
