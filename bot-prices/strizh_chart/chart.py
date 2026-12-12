"""Отрисовка календаря цен в стиле Ozon Travel / Яндекс.Путешествий.

Три режима:
  * ``calendar`` — календарь цен: сетка «неделя × дни», в каждой ячейке дата и
    цена, цвет ячейки по цене (зелёный → жёлтый → красный), лучшие даты
    выделены рамкой и бейджем «дешевле всего», в ячейке стрелка изменения
    цены с прошлого замера («▼ −1 200 ₽»);
  * ``bars`` — столбиковая диаграмма минимальной цены по датам с суммами;
  * ``both`` (по умолчанию) — календарь сверху, столбики снизу.

Если matplotlib недоступен (ограниченный рантайм) — автоматически включается
SVG-запасной вариант (столбики, рисуются вручную rect+text).
"""
from __future__ import annotations

from dataclasses import dataclass, field
from datetime import date, datetime, timedelta
from pathlib import Path

from .storage import DatePoint

MONEY = lambda v: f"{int(v):,}".replace(",", " ") + " ₽"  # noqa: E731

# Палитра Ozon-подобная: дёшево — зелёный, средне — жёлтый, дорого — красный.
SCALE = ["#2fa84f", "#8bc34a", "#f2c94c", "#f2994a", "#eb5757"]
CELL_BG = "#f2f3f5"
CELL_EDGE = "#e0e2e5"
MUTED = "#c9ccd1"

MONTHS = [
    "январь", "февраль", "март", "апрель", "май", "июнь",
    "июль", "август", "сентябрь", "октябрь", "ноябрь", "декабрь",
]
MONTHS_SHORT = [
    "янв", "фев", "мар", "апр", "май", "июн",
    "июл", "авг", "сен", "окт", "ноя", "дек",
]
WEEKDAYS = ["Пн", "Вт", "Ср", "Чт", "Пт", "Сб", "Вс"]


@dataclass
class ChartData:
    route: str
    date_from: str
    date_to: str
    points: list[DatePoint]
    timeline: list[tuple[str, int]] = field(default_factory=list)
    timeline_date: str = ""         # дата, к которой относится хронология
    mode: str = "both"              # calendar | bars | both
    title: str = "Календарь цен"

    @property
    def best(self) -> DatePoint | None:
        if not self.points:
            return None
        return min(self.points, key=lambda p: (p.min_price, p.depart_date))

    @property
    def cheapest(self) -> list[DatePoint]:
        return sorted(self.points, key=lambda p: (p.min_price, p.depart_date))[:3]


def render(
    data: ChartData,
    out_path: str | Path,
    highlight_limit: int = 3,
) -> Path:
    """Построить диаграмму. Возвращает путь к готовому файлу."""
    out = Path(out_path)
    out.parent.mkdir(parents=True, exist_ok=True)
    try:
        return _render_png(data, out, highlight_limit)
    except ImportError:
        return _render_svg(data, out.with_suffix(".svg"), highlight_limit)


# ────────────────────────────── PNG (matplotlib) ──────────────────────────────

def _render_png(data: ChartData, out: Path, highlight_limit: int) -> Path:
    import matplotlib

    matplotlib.use("Agg")
    import matplotlib.pyplot as plt
    from matplotlib.colors import LinearSegmentedColormap
    from matplotlib.patches import Rectangle

    font = _pick_font()
    matplotlib.rcParams["font.family"] = font
    matplotlib.rcParams["axes.unicode_minus"] = False

    mode = data.mode if data.mode in ("calendar", "bars", "both") else "both"
    points = data.points

    if mode == "calendar":
        fig = plt.figure(figsize=(11.5, 8.6))
        ax = fig.add_axes([0.06, 0.12, 0.90, 0.66])
        _draw_calendar(ax, data, font, LinearSegmentedColormap, Rectangle, highlight_limit)
        _draw_legend(fig, data, font)
    elif mode == "bars":
        fig = plt.figure(figsize=(11.5, 6.6))
        ax = fig.add_axes([0.07, 0.13, 0.90, 0.74])
        _draw_bars(ax, data, font, highlight_limit)
    else:
        fig = plt.figure(figsize=(11.5, 13.6))
        ax_top = fig.add_axes([0.06, 0.44, 0.90, 0.38])
        ax_bot = fig.add_axes([0.09, 0.11, 0.87, 0.25])
        _draw_calendar(ax_top, data, font, LinearSegmentedColormap, Rectangle, highlight_limit)
        _draw_bars(ax_bot, data, font, highlight_limit)
        _draw_legend(fig, data, font, y=0.005, text_y=0.028)

    fig.patch.set_facecolor("white")
    fig.savefig(out, dpi=130, format="png", facecolor="white")
    plt.close(fig)
    return out


