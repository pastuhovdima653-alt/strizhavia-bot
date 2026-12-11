"""Админ-бот «Стриж Авиабилеты».

Сценарий: админ пишет боту в Telegram → бот меняет текст (или картинку) лендинга
→ коммит в GitHub → GitHub Actions деплоит сайт → бот пишет статус.

Запуск (long polling):
    python -m bot.main
или из папки bot/:
    python main.py

Webhook (если бот живёт за HTTPS-адресом):
    BOT_WEBHOOK=https://example.com/hook python -m bot.main
"""
from __future__ import annotations

import asyncio
import html
import io
import logging
import os
import re
import sys
from datetime import datetime
from pathlib import Path

from aiogram import Bot, Dispatcher, F, Router
from aiogram.client.default import DefaultBotProperties
from aiogram.enums import ParseMode
from aiogram.filters import Command, CommandStart
from aiogram.types import BotCommand, FSInputFile, Message
from aiogram.utils.keyboard import ReplyKeyboardMarkup, KeyboardButton

sys.path.insert(0, str(Path(__file__).resolve().parent))

import github  # noqa: E402
from config import CONFIG, add_state_admin, remove_state_admin  # noqa: E402

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
log = logging.getLogger("strizh-admin")

router = Router()

HELP = (
    "<b>Админ-бот «Стриж Авиабилеты»</b>\n"
    "Правка лендинга прямо из Telegram: бот меняет файл в репозитории, "
    "коммитит и деплоит сайт.\n\n"
    "<b>Тексты</b>\n"
    "/list — текущие тексты блоков\n"
    "/set «блок» «новый текст» — заменить текст блока\n"
    "/text «фрагмент» «новый текст» — произвольная правка текста в index.html\n"
    "/preview «фрагмент» «новый текст» — показать, как изменится текст, "
    "без применения (dry-run)\n\n"
    "<b>Картинки</b>\n"
    "/photo «блок» «ссылка» — поставить картинку по URL\n"
    "/photo «блок» «файл» — поставить картинку из файла "
    "(ищется в /workspace/files/inbound и bot/media)\n"
    "/photo «блок», затем фото — прислать фото в Telegram\n\n"
    "<b>Релиз</b>\n"
    "/deploy — запустить деплой вручную\n"
    "/status — статус последних деплоев\n"
    "/log [N] — последние коммиты и деплои (с автором и статусом)\n"
    "/rollback «sha» — откатить сайт на указанный коммит\n\n"
    "<b>Доступ</b>\n"
    "/help — эта справка\n"
    "/revoke [id] — снять доступ администратора\n\n"
    "Редактируются блоки, помеченные в index.html атрибутом data-content=\"имя\". "
    "Картинка кладётся в site/assets; если в index.html есть "
    "<img data-content=\"имя\"> — src обновится автоматически."
)

# Блоки с текстом (data-content="имя" на текстовых тегах).
BLOCKS = (
    "hero_h1",
    "hero_lead",
    "how_h2",
    "how_lead",
    "join_h2",
    "join_lead",
    "cta_final_h2",
    "cta_final_text",
)

MENU = ReplyKeyboardMarkup(
    keyboard=[
        [KeyboardButton(text="/list"), KeyboardButton(text="/status")],
        [KeyboardButton(text="/log"), KeyboardButton(text="/deploy")],
    ],
    resize_keyboard=True,
)

CONCLUSION_MARK = {
    "success": "🟢",
    "failure": "🔴",
    "cancelled": "⚪",
    "skipped": "⚪",
    "timed_out": "⏳",
    "action_required": "🟠",
    "neutral": "🟡",
}

DEPLOY_WORKFLOW = "deploy.yml"
DEPLOY_WORKFLOW_NAME = "Deploy site"
DEPLOY_TARGET = "cloudflare-pages"
SITE_URL = "https://strizhavia-site.pages.dev"

# Каталоги, где ищутся файлы для /photo <блок> <файл>.
MEDIA_DIRS = (
    Path("/workspace/files/inbound"),
    Path(__file__).resolve().parent / "media",
)

