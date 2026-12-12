"""Служебный CLI расширения «Стриж Авиабилеты».

    python -m strizh_chart.cli record --route "Южно-Сахалинск → Москва" \
        --date 2026-07-14 --source Авиасейлс --price 18768
    python -m strizh_chart.cli chart --route "Южно-Сахалинск → Москва" \
        --from 2026-07-14 --to 2026-07-20 --out /tmp/chart.png
    python -m strizh_chart.cli prices --from 7д
    python -m strizh_chart.cli ingest samples.jsonl
    python -m strizh_chart.cli stats
    python -m strizh_chart.cli demo --out /tmp/demo.png   # демо-данные + график
"""
from __future__ import annotations

import argparse
import json
import sys
from datetime import date, timedelta
from pathlib import Path

from . import storage
from .chart import ChartData, render
from .commands import _parse_period

DEMO_ROUTE = "Южно-Сахалинск → Москва"
DEMO_SOURCES = ["Авиасейлс", "UniTicket"]


def _demo_rows() -> list[storage.Sample]:
    """Синтетическая история: цена падает к середине недели и растёт к выходным.

    Период — 24 дня (пересекает месяц), у части дат цены нет вовсе (ячейки
    календаря пустые), у части — история с падением цены (стрелка в ячейке).
    """
    base = date.today() + timedelta(days=1)
    rows: list[storage.Sample] = []
    sources = ["Авиасейлс", "UniTicket"]
    # базовая цена по дням периода: волна + выходные дороже
    for i in range(24):
        d = base + timedelta(days=i)
        if d.weekday() >= 5:
            base_price = 21000 + 400 * (d.weekday() - 5) + 150 * i
        else:
            base_price = 19500 - 260 * i
        if i % 9 == 7:
            continue  # «нет цен» — ячейка останется пустой
        for j, src in enumerate(sources):
            for k, hour in enumerate((6, 12, 18, 23)):
                price = int(base_price * (1 + 0.04 * j) - 600 * k)
                if k == 0 and j == 0 and i % 4 == 0:
                    price = int(price * 1.12)  # раньше было дороже
                rows.append(
                    storage.Sample(
                        route=DEMO_ROUTE,
                        depart_date=d.isoformat(),
                        source=src,
                        price_rub=price,
                        checked_at=f"{d.isoformat()}T{hour:02d}:00:00+00:00",
                    )
                )
    return rows


def cmd_record(args: argparse.Namespace) -> int:
    conn = storage.connect(args.db)
    try:
        sid = storage.record_sample(
            conn,
            args.route,
            args.date,
            args.source,
            args.price,
            args.checked_at,
        )
        storage.set_meta(conn, "last_check_at", storage.now_iso())
        print(f"ok: sample #{sid} {args.route} {args.date} {args.source} {args.price} ₽")
    finally:
        conn.close()
    return 0


def cmd_ingest(args: argparse.Namespace) -> int:
    conn = storage.connect(args.db)
    n = 0
    try:
        for line in Path(args.file).read_text(encoding="utf-8").splitlines():
            line = line.strip()
            if not line or line.startswith("#"):
                continue
            d = json.loads(line)
            storage.record_sample(
                conn,
                d["route"],
                d["date"],
                d.get("source", "unknown"),
                d["price"],
                d.get("checked_at"),
                d.get("origin", ""),
                d.get("destination", ""),
            )
            n += 1
        storage.set_meta(conn, "last_check_at", storage.now_iso())
    finally:
        conn.close()
    print(f"ok: загружено {n} замеров")
    return 0


def cmd_chart(args: argparse.Namespace) -> int:
    period = _parse_period(args.date_from, args.date_to or "")
    if period is None:
        print("не понял период", file=sys.stderr)
        return 2
    d1, d2 = period
    df, dt = d1.isoformat(), d2.isoformat()
    conn = storage.connect(args.db)
    try:
        route = storage.normalize_route(args.route) if args.route else None
        points = storage.daily_summary(conn, route, df, dt)
        if not points:
            print("замеров нет", file=sys.stderr)
            return 3
        if not route:
            route = max(
                storage.routes(conn),
                key=lambda r: len(storage.daily_summary(conn, r, df, dt)),
            )
            points = storage.daily_summary(conn, route, df, dt)
        best = storage.cheapest(points, 1)[0]
        data = ChartData(
            route,
            df,
            dt,
            points,
            storage.timeline(conn, route, depart_date=best.depart_date),
            best.depart_date,
            mode=args.mode,
        )
        out = render(data, args.out)
        print(f"ok: {out}")
        for p in storage.cheapest(points, 3):
            print(f"  {p.depart_date} — {p.min_price} ₽ ({p.last_source})")
    finally:
        conn.close()
    return 0