def _pick_font() -> str:
    """Шрифт с кириллицей (DejaVu Sans содержит кириллицу)."""
    try:
        from matplotlib import font_manager

        available = {f.name for f in font_manager.fontManager.ttflist}
        for name in ("DejaVu Sans", "Noto Sans", "Liberation Sans", "Arial"):
            if name in available:
                return name
    except Exception:
        pass
    return "DejaVu Sans"


def _draw_calendar(ax, data, font, cmap_cls, Rectangle, highlight_limit: int) -> None:
    """Календарь цен: недели — строки, дни — колонки (как у Ozon Travel)."""
    points = {p.depart_date: p for p in data.points}
    best = data.best
    best_dates = {p.depart_date for p in data.cheapest[:highlight_limit]}

    if not points:
        ax.axis("off")
        ax.text(0.5, 0.5, "Нет данных о ценах за период", ha="center", va="center", fontsize=14)
        return

    dates = [datetime.strptime(d, "%Y-%m-%d").date() for d in sorted(points)]
    d_min, d_max = dates[0], dates[-1]
    grid_start = d_min - timedelta(days=d_min.weekday())
    grid_end = d_max + timedelta(days=6 - d_max.weekday())
    n_cols = 7
    n_rows = ((grid_end - grid_start).days + 1) // n_cols

    prices = [p.min_price for p in data.points]
    lo, hi = min(prices), max(prices)
    if hi == lo:
        hi = lo + 1
    cmap = cmap_cls.from_list("price", SCALE)

    ax.set_xlim(-1.55, n_cols)
    ax.set_ylim(n_rows, 0)  # верхняя строка — самые ранние дни
    ax.set_xticks([])
    ax.set_yticks([])
    for spine in ax.spines.values():
        spine.set_visible(False)
    ax.tick_params(left=False, bottom=False)

    # дни недели — заголовки колонок (как в календаре Ozon)
    for col in range(n_cols):
        ax.text(
            col + 0.5, -0.30, WEEKDAYS[col], ha="center", va="center",
            fontsize=9.5, color="#9aa0a6",
        )

    # названия месяцев — слева от строки недели, где месяц сменился
    prev_month = None
    for row in range(n_rows):
        cur = grid_start + timedelta(days=row * n_cols)
        if cur.month != prev_month:
            ax.text(
                -1.50, row + 0.5, f"{MONTHS[cur.month - 1].capitalize()}",
                ha="left", va="center", fontsize=11.5, fontweight="bold",
                color="#3c4043", clip_on=False,
            )
            prev_month = cur.month

    for row in range(n_rows):
        for col in range(n_cols):
            day = grid_start + timedelta(days=row * n_cols + col)
            iso = day.isoformat()
            x, y = col, row
            p = points.get(iso)
            in_period = d_min <= day <= d_max
            if p is None:
                face = CELL_BG if in_period else "#fafafa"
                ax.add_patch(
                    Rectangle((x + 0.03, y + 0.03), 0.94, 0.94,
                              facecolor=face, edgecolor=CELL_EDGE, linewidth=1.0)
                )
                if in_period:
                    ax.text(x + 0.12, y + 0.16, str(day.day), fontsize=9,
                            color="#c2c6cb", ha="left", va="top")
                continue

            ratio = (p.min_price - lo) / (hi - lo)
            face = cmap(0.12 + 0.76 * ratio)
            ax.add_patch(
                Rectangle((x + 0.03, y + 0.03), 0.94, 0.94,
                          facecolor=face, edgecolor=CELL_EDGE, linewidth=1.0)
            )
            # текст цены — тёмный на светлых ячейках, белый на тёмно-красных
            dark = ratio > 0.72
            tc = "white" if dark else "#1f2328"
            ax.text(x + 0.5, y + 0.30, f"{day.day}", fontsize=9, ha="center",
                    va="center", color="#ffffffcc" if dark else "#7a8087")
            ax.text(x + 0.5, y + 0.58, MONEY(p.min_price).replace(" ₽", ""),
                    fontsize=12.5, fontweight="bold", ha="center", va="center", color=tc)
            # стрелка изменения с прошлого замера
            if p.delta not in (None, 0):
                arrow = "▼" if p.delta < 0 else "▲"
                dcol = "#127a3a" if p.delta < 0 else "#b3261e"
                ax.text(x + 0.5, y + 0.83,
                        f"{arrow} {abs(p.delta):,}".replace(",", " ") + " ₽",
                        fontsize=9.5, fontweight="bold", ha="center", va="center",
                        color=dcol if not dark else "#ffffff")
            if iso in best_dates:
                edge = "#0b6b34" if iso == (best.depart_date if best else "") else "#2fa84f"
                lw = 3.0 if iso == (best.depart_date if best else "") else 1.8
                ax.add_patch(
                    Rectangle((x + 0.03, y + 0.03), 0.94, 0.94,
                              facecolor="none", edgecolor=edge, linewidth=lw)
                )
                if iso == (best.depart_date if best else ""):
                    ax.text(x + 0.5, y + 0.10, "дешевле всего", fontsize=8.5,
                            fontweight="bold", ha="center", va="center",
                            color="white", bbox=dict(boxstyle="round,pad=0.25",
                                                    facecolor="#0b6b34", edgecolor="none"))

    # шапка — текстом над сеткой
    ax.text(0.0, -1.05, f"{data.route} · {data.date_from} — {data.date_to}",
            fontsize=15, fontweight="bold", color="#1f2328", ha="left", va="center",
            transform=ax.transData, clip_on=False)
    sub = "Календарь цен"
    if best:
        sub += f" · лучшая цена {MONEY(best.min_price)}"
        if best.prev_price is not None and best.delta:
            word = "подешевело" if best.delta < 0 else "подорожало"
            sub += f" · {word} на {MONEY(abs(best.delta))} (было {MONEY(best.prev_price)})"
    ax.text(0.0, -0.68, sub, fontsize=11, color="#4a4f55", ha="left", va="center",
            transform=ax.transData, clip_on=False)