# Расширения, которые умеем класть в assets.
IMAGE_EXT = (".jpg", ".jpeg", ".png", ".webp", ".svg", ".gif", ".avif")

BOT_MARK = "[админ-бот]"  # метка в коммитах: push-деплой такие коммиты пропускает


async def guard(message: Message) -> bool:
    """Проверка доступа. В bootstrap-режиме выдаёт доступ первому написавшему."""
    user = message.from_user
    if not user:
        return False
    if user.id in CONFIG.admin_whitelist:
        return True
    if CONFIG.bootstrap_mode:
        add_state_admin(user.id)
        log.info("bootstrap: выдан доступ telegram id %s (%s)", user.id, user.username)
        await message.answer(
            f"Ваш Telegram ID: <code>{user.id}</code>\n"
            "Доступ записан — теперь бот работает только с вами.\n"
            "Команда /revoke снимет доступ.",
            parse_mode=ParseMode.HTML,
        )
        return True
    log.warning("отказ в доступе: telegram id %s (%s)", user.id, user.username)
    return False


@router.message(CommandStart())
async def cmd_start(message: Message) -> None:
    if not await guard(message):
        return
    await message.answer(HELP, reply_markup=MENU, parse_mode=ParseMode.HTML)


@router.message(Command("help"))
async def cmd_help(message: Message) -> None:
    if not await guard(message):
        return
    await message.answer(HELP, parse_mode=ParseMode.HTML)


@router.message(Command("list"))
async def cmd_list(message: Message) -> None:
    if not await guard(message):
        return
    try:
        file = github.get_file(CONFIG.github_file_path)
    except github.GitHubError as exc:
        await message.answer(f"Не удалось прочитать файл из GitHub: {exc}")
        return
    lines = ["Текущие тексты блоков:"]
    for block in BLOCKS:
        found = re.search(
            rf'<(\w+)[^>]*data-content="{re.escape(block)}"[^>]*>(.*?)</\1>',
            file.text,
            re.DOTALL,
        )
        value = html.unescape(re.sub(r"<[^>]+>", "", found.group(2)).strip()) if found else "— не найден —"
        lines.append(f"\n<b>{block}</b>\n{html.escape(value[:400])}")
    await message.answer("\n".join(lines), parse_mode=ParseMode.HTML)


@router.message(Command("set"))
async def cmd_set(message: Message) -> None:
    if not await guard(message):
        return
    args = (message.text or "").split(maxsplit=2)
    if len(args) < 3 or args[1] not in BLOCKS:
        await message.answer(
            "Формат: /set «блок» «новый текст»\n"
            f"Блоки: {', '.join(BLOCKS)}"
        )
        return
    block, value = args[1], args[2].strip()
    try:
        file = github.get_file(CONFIG.github_file_path)
        new_text, count = replace_block(file.text, block, value)
        if count == 0:
            await message.answer(f"Блок «{block}» не найден в {CONFIG.github_file_path}.")
            return
        sha = github.commit_file(
            file.path,
            new_text,
            f"feat: обновить блок {block} через админ-бота {BOT_MARK}",
            sha=file.sha,
        )
    except github.GitHubError as exc:
        await message.answer(f"Ошибка GitHub: {exc}")
        return
    await message.answer(f"Блок «{block}» обновлён, коммит {sha[:7]}. Запускаю деплой…")
    await message.answer(await deploy_and_report(sha, message))


