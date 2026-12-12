"""Кусок кода для вставки в живой бот «Стриж Авиабилеты».

Две правки — и в боте появляется история цен + команда /chart.

1) В цикле проверки цен (там, где бот получает цену и сравнивает её
   с прошлой) добавить запись в историю:

        from strizh_chart import storage

        conn = storage.connect()          # один раз при старте бота
        ...
        # сразу после получения price и depart_date:
        storage.record_sample(
            conn,
            route=f"{origin_title} → {destination_title}",
            depart_date=depart_date,       # 'YYYY-MM-DD'
            source=source_name,            # 'Авиасейлс' / 'UniTicket' / …
            price=price,
        )

2) При сборке Dispatcher подключить роутер:

        from strizh_chart.commands import chart_router
        dp.include_router(chart_router)

3) (необязательно) Добавить /chart в справку бота:

        from strizh_chart.commands import CHART_HELP
        # например: HELP = BASE_HELP + "\\n" + CHART_HELP
"""
from __future__ import annotations

from pathlib import Path

from strizh_chart import storage
from strizh_chart.commands import CHART_HELP, chart_router  # noqa: F401

BASE_HELP = (
    "<b>Админ-бот «Стриж Авиабилеты»</b>\n"
    "<b>Тексты</b>\n"
    "/list — текущие тексты блоков\n"
)

HELP = BASE_HELP + "\n" + CHART_HELP


def _demo() -> None:
    """Проверка без Telegram: записать замер и построить график."""
    conn = storage.connect()
    storage.record_sample(
        conn, "Южно-Сахалинск → Москва", "2026-07-14", "Авиасейлс", 18768
    )
    print(storage.daily_summary(conn, "Южно-Сахалинск → Москва", "2026-07-01", "2026-07-31"))
    print(Path(__file__).resolve().parent)


if __name__ == "__main__":
    _demo()
