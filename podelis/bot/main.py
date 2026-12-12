"""Telegram-бот «Поделись рублём»: витрина платформы и вход в Mini App.

Демо-режим: реальных платежей нет, данные берутся из публичного API платформы.
"""
import datetime
import html
import logging
import os
import sqlite3
import time

import httpx
from fastapi import FastAPI, Request, Response
from fastapi.responses import JSONResponse

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
log = logging.getLogger("bot")
logging.getLogger("httpx").setLevel(logging.WARNING)

BOT_TOKEN = os.environ["BOT_TOKEN"]
WEBHOOK_SECRET = os.environ.get("WEBHOOK_SECRET", "")
API_BASE = "https://podelis-api.strizhavia.workers.dev/api"
MINIAPP_URL = "https://podelis-miniapp.pages.dev"
TG_API = f"https://api.telegram.org/bot{BOT_TOKEN}"

DATA_DIR = os.environ.get("DATA_DIR", "/data")
try:
    os.makedirs(DATA_DIR, exist_ok=True)
    probe = os.path.join(DATA_DIR, ".probe")
    with open(probe, "w") as f:
        f.write("x")
    os.remove(probe)
except Exception:
    DATA_DIR = "/tmp"
DB_PATH = os.path.join(DATA_DIR, "updates.db")

app = FastAPI()
client = httpx.AsyncClient(timeout=8.0)

CITIES = [
    ("yuzhno-sakhalinsk", "Южно-Сахалинск"),
    ("kholmsk", "Холмск"),
    ("khomutovo", "Хомутово"),
    ("yuzhno-kurilsk", "Южно-Курильск"),
    ("okorotovo", "Окоротово"),
    ("aleksandrovsk-sakhalinskiy", "Александровск-Сахалинский"),
]
CITY_NAME = {slug: name for slug, name in CITIES}
CITY_SHORT = {
    "yuzhno-sakhalinsk": "yuzhno",
    "kholmsk": "kholmsk",
    "khomutovo": "khomutovo",
    "yuzhno-kurilsk": "kurilsk",
    "okorotovo": "okorotovo",
    "aleksandrovsk-sakhalinskiy": "aleksandr",
}

_cache: dict[str, tuple[float, object]] = {}


def db() -> sqlite3.Connection:
    conn = sqlite3.connect(DB_PATH)
    conn.execute("CREATE TABLE IF NOT EXISTS updates (id INTEGER PRIMARY KEY)")
    conn.commit()
    return conn


def seen(update_id: int) -> bool:
    try:
        conn = db()
        cur = conn.execute("INSERT OR IGNORE INTO updates (id) VALUES (?)", (update_id,))
        conn.commit()
        conn.close()
        return cur.rowcount == 0
    except Exception:
        log.exception("db error")
        return False


async def api(path: str, params: dict | None = None):
    key = path + "?" + repr(sorted((params or {}).items()))
    now = time.time()
    if key in _cache and now - _cache[key][0] < 60:
        return _cache[key][1]
    try:
        r = await client.get(f"{API_BASE}{path}", params=params or {})
        r.raise_for_status()
        data = r.json()
    except Exception as exc:
        log.warning("api %s failed: %s", path, exc)
        return None
    if not isinstance(data, dict) or not data.get("ok"):
        return None
    _cache[key] = (now, data)
    return data


async def tg(method: str, payload: dict) -> dict | None:
    try:
        r = await client.post(f"{TG_API}/{method}", json=payload)
        if r.status_code >= 400:
            log.warning("tg %s -> %s %s", method, r.status_code, r.text[:200])
            return None
        return r.json()
    except Exception:
        log.exception("tg call failed")
        return None


async def send(chat_id: int, text: str, keyboard: dict | None = None) -> None:
    payload: dict = {
        "chat_id": chat_id,
        "text": text,
        "parse_mode": "HTML",
        "disable_web_page_preview": True,
    }
    if keyboard:
        payload["reply_markup"] = keyboard
    await tg("sendMessage", payload)


async def answer(cb_id: str, text: str = "") -> None:
    payload = {"callback_query_id": cb_id}
    if text:
        payload["text"] = text[:200]
    await tg("answerCallbackQuery", payload)


