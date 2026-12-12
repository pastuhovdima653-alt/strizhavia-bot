"""Хранилище истории цен (SQLite) для календаря цен в стиле Ozon Travel.

Схема
-----
price_samples — каждая проверка цены по конкретной дате и источнику:

    id           INTEGER PK
    route        TEXT    «Южно-Сахалинск → Москва» (нормализованный вид)
    origin       TEXT    код/название города вылета
    destination  TEXT    код/название города назначения
    depart_date  TEXT    YYYY-MM-DD (дата вылета)
    source       TEXT    «Авиасейлс», «UniTicket», …
    price_rub    INTEGER цена в рублях
    checked_at   TEXT    ISO-8601 момент проверки (UTC)

Индексы: (route, depart_date), (checked_at), (source).

price_meta — служебные пары ключ/значение (последняя проверка, версия схемы).

Путь к базе: переменная окружения STRIZH_PRICE_DB, иначе
<папка пакета>/../data/prices.db
"""
from __future__ import annotations

import os
import sqlite3
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path
from typing import Iterable, Sequence

DEFAULT_DB = Path(__file__).resolve().parent.parent / "data" / "prices.db"

SCHEMA = """
CREATE TABLE IF NOT EXISTS price_samples (
    id           INTEGER PRIMARY KEY AUTOINCREMENT,
    route        TEXT    NOT NULL,
    origin       TEXT    NOT NULL DEFAULT '',
    destination  TEXT    NOT NULL DEFAULT '',
    depart_date  TEXT    NOT NULL,
    source       TEXT    NOT NULL,
    price_rub    INTEGER NOT NULL,
    checked_at   TEXT    NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_samples_route_date ON price_samples(route, depart_date);
CREATE INDEX IF NOT EXISTS idx_samples_checked    ON price_samples(checked_at);
CREATE INDEX IF NOT EXISTS idx_samples_source    ON price_samples(source);

CREATE TABLE IF NOT EXISTS price_meta (
    key   TEXT PRIMARY KEY,
    value TEXT NOT NULL
);
"""


def db_path(path: str | os.PathLike | None = None) -> Path:
    """Путь к файлу базы: аргумент → STRIZH_PRICE_DB → значение по умолчанию."""
    if path:
        return Path(path)
    env = os.getenv("STRIZH_PRICE_DB")
    return Path(env) if env else DEFAULT_DB


def connect(path: str | os.PathLike | None = None) -> sqlite3.Connection:
    p = db_path(path)
    p.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(p, timeout=30)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode=WAL")
    conn.executescript(SCHEMA)
    return conn


def now_iso() -> str:
    return datetime.now(timezone.utc).replace(microsecond=0).isoformat()


@dataclass(frozen=True)
class Sample:
    route: str
    depart_date: str
    source: str
    price_rub: int
    checked_at: str
    origin: str = ""
    destination: str = ""


def normalize_route(route: str) -> str:
    """«южно-сахалинск  ->  москва» → «Южно-Сахалинск → Москва» (для ключа в БД)."""
    parts = [p.strip() for p in route.replace("->", "→").split("→") if p.strip()]
    if len(parts) == 2:
        return f"{parts[0]} → {parts[1]}"
    return route.strip()


def record_sample(
    conn: sqlite3.Connection,
    route: str,
    depart_date: str,
    source: str,
    price_rub: int,
    checked_at: str | None = None,
    origin: str = "",
    destination: str = "",
) -> int:
    """Записать один замер цены. Возвращает id строки."""
    cur = conn.execute(
        "INSERT INTO price_samples "
        "(route, origin, destination, depart_date, source, price_rub, checked_at) "
        "VALUES (?,?,?,?,?,?,?)",
        (
            normalize_route(route),
            origin,
            destination,
            depart_date,
            source,
            int(price_rub),
            checked_at or now_iso(),
        ),
    )
    conn.commit()
    return int(cur.lastrowid)


def record_batch(
    conn: sqlite3.Connection,
    rows: Iterable[Sample],
) -> int:
    n = 0
    for r in rows:
        record_sample(
            conn,
            r.route,
            r.depart_date,
            r.source,
            r.price_rub,
            r.checked_at,
            r.origin,
            r.destination,
        )
        n += 1
    return n


def set_meta(conn: sqlite3.Connection, key: str, value: str) -> None:
    conn.execute(
        "INSERT INTO price_meta(key,value) VALUES(?,?) "
        "ON CONFLICT(key) DO UPDATE SET value=excluded.value",
        (key, value),
    )
    conn.commit()


