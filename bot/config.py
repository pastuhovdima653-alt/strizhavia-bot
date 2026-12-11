"""Конфигурация админ-бота.

Все секреты читаются из переменных окружения (или .env рядом с этим файлом).
Никогда не храните токены в коде репозитория.
"""
from __future__ import annotations

import os
from dataclasses import dataclass, field
from pathlib import Path

try:  # optional: удобно для локального запуска
    from dotenv import load_dotenv

    load_dotenv(Path(__file__).with_name(".env"))
except Exception:  # pragma: no cover - если python-dotenv нет, работаем с чистым env
    pass


def _ids(raw: str) -> tuple[int, ...]:
    out: list[int] = []
    for part in raw.replace(";", ",").split(","):
        part = part.strip()
        if part.isdigit():
            out.append(int(part))
    return tuple(out)


@dataclass(frozen=True)
class Config:
    telegram_token: str = os.getenv("TELEGRAM_BOT_TOKEN", "")
    admin_ids: tuple[int, ...] = field(default_factory=lambda: _ids(os.getenv("TELEGRAM_ADMIN_IDS", "")))

    github_token: str = os.getenv("GITHUB_TOKEN", "")
    github_repo: str = os.getenv("GITHUB_REPO", "")          # "owner/name"
    github_branch: str = os.getenv("GITHUB_BRANCH", "main")
    github_file_path: str = os.getenv("GITHUB_FILE_PATH", "site/index.html")
    github_assets_dir: str = os.getenv("GITHUB_ASSETS_DIR", "site/assets")

    webhook_secret: str = os.getenv("WEBHOOK_SECRET", "")

    def validate(self) -> None:
        missing = []
        if not self.telegram_token:
            missing.append("TELEGRAM_BOT_TOKEN")
        if not self.github_token:
            missing.append("GITHUB_TOKEN")
        if not self.github_repo:
            missing.append("GITHUB_REPO")
        if not self.admin_ids:
            missing.append("TELEGRAM_ADMIN_IDS")
        if missing:
            raise RuntimeError("Не заданы переменные окружения: " + ", ".join(missing))

    @property
    def admin_whitelist(self) -> frozenset[int]:
        return frozenset(self.admin_ids)


CONFIG = Config()