@router.message(Command("text"))
async def cmd_text(message: Message) -> None:
    """Произвольная правка текста в index.html: /text <фрагмент> <новый текст>."""
    if not await guard(message):
        return
    parsed = parse_text_command(message.text or "", "/text")
    if parsed is None:
        await message.answer(
            'Формат: /text "фрагмент" новый текст\n'
            f"Файл: {CONFIG.github_file_path}\n"
            "Фрагмент с пробелами берите в кавычки; текст будет экранирован для HTML."
        )
        return
    needle, value = parsed
    if len(needle) < 3:
        await message.answer("Фрагмент слишком короткий (минимум 3 символов).")
        return
    try:
        file = github.get_file(CONFIG.github_file_path)
        if needle not in file.text:
            await message.answer(
                f"Фрагмент «{needle[:120]}» не найден в {CONFIG.github_file_path}."
            )
            return
        total = file.text.count(needle)
        escaped = html.escape(value, quote=False)
        # Меняем только первое вхождение: иначе короткий фрагмент размножается.
        new_text = file.text.replace(needle, escaped, 1)
        sha = github.commit_file(
            file.path,
            new_text,
            f"feat: правка текста в index.html через админ-бота {BOT_MARK}",
            sha=file.sha,
        )
    except github.GitHubError as exc:
        await message.answer(f"Ошибка GitHub: {exc}")
        return
    await message.answer(
        f"Заменено первое вхождение (всего найдено: {total}). "
        f"Коммит {sha[:7]}. Запускаю деплой…"
    )
    await message.answer(await deploy_and_report(sha, message))


@router.message(Command("preview"))
async def cmd_preview(message: Message) -> None:
    """Dry-run: показать, как изменится текст, ничего не применяя."""
    if not await guard(message):
        return
    parsed = parse_text_command(message.text or "", "/preview")
    if parsed is None:
        await message.answer(
            'Формат: /preview "фрагмент" новый текст\n'
            "Показывает, что изменится в index.html. Ничего не коммитится."
        )
        return
    needle, value = parsed
    try:
        file = github.get_file(CONFIG.github_file_path)
    except github.GitHubError as exc:
        await message.answer(f"Не удалось прочитать файл из GitHub: {exc}")
        return
    if needle not in file.text:
        await message.answer(
            f"Фрагмент «{needle[:120]}» не найден в {CONFIG.github_file_path} — "
            "ничего бы не изменилось."
        )
        return
    total = file.text.count(needle)
    context = 120
    pos = file.text.find(needle)
    before = file.text[max(0, pos - context):pos]
    after = file.text[pos + len(needle):pos + len(needle) + context]
    escaped = html.escape(value, quote=False)
    lines = [
        "<b>Предпросмотр (ничего не применено)</b>",
        f"Файл: {CONFIG.github_file_path}",
        f"Вхождений: {total} (изменится первое)",
        "",
        "<b>Было:</b>",
        f"…{html.escape(before)}<b>{html.escape(needle)}</b>{html.escape(after)}…",
        "",
        "<b>Станет:</b>",
        f"…{html.escape(before)}<b>{escaped}</b>{html.escape(after)}…",
    ]
    await message.answer("\n".join(lines), parse_mode=ParseMode.HTML)


@router.message(Command("photo"))
async def cmd_photo(message: Message) -> None:
    """/photo <блок> [url|файл] — поставить картинку в site/assets."""
    if not await guard(message):
        return
    args = (message.text or "").split(maxsplit=2)
    if len(args) < 2:
        await message.answer(
            "Формат: /photo «имя-файла» «ссылка или файл»\n"
            "Примеры:\n"
            "  /photo og-cover.svg https://site.com/cover.png\n"
            "  /photo og-cover.svg cover.png\n"
            "  /photo hero_pic — прислать фото следующим сообщением\n"
            "Файл ищется в /workspace/files/inbound и bot/media; "
            "если в index.html есть <img data-content=\"имя\"> — src обновится."
        )
        return
    target = args[1].strip()
    if len(args) < 3:
        message.bot._pending_block = target  # type: ignore[attr-defined]
        await message.answer(f"Пришлите изображение для «{target}».")
        return
    source = args[2].strip()
    try:
        name, data = await resolve_image(target, source)
    except ImageError as exc:
        await message.answer(f"Не удалось взять картинку: {exc}")
        return
    try:
        await publish_image(message, name, data, target)
    except github.GitHubError as exc:
        await message.answer(f"Ошибка GitHub: {exc}")
        return