def get_meta(conn: sqlite3.Connection, key: str) -> str | None:
    row = conn.execute("SELECT value FROM price_meta WHERE key=?", (key,)).fetchone()
    return row["value"] if row else None


def routes(conn: sqlite3.Connection) -> list[str]:
    rows = conn.execute(
        "SELECT DISTINCT route FROM price_samples ORDER BY route"
    ).fetchall()
    return [r["route"] for r in rows]


def samples_for_route(
    conn: sqlite3.Connection,
    route: str | None = None,
    date_from: str | None = None,
    date_to: str | None = None,
) -> list[sqlite3.Row]:
    sql = "SELECT * FROM price_samples WHERE 1=1"
    args: list = []
    if route:
        sql += " AND route = ?"
        args.append(normalize_route(route))
    if date_from:
        sql += " AND depart_date >= ?"
        args.append(date_from)
    if date_to:
        sql += " AND depart_date <= ?"
        args.append(date_to)
    sql += " ORDER BY depart_date, checked_at"
    return list(conn.execute(sql, args).fetchall())


@dataclass(frozen=True)
class DatePoint:
    """Сводка по одной дате вылета."""

    depart_date: str
    min_price: int          # минимальная цена за всю историю наблюдений
    last_price: int         # цена последнего замера
    last_source: str
    last_checked_at: str
    samples: int
    prev_price: int | None = None   # цена предыдущей проверки (для «было/стало»)
    delta: int | None = None        # last_price − prev_price (<0 — подешевело)


def daily_summary(
    conn: sqlite3.Connection,
    route: str | None = None,
    date_from: str | None = None,
    date_to: str | None = None,
) -> list[DatePoint]:
    """Минимальная, последняя и предыдущая цены по каждой дате вылета в периоде."""
    rows = samples_for_route(conn, route, date_from, date_to)
    grouped: dict[str, list[sqlite3.Row]] = {}
    for r in rows:
        grouped.setdefault(r["depart_date"], []).append(r)
    out: list[DatePoint] = []
    for date in sorted(grouped):
        items = grouped[date]
        last = items[-1]
        # Группируем замеры по моменту проверки: в один момент цена могла прийти
        # от нескольких источников — берём минимальную.
        by_moment: dict[str, int] = {}
        for i in items:
            ts = i["checked_at"]
            price = int(i["price_rub"])
            by_moment[ts] = price if ts not in by_moment else min(by_moment[ts], price)
        moments = sorted(by_moment)
        last_price = by_moment[moments[-1]] if moments else int(last["price_rub"])
        prev_price = by_moment[moments[-2]] if len(moments) >= 2 else None
        out.append(
            DatePoint(
                depart_date=date,
                min_price=min(i["price_rub"] for i in items),
                last_price=last_price,
                last_source=last["source"],
                last_checked_at=last["checked_at"],
                samples=len(items),
                prev_price=prev_price,
                delta=None if prev_price is None else last_price - prev_price,
            )
        )
    return out


def cheapest(
    points: Sequence[DatePoint],
    limit: int = 3,
) -> list[DatePoint]:
    """Самые дешёвые даты (по минимальной цене)."""
    return sorted(points, key=lambda p: (p.min_price, p.depart_date))[:limit]


def timeline(
    conn: sqlite3.Connection,
    route: str,
    depart_date: str | None = None,
) -> list[tuple[str, int]]:
    """Хронология замеров: [(checked_at, цена)] по маршруту (или по дате)."""
    sql = "SELECT checked_at, price_rub FROM price_samples WHERE route = ?"
    args: list = [normalize_route(route)]
    if depart_date:
        sql += " AND depart_date = ?"
        args.append(depart_date)
    sql += " ORDER BY checked_at"
    return [(r["checked_at"], int(r["price_rub"])) for r in conn.execute(sql, args)]


def running_min(values: Sequence[tuple[str, int]]) -> list[tuple[str, int]]:
    """Пошаговый минимум — «исторический минимум» на момент времени."""
    out: list[tuple[str, int]] = []
    cur = None
    for ts, price in values:
        cur = price if cur is None else min(cur, price)
        out.append((ts, cur))
    return out


def stats(conn: sqlite3.Connection) -> dict:
    row = conn.execute(
        "SELECT COUNT(*) AS n, COUNT(DISTINCT route) AS r, "
        "COUNT(DISTINCT depart_date) AS d, COUNT(DISTINCT source) AS s, "
        "MIN(checked_at) AS first, MAX(checked_at) AS last FROM price_samples"
    ).fetchone()
    return {
        "samples": row["n"],
        "routes": row["r"],
        "dates": row["d"],
        "sources": row["s"],
        "first_check": row["first"],
        "last_check": row["last"],
    }