def esc(v) -> str:
    return html.escape(str(v if v is not None else ""))


def money(n) -> str:
    try:
        return f"{int(round(float(n))):,}".replace(",", " ") + " ₽"
    except Exception:
        return "—"


def web_app_button(text: str = "🚀 Открыть приложение") -> dict:
    return {"inline_keyboard": [[{"text": text, "web_app": {"url": MINIAPP_URL}}]]}


def app_row() -> list[dict]:
    return [{"text": "🚀 Открыть приложение", "web_app": {"url": MINIAPP_URL}}]


def city_keyboard() -> dict:
    rows = []
    row: list[dict] = []
    for slug, name in CITIES:
        row.append({"text": name, "callback_data": f"c:{CITY_SHORT[slug]}"})
        if len(row) == 2:
            rows.append(row)
            row = []
    if row:
        rows.append(row)
    rows.append([{"text": "⬅️ Назад", "callback_data": "menu"}])
    return {"inline_keyboard": rows}


def home_keyboard() -> dict:
    return {
        "inline_keyboard": [
            app_row(),
            [
                {"text": "👤 Профиль", "callback_data": "profile"},
                {"text": "🏆 Топ", "callback_data": "top"},
            ],
            [
                {"text": "🏦 Мои копилки", "callback_data": "city_menu"},
                {"text": "❓ Помощь", "callback_data": "help"},
            ],
        ]
    }


# --- Экраны -----------------------------------------------------------------

def screen_start() -> tuple[str, dict]:
    text = (
        "👋 <b>«Поделись рублём»</b>\n"
        "Платформа, где жители Сахалина вместе копят деньги и вещи на нужды своего города.\n"
        "\n"
        "🏦 Копилки — сборы с отчётом о расходовании\n"
        "🤝 Задания — что можно сделать сегодня\n"
        "🎁 Розыгрыши — бесплатные билеты\n"
        "📊 Отчёт — куда идут средства\n"
        "\n"
        "⚠️ <b>Демо-режим:</b> реальных платежей нет, проект на стадии закрытой разработки. "
        "Цифры на площадке — демонстрационные."
    )
    return text, home_keyboard()


def screen_help() -> tuple[str, dict]:
    text = (
        "❓ <b>Команды бота</b>\n"
        "/start — приветствие и главное меню\n"
        "/pots — сводка по копилкам\n"
        "/deeds — задания недели\n"
        "/giveaways — розыгрыши\n"
        "/report — отчёт о средствах\n"
        "/profile — мои очки, уровень, серия и бейджи\n"
        "/top — топ по очкам и топ городов\n"
        "/mycity — мои копилки по городу\n"
        "/help — эта справка\n"
        "\n"
        "Кнопка «Мои копилки» спросит ваш город и покажет сборы рядом.\n"
        "⚠️ Демо-режим: платежей нет, ничего платить не нужно."
    )
    return text, {"inline_keyboard": [app_row(), [{"text": "⬅️ Назад", "callback_data": "menu"}]]}


UNAVAILABLE = (
    "🛰 <b>Данные временно недоступны</b>\n"
    "API платформы не отвечает. Откройте приложение — там актуальные копилки и задания."
)


async def screen_pots() -> tuple[str, dict]:
    data = await api("/pots")
    if not data or "pots" not in data:
        return UNAVAILABLE, {"inline_keyboard": [app_row(), [{"text": "⬅️ Назад", "callback_data": "menu"}]]}
    pots = data.get("pots") or []
    if not pots:
        return (
            "🏦 <b>Копилок пока нет</b>\n"
            "В базе платформы пока нет активных сборов. Загляните в приложение позже.",
            {"inline_keyboard": [app_row(), [{"text": "⬅️ Назад", "callback_data": "menu"}]]},
        )
    active = [p for p in pots if p.get("status") == "active"] or pots
    collected = sum(float(p.get("collected") or 0) for p in pots)
    goal = sum(float(p.get("goal") or 0) for p in pots)
    contrib = sum(int(p.get("contributors") or 0) for p in pots)
    top = max(pots, key=lambda p: float(p.get("collected") or 0))
    share = (float(top.get("collected") or 0) / float(top.get("goal") or 1)) * 100
    text = (
        "🏦 <b>Копилки</b>\n"
        f"Открыто сборов: <b>{len(active)}</b>, собрано <b>{money(collected)}</b> из {money(goal)}\n"
        f"Участников: <b>{contrib}</b>\n"
        f"Крупнее всего: «{esc(top.get('title'))}» — {money(top.get('collected'))} ({share:.0f}%)\n"
        "Все суммы демонстрационные."
    )
    return text, {"inline_keyboard": [app_row(), [{"text": "⬅️ Назад", "callback_data": "menu"}]]}