@router.message(F.photo)
async def on_photo(message: Message) -> None:
    if not await guard(message):
        return
    pending = getattr(message.bot, "_pending_block", None)
    if pending is None:
        await message.answer(
            "Сначала укажите имя файла: /photo <имя-файла>, затем пришлите фото."
        )
        return
    file = await message.bot.get_file(message.photo[-1].file_id)
    buf = io.BytesIO()
    await file.download_to(buf)
    data = buf.getvalue()
    name = pending if "." in pending else f"{pending}.jpg"
    try:
        await publish_image(message, name, data, pending)
    except github.GitHubError as exc:
        await message.answer(f"Ошибка GitHub: {exc}")
        return


async def resolve_image(target: str, source: str) -> tuple[str, bytes]:
    """Возвращает (имя файла в assets, байты) по URL или по локальному файлу."""
    if source.startswith(("http://", "https://")):
        import httpx

        async with httpx.AsyncClient(timeout=60.0, follow_redirects=True) as client:
            resp = await client.get(source)
        if resp.status_code != 200:
            raise ImageError(f"сервер ответил {resp.status_code}")
        data = resp.content
        ext = guess_ext(source, resp.headers.get("content-type", ""))
    else:
        path = find_local_file(source)
        data = path.read_bytes()
        ext = path.suffix.lower()
    if not target.lower().endswith(IMAGE_EXT):
        target = f"{target}{ext or '.jpg'}"
    return target, data


def find_local_file(source: str) -> Path:
    """Ищет файл в MEDIA_DIRS (по имени) или берёт абсолютный путь."""
    direct = Path(source)
    if direct.is_absolute() and direct.is_file():
        return direct
    for base in MEDIA_DIRS:
        if not base.is_dir():
            continue
        candidate = base / source
        if candidate.is_file():
            return candidate
        matches = sorted(base.rglob(Path(source).name))
        if matches:
            return matches[0]
    raise ImageError(
        f"файл «{source}» не найден в {', '.join(str(d) for d in MEDIA_DIRS)}"
    )


def guess_ext(url: str, content_type: str) -> str:
    ext = Path(url.split("?")[0]).suffix.lower()
    if ext in IMAGE_EXT:
        return ext
    if "png" in content_type:
        return ".png"
    if "webp" in content_type:
        return ".webp"
    if "svg" in content_type:
        return ".svg"
    if "gif" in content_type:
        return ".gif"
    return ".jpg"


async def publish_image(message: Message, name: str, data: bytes, block: str) -> None:
    """Кладёт картинку в site/assets, правит index.html, коммитит и деплоит."""
    assets_path = f"{CONFIG.github_assets_dir}/{name}"
    sha = None
    try:
        existing = github.get_file_ref(assets_path, CONFIG.github_branch)
        sha = existing.sha
    except github.GitHubError:
        sha = None
    commit_sha = await asyncio.to_thread(
        github.commit_bytes,
        assets_path,
        data,
        f"feat: картинка {name} через админ-бота {BOT_MARK}",
        sha,
    )
    await message.answer(
        f"Файл {name} загружен ({len(data)} байт), коммит {commit_sha[:7]}. "
        "Правлю ссылку в index.html…"
    )
    try:
        index = github.get_file(CONFIG.github_file_path)
    except github.GitHubError as exc:
        await message.answer(f"Ошибка GitHub: {exc}")
        return
    new_text, count = replace_img(index.text, block, f"assets/{name}")
    new_text, count2 = replace_asset_refs(
        new_text, block, name, f"assets/{name}"
    )
    count += count2
    if new_text == index.text:
        count = 0
    if count:
        index_sha = github.commit_file(
            index.path,
            new_text,
            f"feat: обновить картинку блока {block} через админ-бота {BOT_MARK}",
            sha=index.sha,
        )
    else:
        index_sha = commit_sha
    await message.answer(
        f"Картинка {name} в {CONFIG.github_assets_dir}, ссылка в index.html "
        f"{'обновлена' if count else 'не потребовала правок'}. Запускаю деплой…"
    )
    await send_preview(message, name, data)
    await message.answer(await deploy_and_report(index_sha, message))


