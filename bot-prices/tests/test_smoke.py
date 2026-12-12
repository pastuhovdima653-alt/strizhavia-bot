"""Смоук-тест расширения «Стриж Авиабилеты» — без Telegram и без сети.

    cd bot-prices && PYTHONPATH=. python3 tests/test_smoke.py
"""
from __future__ import annotations

import os
import sys
import tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

DB = Path(tempfile.mkdtemp(prefix="strizh-test-")) / "prices.db"
os.environ["STRIZH_PRICE_DB"] = str(DB)

from strizh_chart import storage  # noqa: E402
from strizh_chart.chart import ChartData, render  # noqa: E402
from strizh_chart.commands import (  # noqa: E402
    _caption, _extract_mode, _parse_period, _split_route,
)

FAIL = []


def check(name: str, cond: bool, extra: str = "") -> None:
    print(("ok   " if cond else "FAIL ") + name + (f" — {extra}" if extra else ""))
    if not cond:
        FAIL.append(name)


# ── периоды
p = _parse_period("2026-07-14", "2026-07-20")
check("период ISO", p is not None and p[0].isoformat() == "2026-07-14")
p = _parse_period("14.07", "20.07")
check("период ДД.ММ", p is not None and p[1].isoformat().endswith("-07-20"))
p = _parse_period("7д", "")
check("период «7д» = 7 дней", p is not None and (p[1] - p[0]).days == 6)
p = _parse_period("2026-07-20", "2026-07-14")
check("период переворачивается", p is not None and p[0].isoformat() == "2026-07-14")
check("мусор в периоде отклоняется", _parse_period("через", "неделю") is None)

# ── маршрут
check("маршрут из двух слов", _split_route(["Южно-Сахалинск", "Москва"]) ==
      "Южно-Сахалинск → Москва")
check("маршрут со стрелкой", _split_route(["Южно-Сахалинск", "→", "Москва"]) ==
      "Южно-Сахалинск → Москва")

# ── хранилище
conn = storage.connect(DB)
rows = []
for i in range(3):
    rows.append(storage.Sample("Южно-Сахалинск → Москва", "2026-07-14",
                                "Авиасейлс", 20000 - 500 * i, f"2026-07-1{i}T06:00:00+00:00"))
    rows.append(storage.Sample("Южно-Сахалинск → Москва", "2026-07-15",
                                "UniTicket", 17000 - 300 * i, f"2026-07-1{i}T06:00:00+00:00"))
storage.record_batch(conn, rows)
pts = storage.daily_summary(conn, "Южно-Сахалинск → Москва", "2026-07-01", "2026-07-31")
check("в базе 2 даты", len(pts) == 2, str([p.depart_date for p in pts]))
check("минимальная цена считается по истории",
      pts[0].min_price == 19000 and pts[1].min_price == 16400,
      f"{pts[0].min_price} / {pts[1].min_price}")
best = storage.cheapest(pts, 1)[0]
check("самый дешёвый вариант найден", best.depart_date == "2026-07-15", best.depart_date)
cap = _caption(pts, "Южно-Сахалинск → Москва", "2026-07-01", "2026-07-31")
check("подпись содержит сумму", "16 400 ₽" in cap)
check("подпись содержит дату", "2026-07-15" in cap)
check("изменение цены считается", pts[1].delta is not None and pts[1].prev_price == 16700,
      f"delta={pts[1].delta} prev={pts[1].prev_price}")
check("в подписи есть «было»", "было" in cap)

# ── режимы
rest, mode = _extract_mode(["7д", "--calendar", "Москва"])
check("флаг --calendar распознан", mode == "calendar" and "7д" in rest and "--calendar" not in rest)
_, mode2 = _extract_mode(["--bars"])
check("флаг --bars распознан", mode2 == "bars")
_, mode3 = _extract_mode([])
check("режим по умолчанию — both", mode3 == "both")

# ── график
data = ChartData("Южно-Сахалинск → Москва", "2026-07-01", "2026-07-31", pts,
                 storage.timeline(conn, "Южно-Сахалинск → Москва",
                                  depart_date=best.depart_date), best.depart_date)
out = render(data, DB.parent / "chart.png")
check("PNG построен", out.exists() and out.stat().st_size > 5000, f"{out} {out.stat().st_size} байт")

for m in ("calendar", "bars", "both"):
    d = ChartData(data.route, data.date_from, data.date_to, pts, mode=m)
    o = render(d, DB.parent / f"chart_{m}.png")
    check(f"PNG режима {m}", o.exists() and o.stat().st_size > 5000,
          f"{o.stat().st_size} байт")
    from PIL import Image
    with Image.open(o) as im:
        w, h = im.size
    check(f"ширина {m} ≥ 1000 px", w >= 1000, f"{w}x{h}")

# ── SVG-запасной вариант
from strizh_chart.chart import _render_svg  # noqa: E402
svg = _render_svg(data, DB.parent / "chart.svg", 3)
check("SVG построен", svg.exists() and "<svg" in svg.read_text(encoding="utf-8")[:200])

# ── повторная запись того же замера (идемпотентность истории)
storage.record_sample(conn, "Южно-Сахалинск → Москва", "2026-07-14", "Авиасейлс", 19500)
pts2 = storage.daily_summary(conn, "Южно-Сахалинск → Москва", "2026-07-01", "2026-07-31")
check("новый замер не ломает минимум", pts2[0].min_price == 19000)
check("счётчик замеров растёт", pts2[0].samples == 4, str(pts2[0].samples))

conn.close()
print()
print("ИТОГ:", "всё ок" if not FAIL else f"провалено: {FAIL}")
sys.exit(1 if FAIL else 0)
