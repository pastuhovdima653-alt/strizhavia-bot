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
from pathlib import Path

from aiogram import Bot, Dispatcher, F, Router
from aiogram.client.default import DefaultBotProperties
from aiogram.enums import ParseMode
from aiogram.filters import Command, CommandStart
from aiogram.types import BotCommand, Message
from aiogram.utils.keyboard import ReplyKeyboardMarkup, KeyboardButton

sys.path.insert(0, str(Path(__file__).resolve().parent))

import github  # noqa: E402
from config import CONFIG, add_state_admin, remove_state_admin  # noqa: E402

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
log = logging.getLogger("strizh-admin")

router = Router()

HELP = (
    "Команды:\n"
    "/start — эта справка\n"
    "/list — список редактируемых блоков и их текущие тексты\n"
    "/set «блок» «новый текст» — заменить текст блока\n"
    "/text «фрагмент» «новый текст» — произвольная правка текста в index.html\n"
    "/photo «блок» — пришлите фото, бот положит его в assets и подставит в блок\n"
    "/deploy — запустить деплой вручную\n"
    "/status — статус последних деплоев\n"
    "/revoke [id] — снять доступ администратора\n\n"
    "Редактируются блоки, помеченные в index.html атрибутом data-content=\"имя\"."
)

# Имя блока -> CSS-селектор/атрибут. Для картинок подставляется в <img data-content="...">.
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
        [KeyboardButton(text="/deploy")],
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
    await message.answer(HELP, reply_markup=MENU)


@router.message(Command("help"))
async def cmd_help(message: Message) -> None:
    if not await guard(message):
        return
    await message.answer(HELP)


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
        await message.answer(f"Формат: /set «блок» «текст»\nБлоки: {', '.join(BLOCKS)}")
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
            f"feat: обновить блок {block} через админ-бота",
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
    parsed = parse_text_command(message.text or "")
    if parsed is None:
        await message.answer(
            'Формат: /text "фрагмент" новый текст\n'
            f"Файл: {CONFIG.github_file_path}\n"
            "Фрагмент с пробелами берите в кавычки; текст будет экранирован для HTML."
        )
        return
    needle, value = parsed
    if len(needle) < 3:
        await message.answer("Фрагмент слишком короткий (минимум 3 символа).")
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
            "feat: правка текста в index.html через админ-бота",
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


@router.message(Command("photo"))
async def cmd_photo(message: Message) -> None:
    if not await guard(message):
        return
    args = (message.text or "").split(maxsplit=1)
    if len(args) < 2:
        await message.answer(
            "Формат: /photo «имя-блока», затем пришлите изображение.\n"
            "Имя должно совпадать с data-content у &lt;img&gt; в index.html."
        )
        return
    message.bot._pending_block = args[1]  # type: ignore[attr-defined]
    await message.answer(f"Пришлите изображение для блока «{args[1]}».")


@router.message(F.photo)
async def on_photo(message: Message) -> None:
    if not await guard(message):
        return
    pending = getattr(message.bot, "_pending_block", None)
    if pending is None:
        await message.answer("Сначала укажите блок: /photo <блок>, затем пришлите фото.")
        return
    file = await message.bot.get_file(message.photo[-1].file_id)
    buf = io.BytesIO()
    await file.download_to(buf)
    data = buf.getvalue()
    filename = f"{pending}.jpg"
    try:
        import base64

        content = base64.b64encode(data).decode("ascii")
        url = f"{github.API}/repos/{CONFIG.github_repo}/contents/{CONFIG.github_assets_dir}/{filename}"
        payload = {
            "message": f"feat: фото для блока {pending} через админ-бота",
            "content": content,
            "branch": CONFIG.github_branch,
        }
        import httpx

        async with httpx.AsyncClient(timeout=60.0) as client:
            resp = await client.put(url, headers=github.HEADERS | github._auth(), json=payload)
        if resp.status_code not in (200, 201):
            await message.answer(f"Ошибка загрузки файла: {resp.status_code}")
            return
        index = github.get_file(CONFIG.github_file_path)
        new_text, count = replace_img(index.text, pending, f"{CONFIG.github_assets_dir}/{filename}")
        if count == 0:
            await message.answer(f"В {CONFIG.github_file_path} нет изображения для блока «{pending}».")
            return
        github.commit_file(
            index.path,
            new_text,
            f"feat: фото для блока {pending} через админ-бота",
            sha=index.sha,
        )
    except Exception as exc:  # noqa: BLE001
        await message.answer(f"Не удалось загрузить фото: {exc}")
        return
    message.bot._pending_block = None  # type: ignore[attr-defined]
    await message.answer("Фото загружено и подставлено. Запускаю деплой…")
    await message.answer(await deploy_and_report(None, message))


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


def parse_text_command(text: str) -> tuple[str, str] | None:
    """Разбирает /text "фрагмент" новый текст.

    Фрагмент может содержать пробелы, если он в кавычках. Без кавычек
    берётся первое слово (для коротких фрагментов).
    """
    body = text.strip()
    for prefix in ("/text", "/text@strizhavia_admin_bot"):
        if body.startswith(prefix):
            body = body[len(prefix):].strip()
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


DEPLOY_WORKFLOW = "deploy.yml"
DEPLOY_WORKFLOW_NAME = "Deploy site"


def _run_report(run: dict) -> str:
    conclusion = run.get("conclusion") or run.get("status") or "?"
    mark = CONCLUSION_MARK.get(conclusion, "•")
    return f"Деплой завершён: {mark} {conclusion}\n{run.get('html_url', '')}"


async def wait_for_deploy(commit_sha: str | None, timeout: int = 180) -> str:
    """Ждёт run'а деплоя по коммиту (push сам запускает workflow)."""
    run = await asyncio.to_thread(
        github.wait_for_run, commit_sha, timeout, DEPLOY_WORKFLOW_NAME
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
    file = github.get_file(CONFIG.github_file_path)
    marker = "<!--deploy-->"
    text = file.text
    if marker in text:
        text = text.replace(marker, f"<!--deploy {marker}-->")
    else:
        text = text.rstrip("\n") + f"\n{marker}\n"
    return github.commit_file(
        file.path,
        text,
        "feat: редеплой лендинга через админ-бота",
        sha=file.sha,
    )


async def deploy_and_report(commit_sha: str | None = None, message: Message | None = None) -> str:
    """Запускает/дожидается деплоя.

    Workflow деплоя стартует сам по push в main (paths: site/**), поэтому сначала
    ждём run по коммиту. Если workflow_dispatch недоступен для токена (403) —
    делаем «пинг»-коммит, который снова запускает деплой.
    """
    if commit_sha:
        report = await wait_for_deploy(commit_sha, timeout=180)
        if "не вернулся" not in report:
            return report
    try:
        github.dispatch_workflow(DEPLOY_WORKFLOW)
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
    return await wait_for_deploy(commit_sha, timeout=180)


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
            BotCommand(command="photo", description="Заменить картинку блока"),
            BotCommand(command="deploy", description="Запустить деплой"),
            BotCommand(command="status", description="Статус деплоев"),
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