async def send_preview(message: Message, name: str, data: bytes) -> None:
    """Показывает превью новой картинки прямо в чате."""
    path = Path(__file__).resolve().parent / "media" / name
    try:
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(data)
    except OSError as exc:
        log.warning("не удалось сохранить превью: %s", exc)
        return
    try:
        await message.answer_document(
            FSInputFile(path),
            caption=(
                f"Превью {name} — после деплоя будет тут:\n"
                f"{SITE_URL}/{Path(CONFIG.github_assets_dir).name}/{name}"
            ),
        )
    except Exception as exc:  # noqa: BLE001
        log.warning("не удалось отправить превью: %s", exc)


@router.message(Command("deploy"))
async def cmd_deploy(message: Message) -> None:
    if not await guard(message):
        return
    await message.answer(await deploy_and_report(None, message))


@router.message(Command("status"))
async def cmd_status(message: Message) -> None:
    if not await guard(message):
        return
    try:
        runs = github.list_workflow_runs(per_page=5)
    except github.GitHubError as exc:
        await message.answer(f"Ошибка GitHub: {exc}")
        return
    if not runs:
        await message.answer("Деплоев пока не было.")
        return
    lines = ["Последние деплои:"]
    for run in runs:
        conclusion = run.get("conclusion") or run.get("status") or "?"
        mark = CONCLUSION_MARK.get(conclusion, "•")
        name = run.get("name") or "workflow"
        when = (run.get("created_at") or "")[:16].replace("T", " ")
        lines.append(
            f"\n{mark} <b>{name}</b> — {conclusion}\n"
            f"{when}\n{run.get('html_url', '')}"
        )
    await message.answer("\n".join(lines), parse_mode=ParseMode.HTML)


@router.message(Command("log"))
async def cmd_log(message: Message) -> None:
    """Последние коммиты и связанные с ними деплои."""
    if not await guard(message):
        return
    args = (message.text or "").split()
    limit = 10
    if len(args) > 1:
        if args[1].isdigit():
            limit = min(int(args[1]), 30)
        else:
            await message.answer("Формат: /log [N] — N последних коммитов (до 30).")
            return
    try:
        commits = github.list_commits(per_page=limit)
        runs = github.list_workflow_runs(per_page=30)
    except github.GitHubError as exc:
        await message.answer(f"Ошибка GitHub: {exc}")
        return
    status_by_sha: dict[str, str] = {}
    for run in runs:
        sha = run.get("head_sha") or ""
        if sha and sha not in status_by_sha:
            status_by_sha[sha] = run.get("conclusion") or run.get("status") or "?"
    lines = [f"Последние {len(commits)} коммитов:"]
    for c in commits:
        sha = c.get("sha", "")
        info = c.get("commit") or {}
        author = (info.get("author") or {}).get("name") or "?"
        login = ((c.get("author") or {}).get("login") or "") if c.get("author") else ""
        msg = (info.get("message") or "").splitlines()[0]
        when = (info.get("author") or {}).get("date", "")[:16].replace("T", " ")
        state = status_by_sha.get(sha)
        mark = CONCLUSION_MARK.get(state, "•") if state else "—"
        who = f"{author}" + (f" ({login})" if login else "")
        lines.append(
            f"\n{mark} <code>{sha[:7]}</code> {when}\n"
            f"{html.escape(msg[:120])}\n{html.escape(who)}"
            + (f" — деплой: {state}" if state else "")
        )
    await message.answer("\n".join(lines), parse_mode=ParseMode.HTML)


@router.message(Command("rollback"))
async def cmd_rollback(message: Message) -> None:
    """Откат сайта на указанный коммит: /rollback <sha>."""
    if not await guard(message):
        return
    args = (message.text or "").split(maxsplit=1)
    if len(args) < 2 or not re.fullmatch(r"[0-9a-fA-F]{7,40}", args[1].strip()):
        await message.answer(
            "Формат: /rollback <commit-sha>\n"
            "Пример: /rollback 65b40ff\n"
            "Подсказка: список коммитов — команда /log."
        )
        return
    sha = args[1].strip()
    try:
        new_sha = await asyncio.to_thread(github.revert_commit, sha)
    except github.GitHubError as exc:
        await message.answer(f"Откат не удался: {exc}")
        return
    await message.answer(
        f"Сайт откатан на {sha[:7]}, новый коммит {new_sha[:7]}. Запускаю деплой…"
    )
    await message.answer(await deploy_and_report(new_sha, message))