async def screen_deeds() -> tuple[str, dict]:
    data = await api("/tasks")
    if not data or "tasks" not in data:
        return UNAVAILABLE, {"inline_keyboard": [app_row(), [{"text": "⬅️ Назад", "callback_data": "menu"}]]}
    tasks = data.get("tasks") or []
    if not tasks:
        return (
            "🤝 <b>Заданий пока нет</b>\n"
            "Список недели пуст. Откройте приложение — там всегда видно актуальное.",
            {"inline_keyboard": [app_row(), [{"text": "⬅️ Назад", "callback_data": "menu"}]]},
        )
    points = sum(int(t.get("points") or 0) for t in tasks)
    lines = "\n".join(
        f"• {esc(t.get('title'))} — <b>{esc(t.get('points'))}</b> очков" for t in tasks[:3]
    )
    text = (
        "🤝 <b>Задания недели</b>\n"
        f"Всего заданий: <b>{len(tasks)}</b>, за них — <b>{points}</b> очков\n"
        f"{lines}\n"
        "Очки — демонстрационные, без реальных наград."
    )
    return text, {"inline_keyboard": [app_row(), [{"text": "⬅️ Назад", "callback_data": "menu"}]]}


async def screen_giveaways() -> tuple[str, dict]:
    data = await api("/giveaways")
    if not data or "giveaways" not in data:
        return UNAVAILABLE, {"inline_keyboard": [app_row(), [{"text": "⬅️ Назад", "callback_data": "menu"}]]}
    items = data.get("giveaways") or []
    if not items:
        return (
            "🎁 <b>Розыгрышей пока нет</b>\n"
            "Загляните в приложение — там появляются новые розыгрыши.",
            {"inline_keyboard": [app_row(), [{"text": "⬅️ Назад", "callback_data": "menu"}]]},
        )
    open_items = [g for g in items if g.get("status") == "open"] or items
    today = datetime.date.today().isoformat()
    dates = sorted([g.get("draw_date") for g in items if g.get("draw_date")])
    future = [d for d in dates if d >= today]
    nearest = future[0] if future else (dates[0] if dates else "—")
    parts = []
    for g in open_items[:3]:
        parts.append(f"• «{esc(g.get('title'))}» — {esc(g.get('draw_date'))}")
    text = (
        "🎁 <b>Розыгрыши</b>\n"
        f"Открыто розыгрышей: <b>{len(open_items)}</b>, ближайший розыгрыш — <b>{esc(nearest)}</b>\n"
        + "\n".join(parts)
        + "\n"
        "Участие бесплатное, шансы не покупаются и не продаются."
    )
    return text, {"inline_keyboard": [app_row(), [{"text": "⬅️ Назад", "callback_data": "menu"}]]}


async def screen_report() -> tuple[str, dict]:
    data = await api("/report")
    if not data or "report" not in data:
        return UNAVAILABLE, {"inline_keyboard": [app_row(), [{"text": "⬅️ Назад", "callback_data": "menu"}]]}
    rep = data.get("report") or {}
    incoming = sum(float(x.get("amount") or 0) for x in (rep.get("incoming") or []))
    outgoing = sum(float(x.get("amount") or 0) for x in (rep.get("outgoing") or []))
    text = (
        "📊 <b>Отчёт о средствах</b>\n"
        f"Период: <b>{esc(rep.get('period'))}</b>\n"
        f"Поступления: <b>{money(incoming)}</b>, расходы: <b>{money(outgoing)}</b>\n"
        f"Остаток: <b>{money(incoming - outgoing)}</b>\n"
        "Все цифры демонстрационные — тестовый режим."
    )
    return text, {"inline_keyboard": [app_row(), [{"text": "⬅️ Назад", "callback_data": "menu"}]]}