def _draw_legend(fig, data: ChartData, font: str, y: float = 0.02, text_y: float = 0.048) -> None:
    """Градиентная шкала «дёшево → дорого» с границами диапазона."""
    import numpy as np
    from matplotlib.colors import LinearSegmentedColormap

    prices = [p.min_price for p in data.points]
    if not prices:
        return
    lo, hi = min(prices), max(prices)
    cmap = LinearSegmentedColormap.from_list("price", SCALE)
    axl = fig.add_axes([0.06, y, 0.26, 0.018])
    grad = np.linspace(0, 1, 256).reshape(1, -1)
    axl.imshow(grad, aspect="auto", cmap=cmap, interpolation="bilinear")
    axl.set_xticks([])
    axl.set_yticks([])
    for s in axl.spines.values():
        s.set_visible(True)
        s.set_color("#c8ccd0")
    fig.text(0.065, text_y + 0.016, "дешевле", fontsize=9.5, color="#6b7076", ha="left")
    fig.text(0.315, text_y + 0.016, "дороже", fontsize=9.5, color="#6b7076", ha="right")
    fig.text(0.065, text_y, MONEY(lo), fontsize=10, color="#1f2328", ha="left")
    fig.text(0.315, text_y, MONEY(hi), fontsize=10, color="#1f2328", ha="right")
    fig.text(0.40, text_y + 0.008,
             "рамка — самая дешёвая дата · стрелка — изменение с прошлой проверки",
             fontsize=9.5, color="#8a9096", ha="left", va="center")


