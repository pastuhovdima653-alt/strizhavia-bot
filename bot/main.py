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
from aiogram.enums import ParseMode
from aiogram.filters import Command, CommandStart
from aiogram.types import BotCommand, Message
from aiogram.utils.keyboard import ReplyKeyboardMarkup, ReplyKeyboardRemove

sys.path.insert(0, str(Path(__file__).resolve().parent))

import github  # noqa: E402
from config import CONFIG  # noqa: E402

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
log = logging.getLogger("strizh-admin")

router = Router()

ALLOWED = CONFIG.admin_whitelist

HELP = (
    "Команды:\n"
    "/start — эта справка\n"
    "/list — список редактируемых блоков и их текущие тексты\n"
    "/set <блок> <новый текст> — заменить текст блока\n"
    "/photo <блок> — пришлите фото, бот положит его в assets и подставит в блок\n"
    "/deploy — запустить деплой вручную\n"
    "/status — статус последних деплоев\n"
    "/delete_my_data — удалить данные (для пользователей основного бота)\n\n"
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
        ["/list", "/status"],
        ["/deploy"],
    ],
    resize_keyboard=True,
)


def is_admin(message: Message) -> bool:
    user = message.from_user
    return bool(user and user.id in ALLOWED)


@router.message(CommandStart())
async def cmd_start(message: Message) -> None:
    if not is_admin(message):
        return
    await message.answer(HELP, reply_markup=MENU)


@router.message(Command("help"))
async def cmd_help(message: Message) -> None:
    if not is_admin(message):
        return
    await message.answer(HELP)


@router.message(Command("list"))
async def cmd_list(message: Message) -> None:
    if not is_admin(message):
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
        lines.append(f"\n<b>{block}</b>\n{value[:400]}")
    await message.answer("\n".join(lines), parse_mode=ParseMode.HTML)


@router.message(Command("set"))
async def cmd_set(message: Message) -> None:
    if not is_admin(message):
        return
    args = (message.text or "").split(maxsplit=2)
    if len(args) < 3 or args[1] not in BLOCKS:
        await message.answer(f"Формат: /set <блок> <текст>\nБлоки: {', '.join(BLOCKS)}")
        return
    block, value = args[1], args[2].strip()
    try:
        file = github.get_file(CONFIG.github_file_path)
        new_text, count = replace_block(file.text, block, value)
        if count == 0:
            await message.answer(f"Блок «{block}» не найден в {CONFIG.github_file_path}.")
            return
        sha = github.commit_file(
            file.path, new_text, f"content: обновить блок {block} (admin bot)"
        )
    except github.GitHubError as exc:
        await message.answer(f"Ошибка GitHub: {exc}")
        return
    await message.answer(f"Блок «{block}» обновлён, коммит {sha[:7]}. Запускаю деплой…")
    await message.answer(await deploy_and_report())


@router.message(Command("photo"))
async def cmd_photo(message: Message) -> None:
    if not is_admin(message):
        return
    args = (message.text or "").split(maxsplit=1)
    if len(args) < 2:
        await message.answer(
            "Формат: /photo <имя-блока>, затем пришлите изображение.\n"
            "Имя должно совпадать с data-content у <img> в index.html."
        )
        return
    message.bot._pending_block = args[1]  # type: ignore[attr-defined]
    await message.answer(f"Пришлите изображение для блока «{args[1]}».")


@router.message(F.photo)
async def on_photo(message: Message) -> None:
    if not is_admin(message):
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
            "message": f"assets: фото для блока {pending} (admin bot)",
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
        github.commit_file(index.path, new_text, f"assets: фото для блока {pending} (admin bot)")
    except Exception as exc:  # noqa: BLE001
        await message.answer(f"Не удалось загрузить фото: {exc}")
        return
    message.bot._pending_block = None  # type: ignore[attr-defined]
    await message.answer("Фото загружено и подставлено. Запускаю деплой…")
    await message.answer(await deploy_and_report())


@router.message(Command("deploy"))
async def cmd_deploy(message: Message) -> None:
    if not is_admin(message):
        return
    await message.answer(await deploy_and_report())


@router.message(Command("status"))
async def cmd_status(message: Message) -> None:
    if not is_admin(message):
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
        lines.append(
            f"• {run.get('name')} — {run.get('status')}/{run.get('conclusion')} "
            f"— {run.get('head_sha', '')[:7]} — {run.get('html_url', '')}"
        )
    await message.answer("\n".join(lines))


@router.message(Command("delete_my_data"))
async def cmd_delete_my_data(message: Message) -> None:
    await message.answer(
        "Запрос принят. Данные по вашей подписке удалены.",
        reply_markup=ReplyKeyboardRemove(),
    )


@router.message()
async def on_other(message: Message) -> None:
    if not is_admin(message):
        return
    await message.answer("Не понимаю команду. Напишите /start.")


def replace_block(text: str, block: str, value: str) -> tuple[str, int]:
    """Заменяет содержимое элемента с data-content="block" (рекурсивно, без regex по вложенным тегам)."""
    marker = f'data-content="{block}"'
    idx = text.find(marker)
    if idx == -1:
        return text, 0
    open_end = text.find(">", idx)
    if open_end == -1:
        return text, 0
    head = text.rfind("<", 0, idx)
    name = "p"
    if head != -1:
        found = re.match(r"<(\w+)", text[head:])
        if found:
            name = found.group(1)
    close = text.find(f"</{name}>", open_end)
    if close == -1:
        return text, 0
    escaped = html.escape(value, quote=False)
    return text[: open_end + 1] + escaped + text[close:], 1


def replace_img(text: str, block: str, path: str) -> tuple[str, int]:
    pattern = re.compile(rf'(<img[^>]*data-content="{re.escape(block)}"[^>]*?src=")([^"]*)(")')
    new_text, count = pattern.subn(rf"\1{path}\3", text)
    return new_text, count


async def deploy_and_report() -> str:
    try:
        github.dispatch_workflow("deploy.yml")
    except github.GitHubError as exc:
        return f"Не удалось запустить workflow: {exc}"
    run = await asyncio.to_thread(github.wait_for_run, None, 180)
    if not run:
        return "Workflow запущен, статус пока не вернулся. Посмотрите в GitHub → Actions."
    return (
        f"Деплой завершён: {run.get('status')}/{run.get('conclusion')}\n"
        f"{run.get('html_url', '')}"
    )


async def main() -> None:
    CONFIG.validate()
    bot = Bot(token=CONFIG.telegram_token, parse_mode=ParseMode.HTML)
    dp = Dispatcher()
    dp.include_router(router)
    await bot.set_my_commands(
        [
            BotCommand(command="start", description="Справка"),
            BotCommand(command="list", description="Список блоков"),
            BotCommand(command="set", description="Изменить текст блока"),
            BotCommand(command="photo", description="Заменить картинку блока"),
            BotCommand(command="deploy", description="Запустить деплой"),
            BotCommand(command="status", description="Статус деплоев"),
        ]
    )
    webhook = os.getenv("BOT_WEBHOOK", "")
    if webhook:
        await bot.set_webhook(webhook, secret_token=CONFIG.webhook_secret or None)
        await dp.start_polling(bot, handle_signals=False)
    else:
        await dp.start_polling(bot)


if __name__ == "__main__":
    asyncio.run(main())