async def screen_city(slug: str) -> tuple[str, dict]:
    name = CITY_NAME.get(slug, slug)
    data = await api("/pots", {"city": slug})
    if not data or "pots" not in data:
        return (
            f"🏙 <b>{esc(name)}</b>\n🛰 Данные временно недоступны. Откройте приложение — там всё видно.",
            {"inline_keyboard": [app_row(), [{"text": "⬅️ Назад", "callback_data": "city_menu"}]]},
        )
    pots = data.get("pots") or []
    if not pots:
        return (
            f"🏙 <b>{esc(name)}</b>\n"
            "Сейчас в этом городе нет активных копилок. Откройте приложение — список там обновляется чаще.",
            {"inline_keyboard": [app_row(), [{"text": "⬅️ Назад", "callback_data": "city_menu"}]]},
        )
    collected = sum(float(p.get("collected") or 0) for p in pots)
    lines = []
    for p in pots[:4]:
        goal = float(p.get("goal") or 0)
        pct = (float(p.get("collected") or 0) / goal * 100) if goal else 0
        lines.append(
            f"• <b>{esc(p.get('title'))}</b> — {money(p.get('collected'))} из {money(goal)} ({pct:.0f}%)"
        )
    text = (
        f"🏙 <b>{esc(name)}</b>\n"
        f"Копилок в городе: <b>{len(pots)}</b>, собрано <b>{money(collected)}</b>\n"
        + "\n".join(lines)
        + "\n"
        "Суммы демонстрационные."
    )
    return text, {"inline_keyboard": [app_row(), [{"text": "⬅️ Назад", "callback_data": "city_menu"}]]}


async def screen_profile(chat_id: int) -> tuple[str, dict]:
    """Профиль игрока: очки, уровень, серия, бейджи (по Telegram ID)."""
    data = await api("/game/profile/by-tg", {"tg_id": chat_id})
    profile = (data or {}).get("profile")
    if not profile:
        text = (
            "👤 <b>Мой профиль</b>\n"
            "Профиль пока не создан. Откройте приложение — там заведутся очки, уровень и серия дней.\n"
            "\n"
            "⚠️ Демо-режим: платежей нет, вклады в копилки — демонстрационные."
        )
        return text, {"inline_keyboard": [app_row(), [{"text": "⬅️ Назад", "callback_data": "menu"}]]}
    level = profile.get("level") or {}
    badges = profile.get("badges") or []
    lines = []
    for b in badges[:6]:
        lines.append(f"• {esc(b.get('emoji', ''))} <b>{esc(b.get('title'))}</b> — {esc(b.get('desc', ''))}")
    text = (
        "👤 <b>Мой профиль</b>\n"
        f"Имя: <b>{esc(profile.get('name'))}</b>\n"
        f"Город: <b>{esc(CITY_NAME.get(profile.get('city'), profile.get('city')))}</b>\n"
        f"Очки: <b>{profile.get('points', 0)}</b> · Уровень <b>{level.get('level', 1)}</b> ({esc(level.get('title', ''))})\n"
        f"Серия дней: <b>{profile.get('streak', 0)}</b> · Заданий: <b>{profile.get('tasks_done', 0)}</b>\n"
        f"Вкладов (демо): <b>{profile.get('contributions', 0)}</b> · Розыгрышей: <b>{profile.get('giveaways', 0)}</b>\n"
        f"Бейджей: <b>{len(badges)}</b>\n"
        + ("\n".join(lines) if lines else "")
        + "\n\n⚠️ Демо-режим: реальных платежей нет."
    )
    return text, {"inline_keyboard": [app_row(), [{"text": "⬅️ Назад", "callback_data": "menu"}]]}


