"""Команды /chart и /prices для бота «Стриж Авиабилеты» (aiogram 3).

Подключение в живом боте (одна строка рядом с остальными роутерами):

    from strizh_chart.commands import chart_router
    dp.include_router(chart_router)

Команды:
    /chart <с> <по> [маршрут] [--calendar|--bars|--both] — календарь цен (Ozon Travel)
    /prices <с> <по> [маршрут] — тот же период текстом, без картинки

Форматы периода:
    2026-07-14 | 14.07.2026 | 14.07 — абсолютные даты;
    7д | неделю | 7 — «следующие N дней от сегодня»;
    сегодня / завтра.
"""
from __future__ import annotations

import tempfile
from datetime import date, datetime, timedelta
from pathlib import Path

from aiogram import Router
from aiogram.enums import ParseMode
from aiogram.filters import Command
from aiogram.types import Message, FSInputFile

from . import storage
from .chart import ChartData, render
from .storage import DatePoint

router = Router(name="strizh-chart")
chart_router = router  # алиас для dp.include_router(chart_router)

CHART_HELP = (
    "<b>Календарь цен</b>\n"
    "/chart &lt;с&gt; &lt;по&gt; [маршрут] — календарь цен по дням (как в Ozon Travel): "
    "в ячейке цена, цвет от зелёного (дёшево) до красного (дорого), "
    "лучшая дата помечена «дешевле всего».\n"
    "Флаги: <code>--calendar</code> — только календарь, <code>--bars</code> — только "
    "столбики по датам, <code>--both</code> — календарь + столбики (по умолчанию).\n"
    "/prices &lt;с&gt; &lt;по&gt; [маршрут] — тот же период текстом.\n"
    "Даты: 2026-07-14, 14.07.2026 или 14.07. Период «следующие N дней»: 7д, неделю, 7.\n"
    "Маршрут: <code>Южно-Сахалинск → Москва</code> (можно без →).\n"
    "Пример: <code>/chart 2026-07-14 2026-07-20 Южно-Сахалинск → Москва</code>\n"
    "Пример: <code>/chart 7д Южно-Сахалинск Москва --calendar</code>"
)

EXAMPLE = "/chart 2026-07-14 2026-07-20 Южно-Сахалинск → Москва"

MODES = {"--calendar": "calendar", "--bars": "bars", "--both": "both"}


def _extract_mode(words: list[str]) -> tuple[list[str], str]:
    """Вынимает флаг режима (--calendar/--bars/--both) из аргументов."""
    mode = "both"
    rest = []
    for w in words:
        key = w.strip().lower()
        if key in MODES:
            mode = MODES[key]
        else:
            rest.append(w)
    return rest, mode


# ───────────────────────────── разбор аргументов ─────────────────────────────

def _parse_day(token: str, base: date) -> date | None:
    t = token.strip().lower()
    if t in ("сегодня", "today"):
        return base
    if t in ("завтра", "tomorrow"):
        return base + timedelta(days=1)
    for fmt in ("%Y-%m-%d", "%d.%m.%Y", "%d.%m", "%Y/%m/%d", "%d/%m"):
        try:
            d = datetime.strptime(t, fmt).date()
        except ValueError:
            continue
        if fmt in ("%d.%m", "%d/%m"):
            d = d.replace(year=base.year)
        return d
    return None


def _parse_period(arg_from: str, arg_to: str, today: date | None = None) -> tuple[date, date] | None:
    base = today or date.today()
    a, b = arg_from.strip(), arg_to.strip()
    if a.lower() in ("7д", "неделю", "неделя", "7") and not b:
        return base, base + timedelta(days=6)
    d1 = _parse_day(a, base)
    d2 = _parse_day(b, base)
    if d1 and d2:
        if d2 < d1:
            d1, d2 = d2, d1
        return d1, d2
    # «7д» + «2026-07-20»
    if a.lower() in ("7д", "неделю", "неделя", "7"):
        d2 = _parse_day(b, base)
        if d2:
            return d2 - timedelta(days=6), d2
    if b.lower() in ("7д", "неделю", "неделя", "7"):
        d1 = _parse_day(a, base)
        if d1:
            return d1, d1 + timedelta(days=6)
    return None


def _split_route(words: list[str]) -> str | None:
    if not words:
        return None
    if any("→" in w or "->" in w for w in words):
        joined = " ".join(words)
        return joined.replace("->", "→")
    if len(words) >= 2:
        return f"{words[0]} → {words[1]}"
    return words[0]


def _fmt_money(v: int) -> str:
    return f"{int(v):,}".replace(",", " ") + " ₽"


def _caption(
    points: list[DatePoint],
    route: str,
    d_from: str,
    d_to: str,
    limit: int = 3,
) -> str:
    if not points:
        return (
            f"По маршруту <b>{route}</b> за {d_from} — {d_to} замеров пока нет.\n"
            "Как только бот сделает проверки, здесь появится диаграмма."
        )
    best = storage.cheapest(points, limit)
    lines = [f"<b>{route}</b> · {d_from} — {d_to}", ""]
    for i, p in enumerate(best, 1):
        arrow = ""
        if p.delta:
            word = "дешевле" if p.delta < 0 else "дороже"
            arrow = (
                f" (было {_fmt_money(p.prev_price)}, {word} на "
                f"{_fmt_money(abs(p.delta))})"
            )
        lines.append(
            f"{i}. <b>{p.depart_date}</b> — <b>{_fmt_money(p.min_price)}</b> "
            f"({p.last_source}, замеров: {p.samples}){arrow}"
        )
    lines.append("")
    lines.append(
        "На календаре зелёный — дёшево, красный — дорого; "
        "рамкой и подписью «дешевле всего» выделена лучшая дата, "
        "стрелка в ячейке — как изменилась цена с прошлой проверки."
    )
    return "\n".join(lines)


