"""Живая проверка команд админ-бота: гоняем обработчики напрямую с подставным
сообщением (реальный GitHub API, реальный деплой). Запуск: python live_check.py
"""
from __future__ import annotations

import asyncio
import shutil
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

import github  # noqa: E402
import main as bot  # noqa: E402


class FakeBot:
    def __init__(self):
        self._pending_block = None


class FakeUser:
    id = 5021506113
    username = "dima"


class FakeMessage:
    def __init__(self, text: str = "", bot=None):
        self.text = text
        self.bot = bot or FakeBot()
        self.from_user = FakeUser()
        self.answers: list[str] = []
        self.documents: list[tuple] = []

    async def answer(self, text: str, **kwargs):
        self.answers.append(str(text))
        print("  >", str(text)[:400].replace("\n", " | "))

    async def answer_document(self, doc, caption: str = "", **kwargs):
        self.documents.append((doc, caption))
        print("  > [document]", caption[:120])


def make(text: str) -> FakeMessage:
    return FakeMessage(text)


async def main() -> None:
    cmd = sys.argv[1] if len(sys.argv) > 1 else "all"

    if cmd in ("all", "preview"):
        print("== /preview")
        m = make('/preview "Стриж Авиабилеты" Тестовая замена')
        await bot.cmd_preview(m)

    if cmd in ("all", "list"):
        print("== /list")
        m = make("/list")
        await bot.cmd_list(m)

    if cmd in ("all", "log"):
        print("== /log 5")
        m = make("/log 5")
        await bot.cmd_log(m)

    if cmd in ("all", "status"):
        print("== /status")
        m = make("/status")
        await bot.cmd_status(m)

    if cmd in ("all", "deploy"):
        print("== /deploy")
        m = make("/deploy")
        await bot.cmd_deploy(m)

    if cmd in ("all", "rollback"):
        print("== /rollback (на самом свежем коммите сайта)")
        commits = github.list_commits(per_page=5, path="site/index.html")
        sha = commits[1]["sha"]
        m = make(f"/rollback {sha}")
        await bot.cmd_rollback(m)


if __name__ == "__main__":
    asyncio.run(main())