async def screen_top() -> tuple[str, dict]:
    """Топ по очкам: общий и по городам."""
    data = await api("/game/leaderboard")
    if not data or "rows" not in data:
        return UNAVAILABLE, {"inline_keyboard": [app_row(), [{"text": "⬅️ Назад", "callback_data": "menu"}]]}
    rows = data.get("rows") or []
    cities = data.get("cities") or []
    lines = []
    for i, r in enumerate(rows[:8], start=1):
        lines.append(f"{i}. <b>{esc(r.get('name'))}</b> — {r.get('points', 0)} очков (ур. {r.get('level', 1)})")
    city_lines = []
    for i, c in enumerate(cities[:6], start=1):
        city_lines.append(f"{i}. {esc(c.get('name'))} — {c.get('points', 0)} очков, {c.get('players', 0)} чел.")
    text = (
        "🏆 <b>Топ</b>\n"
        + ("\n".join(lines) if lines else "Пока никто не набрал очки.\n")
        + "\n\n<b>Топ городов</b>\n"
        + ("\n".join(city_lines) if city_lines else "—")
    )
    return text, {"inline_keyboard": [app_row(), [{"text": "⬅️ Назад", "callback_data": "menu"}]]}


async def screen_mycity(chat_id: int) -> tuple[str, dict]:
    """Город из профиля Mini App, если профиль есть; иначе — выбор города."""
    data = await api("/game/profile/by-tg", {"tg_id": chat_id})
    profile = (data or {}).get("profile")
    if profile and profile.get("city"):
        slug = profile.get("city")
        body, kb = await screen_city(slug)
        return body, kb
    return (
        "🏙 <b>Ваш город</b>\n"
        "Выберите город — покажу копилки рядом с вами.",
        city_keyboard(),
    )


# --- Роутинг ----------------------------------------------------------------

async def handle_message(msg: dict) -> None:
    chat_id = msg.get("chat", {}).get("id")
    if not chat_id:
        return
    text = (msg.get("text") or "").strip()
    cmd = ""
    if text.startswith("/"):
        cmd = text.split()[0].split("@")[0].lower()
    if cmd == "/start":
        body, kb = screen_start()
    elif cmd == "/help":
        body, kb = screen_help()
    elif cmd == "/pots":
        body, kb = await screen_pots()
    elif cmd == "/deeds":
        body, kb = await screen_deeds()
    elif cmd == "/giveaways":
        body, kb = await screen_giveaways()
    elif cmd == "/report":
        body, kb = await screen_report()
    elif cmd == "/profile":
        body, kb = await screen_profile(chat_id)
    elif cmd == "/top":
        body, kb = await screen_top()
    elif cmd in ("/mycity", "/pots_city", "/city"):
        body, kb = await screen_mycity(chat_id)
    else:
        body, kb = screen_start()
    await send(chat_id, body, kb)


async def handle_callback(cb: dict) -> None:
    cb_id = cb.get("id")
    data = cb.get("data") or ""
    chat_id = (cb.get("message") or {}).get("chat", {}).get("id")
    try:
        if data == "menu":
            body, kb = screen_start()
        elif data == "help":
            body, kb = screen_help()
        elif data == "profile":
            body, kb = await screen_profile(chat_id)
        elif data == "top":
            body, kb = await screen_top()
        elif data == "city_menu":
            body = "🏙 <b>Ваш город</b>\nВыберите город — покажу копилки рядом с вами."
            kb = city_keyboard()
        elif data.startswith("c:"):
            slug = next((s for s, sh in CITY_SHORT.items() if sh == data[2:]), None)
            if slug:
                body, kb = await screen_city(slug)
            else:
                body, kb = screen_start()
        else:
            body, kb = screen_start()
        if chat_id:
            await send(chat_id, body, kb)
        await answer(cb_id)
    except Exception:
        log.exception("callback failed")
        if cb_id:
            await answer(cb_id, "Что-то пошло не так. Попробуйте ещё раз.")


@app.post("/webhook")
async def webhook(request: Request) -> Response:
    if request.headers.get("X-Telegram-Bot-Api-Secret-Token") != WEBHOOK_SECRET:
        return Response(status_code=403)
    try:
        update = await request.json()
    except Exception:
        return Response(status_code=200)
    try:
        uid = update.get("update_id")
        if isinstance(uid, int) and seen(uid):
            return Response(status_code=200)
        if "callback_query" in update:
            await handle_callback(update["callback_query"])
        elif "message" in update:
            await handle_message(update["message"])
    except Exception:
        log.exception("update failed")
    return Response(status_code=200)


@app.get("/")
async def root() -> JSONResponse:
    return JSONResponse({"ok": True, "bot": "podelis", "demo": True})