# ───────────────────────────── команды ─────────────────────────────

@router.message(Command("chart"))
async def cmd_chart(message: Message) -> None:
    text = (message.text or "").split()
    args = text[1:]
    if not args:
        await message.answer(
            "Формат: <code>/chart &lt;с&gt; &lt;по&gt; [маршрут]</code>\n" + CHART_HELP,
            parse_mode=ParseMode.HTML,
        )
        return
    args, mode = _extract_mode(args)
    arg_from = args[0]
    arg_to = args[1] if len(args) > 1 and not _looks_like_route(args[1]) else ""
    route_words = args[2:] if arg_to else args[1:]
    period = _parse_period(arg_from, arg_to)
    if period is None:
        await message.answer(
            "Не понял период. Примеры: <code>/chart 7д</code>, "
            "<code>/chart 2026-07-14 2026-07-20</code>, "
            "<code>/chart 14.07 20.07 Южно-Сахалинск Москва</code>",
            parse_mode=ParseMode.HTML,
        )
        return
    d1, d2 = period
    df, dt = d1.isoformat(), d2.isoformat()

    conn = storage.connect()
    try:
        route = _split_route(route_words)
        if route:
            route = storage.normalize_route(route)
            points = storage.daily_summary(conn, route, df, dt)
            if not points:
                alt = storage.routes(conn)
                await message.answer(
                    f"По маршруту <b>{route}</b> за {df} — {dt} замеров нет.\n"
                    + (
                        "Доступные маршруты: " + ", ".join(alt) + "\n"
                        if alt
                        else "История пока пустая.\n"
                    )
                    + "Подожди первую проверку цен или попроси Леонида включить запись истории.",
                    parse_mode=ParseMode.HTML,
                )
                return
        else:
            all_points = storage.daily_summary(conn, None, df, dt)
            if not all_points:
                await message.answer(
                    f"За период {df} — {dt} замеров пока нет. "
                    "Как только бот сделает проверки, появится диаграмма.",
                )
                return
            counts: dict[str, int] = {}
            for p in all_points:
                counts[p.depart_date] = counts.get(p.depart_date, 0) + 1
            # маршрут с наибольшим числом дат в периоде
            best_route = max(
                storage.routes(conn),
                key=lambda r: len(storage.daily_summary(conn, r, df, dt)),
            )
            route = best_route
            points = storage.daily_summary(conn, route, df, dt)

        best_date = storage.cheapest(points, 1)[0].depart_date
        tl = storage.timeline(conn, route, depart_date=best_date)
        data = ChartData(
            route=route,
            date_from=df,
            date_to=dt,
            points=points,
            timeline=tl,
            timeline_date=best_date,
            mode=mode,
        )
        tmpdir = Path(tempfile.mkdtemp(prefix="strizh-chart-"))
        out = render(data, tmpdir / "chart.png")
        caption = _caption(points, route, df, dt)
        photo = FSInputFile(out, filename="price_chart.png")
        if out.suffix == ".svg":
            await message.answer_document(document=photo, caption=caption, parse_mode=ParseMode.HTML)
        else:
            await message.answer_photo(photo=photo, caption=caption, parse_mode=ParseMode.HTML)
    finally:
        conn.close()


@router.message(Command("prices"))
async def cmd_prices(message: Message) -> None:
    text = (message.text or "").split()
    args = text[1:]
    arg_from = args[0] if args else ""
    arg_to = args[1] if len(args) > 1 and not _looks_like_route(args[1]) else ""
    route_words = args[2:] if arg_to else args[1:]
    period = _parse_period(arg_from, arg_to)
    if period is None:
        await message.answer(
            "Формат: <code>/prices &lt;с&gt; &lt;по&gt; [маршрут]</code>\n" + CHART_HELP,
            parse_mode=ParseMode.HTML,
        )
        return
    d1, d2 = period
    df, dt = d1.isoformat(), d2.isoformat()
    conn = storage.connect()
    try:
        route = _split_route(route_words)
        if route:
            route = storage.normalize_route(route)
        points = storage.daily_summary(conn, route, df, dt)
        if not points:
            await message.answer("Замеров за этот период пока нет.")
            return
        lines = [f"<b>{route or 'все маршруты'}</b> · {df} — {dt}", ""]
        for p in points:
            lines.append(f"• {p.depart_date} — <b>{_fmt_money(p.min_price)}</b> ({p.last_source})")
        await message.answer("\n".join(lines), parse_mode=ParseMode.HTML)
    finally:
        conn.close()


def _looks_like_route(token: str) -> bool:
    t = token.strip().lower()
    return "→" in t or "->" in t or " " in t or "-" in t and not t.replace("-", "").isdigit()
