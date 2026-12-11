"""Конфигурация админ-бота «Стриж Авиабилеты».

Секреты читаются из переменных окружения (или из bot/.env рядом с этим файлом).
Никогда не храните токены в коде репозитория.

Токен админ-бота: TELEGRAM_ADMIN_BOT_TOKEN (приоритет) → TELEGRAM_BOT_TOKEN (fallback).
Whitelist: TELEGRAM_ADMIN_IDS (через запятую) + сохранённые в bot/state/admins.json.
Если whitelist пуст — включается bootstrap-режим: бот отвечает первому
написавшему его Telegram ID, записывает его в state и дальше работает только с ним.
"""
from __future__ import annotations

import json
import os
from dataclasses import dataclass, field
from pathlib import Path

try:  # optional: удобно для локального запуска
    from dotenv import load_dotenv

    load_dotenv(Path(__file__).with_name(".env"))
except Exception:  # pragma: no cover - если python-dotenv нет, работаем с чистым env
    pass

STATE_PATH = Path(
    os.getenv("BOT_STATE_PATH", str(Path(__file__).with_name("state") / "admins.json"))
)


def _ids(raw: str) -> tuple[int, ...]:
    out: list[int] = []
    for part in raw.replace(";", ",").split(","):
        part = part.strip().removeprefix("user:").strip()
        if part.isdigit():
            out.append(int(part))
    return tuple(out)


def load_state() -> dict:
    """Читает сохранённое состояние whitelist'а."""
    try:
        data = json.loads(STATE_PATH.read_text(encoding="utf-8"))
    except Exception:
        return {"admins": [], "locked": False}
    if not isinstance(data, dict):
        return {"admins": [], "locked": False}
    data.setdefault("admins", [])
    data.setdefault("locked", False)
    return data


def save_state(data: dict) -> None:
    STATE_PATH.parent.mkdir(parents=True, exist_ok=True)
    STATE_PATH.write_text(
        json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8"
    )


def state_admin_ids() -> tuple[int, ...]:
    return _ids(",".join(str(x) for x in load_state().get("admins", [])))


def add_state_admin(user_id: int) -> None:
    data = load_state()
    admins = [str(x) for x in data.get("admins", [])]
    entry = f"user:{user_id}"
    if entry not in admins:
        admins.append(entry)
    data["admins"] = admins
    save_state(data)


def remove_state_admin(user_id: int) -> bool:
    data = load_state()
    entry = f"user:{user_id}"
    admins = [str(x) for x in data.get("admins", [])]
    if entry not in admins:
        return False
    admins = [a for a in admins if a != entry]
    data["admins"] = admins
    data["locked"] = True  # больше никто не сможет захватить бота «с нуля»
    save_state(data)
    return True


@dataclass(frozen=True)
class Config:
    telegram_token: str = (
        os.getenv("TELEGRAM_ADMIN_BOT_TOKEN", "") or os.getenv("TELEGRAM_BOT_TOKEN", "")
    )

    github_token: str = os.getenv("GITHUB_TOKEN", "")
    github_user: str = os.getenv("GITHUB_USER", "")
    github_repo: str = os.getenv("GITHUB_REPO", "")          # "owner/name"
    github_branch: str = os.getenv("GITHUB_BRANCH", "main")
    github_file_path: str = os.getenv("GITHUB_FILE_PATH", "site/index.html")
    github_assets_dir: str = os.getenv("GITHUB_ASSETS_DIR", "site/assets")

    webhook_secret: str = os.getenv("WEBHOOK_SECRET", "")

    def __post_init__(self) -> None:
        # GITHUB_REPO можно задать как «strizhavia-bot» — тогда добавляем владельца.
        if self.github_repo and "/" not in self.github_repo and self.github_user:
            object.__setattr__(self, "github_repo", f"{self.github_user}/{self.github_repo}")

    @property
    def env_admin_ids(self) -> tuple[int, ...]:
        return _ids(os.getenv("TELEGRAM_ADMIN_IDS", ""))

    @property
    def admin_whitelist(self) -> frozenset[int]:
        return frozenset(self.env_admin_ids) | frozenset(state_admin_ids())

    @property
    def bootstrap_mode(self) -> bool:
        """Whitelist пуст и ещё никто не забрал бота — принимаем первый контакт."""
        state = load_state()
        return not self.admin_whitelist and not state.get("locked", False)

    def validate(self) -> None:
        missing = []
        if not self.telegram_token:
            missing.append("TELEGRAM_ADMIN_BOT_TOKEN (или TELEGRAM_BOT_TOKEN)")
        if not self.github_token:
            missing.append("GITHUB_TOKEN")
        if not self.github_repo:
            missing.append("GITHUB_REPO")
        if missing:
            raise RuntimeError("Не заданы переменные окружения: " + ", ".join(missing))


CONFIG = Config()