@router.message(Command("revoke"))
async def cmd_revoke(message: Message) -> None:
    """Снять доступ: /revoke — свой, /revoke <telegram_id> — чужой."""
    if not await guard(message):
        return
    args = (message.text or "").split(maxsplit=1)
    user = message.from_user
    if len(args) > 1 and args[1].strip().isdigit():
        target = int(args[1].strip())
    else:
        target = user.id if user else 0
    removed = remove_state_admin(target)
    if removed:
        await message.answer(
            f"Доступ для Telegram ID {target} снят.\n"
            "Вернуть доступ можно переменной TELEGRAM_ADMIN_IDS."
        )
    else:
        await message.answer(
            f"Для Telegram ID {target} записи в whitelist не было "
            "(или он задан через TELEGRAM_ADMIN_IDS — тогда снять его надо в окружении)."
        )


def parse_text_command(text: str, prefix: str = "/text") -> tuple[str, str] | None:
    """Разбирает /text "фрагмент" новый текст (и /preview с тем же форматом).

    Фрагмент может содержать пробелы, если он в кавычках. Без кавычек
    берётся первое слово (для коротких фрагментов).
    """
    body = text.strip()
    for p in (prefix, f"{prefix}@strizhavia_admin_bot"):
        if body.startswith(p):
            body = body[len(p):].strip()
            break
    else:
        return None
    if not body:
        return None
    if body.startswith(('"', "«")):
        close = '"' if body[0] == '"' else "»"
        end = body.find(close, 1)
        if end == -1:
            return None
        needle = body[1:end].strip()
        value = body[end + 1:].strip()
    else:
        parts = body.split(maxsplit=1)
        needle = parts[0]
        value = parts[1].strip() if len(parts) > 1 else ""
    if not needle or not value:
        return None
    return needle, value


def replace_block(text: str, block: str, value: str) -> tuple[str, int]:
    pattern = re.compile(
        rf'(<\w+[^>]*data-content="{re.escape(block)}"[^>]*>)(.*?)(</\w+>)',
        re.DOTALL,
    )

    def repl(match: re.Match[str]) -> str:
        return match.group(1) + html.escape(value, quote=False) + match.group(3)

    new_text, count = pattern.subn(repl, text, count=1)
    if count:
        return new_text, count
    # Запасной вариант: самозакрывающийся тег с data-content.
    pattern = re.compile(
        rf'(<\w+[^>]*data-content="{re.escape(block)}"[^>]*?)(/?>)(.*?)(</\w+>)',
        re.DOTALL,
    )
    new_text, count = pattern.subn(rf"\1\2{html.escape(value, quote=False)}\4", text, count=1)
    return new_text, count


def replace_img(text: str, block: str, path: str) -> tuple[str, int]:
    pattern = re.compile(rf'(<img[^>]*data-content="{re.escape(block)}"[^>]*?src=")([^"]*)(")')
    new_text, count = pattern.subn(rf"\1{path}\3", text)
    return new_text, count


def replace_asset_refs(
    text: str, block: str, name: str, path: str
) -> tuple[str, int]:
    """Меняет ссылки на asset с тем же базовым именем (например og-cover.*).

    Нужно, когда имя файла изменилось: og:image в index.html ссылается на
    assets/og-cover.svg, а новая картинка легла под другим именем.
    """
    stem = Path(name).stem
    pattern = re.compile(rf'(assets/){re.escape(stem)}\.[A-Za-z0-9]+')
    new_text, count = pattern.subn(rf"\g<1>{Path(path).name}", text)
    return new_text, count


class ImageError(RuntimeError):
    """Не удалось получить картинку (файл не найден, URL не отвечает)."""