def _draw_bars(ax, data, font, highlight_limit: int) -> None:
    """Столбиковая диаграмма минимальной цены по датам с подписями сумм."""
    from matplotlib.ticker import FuncFormatter

    points = data.points
    if not points:
        ax.axis("off")
        return
    labels = [_short_date(p.depart_date) for p in points]
    values = [p.min_price for p in points]
    cheapest_idx = {
        i for i in sorted(range(len(values)), key=lambda i: values[i])[:highlight_limit]
    }
    colors = ["#2fa84f" if i in cheapest_idx else "#6b8fb5" for i in range(len(values))]
    bars = ax.bar(range(len(values)), values, color=colors, width=0.62, zorder=3)
    top = max(values)
    many = len(values) > 12
    for i, bar in enumerate(bars):
        ax.text(
            bar.get_x() + bar.get_width() / 2,
            bar.get_height() + top * 0.02,
            MONEY(values[i]),
            ha="center", va="bottom",
            fontsize=8.5 if many else 10,
            rotation=90 if many else 0,
            fontweight="bold" if i in cheapest_idx else "normal",
            color="#0b6b34" if i in cheapest_idx else "#333",
        )
    step = 1 if len(labels) <= 14 else 2
    ax.set_xticks(range(0, len(labels), step))
    ax.set_xticklabels(labels[::step], fontsize=10)
    ax.set_ylabel("Минимальная цена, ₽", fontsize=11)
    ax.set_xlabel("Дата вылета", fontsize=11)
    ax.set_title(f"{data.route} · {data.date_from} — {data.date_to}\n"
                 "Цена по датам: минимальная стоимость", fontsize=13,
                 fontweight="bold", loc="left", pad=12)
    ax.yaxis.set_major_formatter(FuncFormatter(lambda v, _p: f"{int(v):,}".replace(",", " ")))
    ax.grid(axis="y", alpha=0.25, zorder=0)
    ax.set_ylim(0, top * 1.18)
    ax.set_axisbelow(True)


def _short_date(iso: str) -> str:
    try:
        y, m, d = iso.split("-")
        return f"{d}.{m}"
    except ValueError:
        return iso


# ────────────────────────────── SVG (запасной вариант) ──────────────────────────────

def _render_svg(data: ChartData, out: Path, highlight_limit: int) -> Path:
    points = data.points
    values = [p.min_price for p in points]
    cheapest_idx = {
        i for i in sorted(range(len(values)), key=lambda i: values[i])[:highlight_limit]
    }
    w, h = 1000, 480
    pad_l, pad_b, pad_t = 90, 70, 100
    top = max(values) if values else 1
    n = max(1, len(points))
    slot = (w - pad_l - 30) / n
    bar_w = slot * 0.62
    best = data.best
    parts = [
        f'<svg xmlns="http://www.w3.org/2000/svg" width="{w}" height="{h}" '
        f'viewBox="0 0 {w} {h}" font-family="DejaVu Sans, Arial, sans-serif">',
        f'<rect width="{w}" height="{h}" fill="white"/>',
        f'<text x="{w/2}" y="34" text-anchor="middle" font-size="20" font-weight="bold">'
        f'{_esc(data.route)}</text>',
        f'<text x="{w/2}" y="60" text-anchor="middle" font-size="13">'
        f'минимальная цена, {_esc(data.date_from)} — {_esc(data.date_to)}</text>',
    ]
    if best:
        parts.append(
            f'<text x="{w/2}" y="82" text-anchor="middle" font-size="13" fill="#0b6b34">'
            f'лучшая цена: {_esc(MONEY(best.min_price))}</text>'
        )
    for g in range(5):
        y = h - pad_b - (h - pad_b - pad_t) * g / 4
        val = top * g / 4
        parts.append(
            f'<line x1="{pad_l}" y1="{y:.1f}" x2="{w-30}" y2="{y:.1f}" stroke="#e3e3e3"/>'
            f'<text x="{pad_l-8}" y="{y+4:.1f}" font-size="11" text-anchor="end">'
            f'{int(val):,}</text>'.replace(",", " ")
        )
    for i, p in enumerate(points):
        bh = (h - pad_b - pad_t) * (p.min_price / top)
        x = pad_l + slot * i + (slot - bar_w) / 2
        y = h - pad_b - bh
        color = "#2fa84f" if i in cheapest_idx else "#6b8fb5"
        parts.append(
            f'<rect x="{x:.1f}" y="{y:.1f}" width="{bar_w:.1f}" height="{bh:.1f}" fill="{color}"/>'
        )
        parts.append(
            f'<text x="{x + bar_w/2:.1f}" y="{y-6:.1f}" font-size="11" text-anchor="middle">'
            f'{_esc(MONEY(p.min_price))}</text>'
        )
        parts.append(
            f'<text x="{x + bar_w/2:.1f}" y="{h - pad_b + 18}" font-size="11" '
            f'text-anchor="middle">{_esc(_short_date(p.depart_date))}</text>'
        )
    parts.append("</svg>")
    out.write_text("\n".join(parts), encoding="utf-8")
    return out


def _esc(text: str) -> str:
    return (
        str(text)
        .replace("&", "&amp;")
        .replace("<", "&lt;")
        .replace(">", "&gt;")
    )
