"""Тонкая обёртка над GitHub REST API: чтение файла, коммит, запуск workflow, статус."""
from __future__ import annotations

import base64
import time
from dataclasses import dataclass
from typing import Any

import httpx

from config import CONFIG

API = "https://api.github.com"
HEADERS = {
    "Accept": "application/vnd.github+json",
    "X-GitHub-Api-Version": "2022-11-28",
    "User-Agent": "strizh-avia-admin-bot",
}


class GitHubError(RuntimeError):
    pass


@dataclass
class FileContent:
    path: str
    text: str
    sha: str


def _auth() -> dict[str, str]:
    return {"Authorization": f"Bearer {CONFIG.github_token}"}


def get_file(path: str) -> FileContent:
    url = f"{API}/repos/{CONFIG.github_repo}/contents/{path}"
    params = {"ref": CONFIG.github_branch}
    with httpx.Client(timeout=30.0) as client:
        resp = client.get(url, headers=HEADERS | _auth(), params=params)
    if resp.status_code != 200:
        raise GitHubError(f"GET {path}: {resp.status_code} {resp.text[:200]}")
    data = resp.json()
    if data.get("type") != "file":
        raise GitHubError(f"{path} — не файл")
    text = base64.b64decode(data["content"]).decode("utf-8")
    return FileContent(path=data["path"], text=text, sha=data["sha"])


def commit_file(path: str, text: str, message: str, sha: str | None = None) -> str:
    """Коммитит текст в файл репозитория. Возвращает SHA коммита.

    sha — текущий blob SHA файла; без него GitHub отклоняет запрос (422).
    """
    encoded = base64.b64encode(text.encode("utf-8")).decode("ascii")
    payload = {
        "message": message,
        "content": encoded,
        "branch": CONFIG.github_branch,
    }
    if sha:
        payload["sha"] = sha
    url = f"{API}/repos/{CONFIG.github_repo}/contents/{path}"
    with httpx.Client(timeout=30.0) as client:
        resp = client.put(url, headers=HEADERS | _auth(), json=payload)
        if resp.status_code not in (200, 201):
            raise GitHubError(f"PUT {path}: {resp.status_code} {resp.text[:200]}")
        data = resp.json()
        commit = data.get("commit") or {}
        return commit.get("sha", "")


def list_workflow_runs(per_page: int = 5) -> list[dict[str, Any]]:
    url = f"{API}/repos/{CONFIG.github_repo}/actions/runs"
    with httpx.Client(timeout=30.0) as client:
        resp = client.get(url, headers=HEADERS | _auth(), params={"per_page": per_page})
    if resp.status_code != 200:
        raise GitHubError(f"GET runs: {resp.status_code} {resp.text[:200]}")
    return resp.json().get("workflow_runs", [])


def dispatch_workflow(workflow_id: str, ref: str | None = None) -> dict[str, Any]:
    """Запускает workflow вручную (workflow_dispatch)."""
    url = f"{API}/repos/{CONFIG.github_repo}/actions/workflows/{workflow_id}/dispatches"
    payload = {"ref": ref or CONFIG.github_branch}
    with httpx.Client(timeout=30.0) as client:
        resp = client.post(url, headers=HEADERS | _auth(), json=payload)
    if resp.status_code not in (200, 201, 204):
        raise GitHubError(f"dispatch {workflow_id}: {resp.status_code} {resp.text[:200]}")
    return {"ok": True}


def wait_for_run(
    commit_sha: str | None = None,
    timeout: int = 180,
    workflow_name: str | None = "Deploy site",
) -> dict[str, Any]:
    """Ждёт завершения run'а (по коммиту и/или имени workflow)."""
    deadline = time.time() + timeout
    last: dict[str, Any] = {}
    while time.time() < deadline:
        runs = list_workflow_runs(per_page=10)
        if commit_sha:
            runs = [r for r in runs if r.get("head_sha") == commit_sha]
        if workflow_name:
            named = [r for r in runs if r.get("name") == workflow_name]
            runs = named or runs
        if runs:
            last = runs[0]
            if last.get("status") == "completed":
                return last
        time.sleep(10)
    return last