def _run_report(run: dict) -> str:
    conclusion = run.get("conclusion") or run.get("status") or "?"
    mark = CONCLUSION_MARK.get(conclusion, "•")
    return f"Деплой завершён: {mark} {conclusion}\n{run.get('html_url', '')}"


async def wait_for_deploy(commit_sha: str | None, timeout: int = 180) -> str:
    """Ждёт run'а деплоя по коммиту (push сам запускает workflow)."""
    run = await asyncio.to_thread(
        github.wait_for_run, commit_sha, timeout, DEPLOY_WORKFLOW_NAME, "workflow_dispatch"
    )
    if run and run.get("status") == "completed":
        return _run_report(run)
    if run:
        return (
            f"Деплой ещё выполняется ({run.get('status')}).\n"
            f"{run.get('html_url', '')}"
        )
    return "Workflow запущен, статус пока не вернулся. Смотрите GitHub → Actions."


def touch_commit() -> str:
    """Пустой коммит-«пинг», который запускает деплой по push (paths: site/**)."""
    text = f"деплой {datetime.now().isoformat(timespec='seconds')}\n"
    sha = None
    try:
        sha = github.get_file_ref(".deploy-ping", CONFIG.github_branch).sha
    except github.GitHubError:
        sha = None
    return github.commit_file(
        ".deploy-ping",
        text,
        "feat: редеплой лендинга через админ-бота",
        sha=sha,
    )


async def deploy_and_report(commit_sha: str | None = None, message: Message | None = None) -> str:
    """Запускает деплой через workflow_dispatch, ждёт результат.

    Основной путь — ручной запуск workflow (Actions: Read and write у токена).
    Если dispatch недоступен (нет прав Actions) — откат на коммит-«пинг»:
    push сам вызывает workflow.
    """
    try:
        await asyncio.to_thread(github.dispatch_workflow, DEPLOY_WORKFLOW, None)
    except github.GitHubError as exc:
        # Частая причина — у токена нет прав Actions: write. Тогда деплой
        # запускаем коммитом-«пингом» (push сам вызывает workflow).
        try:
            sha = await asyncio.to_thread(touch_commit)
        except github.GitHubError as inner:
            return (
                f"Не удалось запустить workflow: {exc}\n"
                f"И коммит-пинг не прошёл: {inner}"
            )
        if message is not None:
            await message.answer(
                "Запуск workflow недоступен для токена (нет прав Actions), "
                "деплой запущен коммитом-пингом."
            )
        return await wait_for_deploy(sha, timeout=180)
    report = await wait_for_deploy(commit_sha, timeout=180)
    if "не вернулся" not in report:
        return report
    return report


async def main() -> None:
    CONFIG.validate()
    bot = Bot(
        token=CONFIG.telegram_token,
        default=DefaultBotProperties(parse_mode=ParseMode.HTML),
    )
    dp = Dispatcher()
    dp.include_router(router)
    await bot.set_my_commands(
        [
            BotCommand(command="start", description="Справка"),
            BotCommand(command="list", description="Список блоков"),
            BotCommand(command="set", description="Изменить текст блока"),
            BotCommand(command="text", description="Правка текста в index.html"),
            BotCommand(command="preview", description="Предпросмотр правки"),
            BotCommand(command="photo", description="Заменить картинку"),
            BotCommand(command="deploy", description="Запустить деплой"),
            BotCommand(command="status", description="Статус деплоев"),
            BotCommand(command="log", description="Последние коммиты"),
            BotCommand(command="rollback", description="Откат на коммит"),
            BotCommand(command="revoke", description="Снять доступ"),
        ]
    )
    me = await bot.get_me()
    log.info("запущен админ-бот @%s (id %s)", me.username, me.id)
    if CONFIG.bootstrap_mode:
        log.info("bootstrap-режим: whitelist пуст, доступ выдастся первому написавшему")
    webhook = os.getenv("BOT_WEBHOOK", "")
    if webhook:
        await bot.set_webhook(webhook, secret_token=CONFIG.webhook_secret or None)
        await dp.start_polling(bot, handle_signals=False)
    else:
        await dp.start_polling(bot)


if __name__ == "__main__":
    asyncio.run(main())