def cmd_prices(args: argparse.Namespace) -> int:
    period = _parse_period(args.date_from, args.date_to or "")
    if period is None:
        print("не понял период", file=sys.stderr)
        return 2
    d1, d2 = period
    conn = storage.connect(args.db)
    try:
        route = storage.normalize_route(args.route) if args.route else None
        points = storage.daily_summary(conn, route, d1.isoformat(), d2.isoformat())
        for p in points:
            print(f"{p.depart_date}  {p.min_price:>8} ₽  {p.last_source}  "
                  f"(замеров {p.samples}, последний {p.last_checked_at})")
        print(storage.stats(conn))
    finally:
        conn.close()
    return 0


def cmd_stats(args: argparse.Namespace) -> int:
    conn = storage.connect(args.db)
    try:
        print(storage.stats(conn))
        print("маршруты:", ", ".join(storage.routes(conn)) or "—")
    finally:
        conn.close()
    return 0


def cmd_demo(args: argparse.Namespace) -> int:
    conn = storage.connect(args.db)
    try:
        rows = _demo_rows()
        storage.record_batch(conn, rows)
        storage.set_meta(conn, "last_check_at", storage.now_iso())
        print(f"ok: демо-замеров {len(rows)}")
    finally:
        conn.close()
    base = date.today() + timedelta(days=1)
    ns = argparse.Namespace(
        db=args.db,
        route=DEMO_ROUTE,
        date_from=base.isoformat(),
        date_to=(base + timedelta(days=args.days - 1)).isoformat(),
        out=args.out,
        mode=args.mode,
    )
    return cmd_chart(ns)


def main(argv: list[str] | None = None) -> int:
    p = argparse.ArgumentParser(prog="strizh_chart")
    p.add_argument("--db", default=None, help="путь к SQLite (по умолчанию STRIZH_PRICE_DB)")
    sub = p.add_subparsers(dest="cmd", required=True)

    r = sub.add_parser("record", help="записать один замер цены")
    r.add_argument("--route", required=True)
    r.add_argument("--date", required=True, help="YYYY-MM-DD")
    r.add_argument("--source", required=True)
    r.add_argument("--price", required=True, type=int)
    r.add_argument("--checked-at", default=None)
    r.set_defaults(func=cmd_record)

    i = sub.add_parser("ingest", help="загрузить JSONL с замерами")
    i.add_argument("file")
    i.set_defaults(func=cmd_ingest)

    c = sub.add_parser("chart", help="построить диаграмму")
    c.add_argument("--route", default=None)
    c.add_argument("--from", dest="date_from", required=True)
    c.add_argument("--to", dest="date_to", default=None)
    c.add_argument("--out", default="price_chart.png")
    c.add_argument("--mode", default="both",
                   choices=["calendar", "bars", "both"],
                   help="календарь, столбики или оба")
    c.set_defaults(func=cmd_chart)

    pr = sub.add_parser("prices", help="вывести цены текстом")
    pr.add_argument("--route", default=None)
    pr.add_argument("--from", dest="date_from", required=True)
    pr.add_argument("--to", dest="date_to", default=None)
    pr.set_defaults(func=cmd_prices)

    st = sub.add_parser("stats", help="статистика базы")
    st.set_defaults(func=cmd_stats)

    d = sub.add_parser("demo", help="демо-данные + диаграмма")
    d.add_argument("--out", default="price_chart_demo.png")
    d.add_argument("--mode", default="both",
                   choices=["calendar", "bars", "both"])
    d.add_argument("--days", type=int, default=7)
    d.set_defaults(func=cmd_demo)

    args = p.parse_args(argv)
    return args.func(args)


if __name__ == "__main__":
    raise SystemExit(main())
