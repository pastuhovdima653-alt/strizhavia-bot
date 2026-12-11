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
    prefer_event: str | None = None,
) -> dict[str, Any]:
    """Ждёт завершения run'а (по коммиту и/или имени workflow).

    prefer_event — предпочитать run'ы этого события (например workflow_dispatch).
    """
    deadline = time.time() + timeout
    last: dict[str, Any] = {}
    while time.time() < deadline:
        runs = list_workflow_runs(per_page=10)
        if commit_sha:
            runs = [r for r in runs if r.get("head_sha") == commit_sha]
        if workflow_name:
            named = [r for r in runs if r.get("name") == workflow_name]
            runs = named or runs
        if prefer_event:
            events = [r for r in runs if r.get("event") == prefer_event]
            runs = events or runs
        if runs:
            last = runs[0]
            if last.get("status") == "completed":
                return last
        time.sleep(10)
    return last


def commit_bytes(path: str, data: bytes, message: str, sha: str | None = None) -> str:
    """Коммитит бинарный файл (картинку) в репозиторий."""
    encoded = base64.b64encode(data).decode("ascii")
    payload = {
        "message": message,
        "content": encoded,
        "branch": CONFIG.github_branch,
    }
    if sha:
        payload["sha"] = sha
    url = f"{API}/repos/{CONFIG.github_repo}/contents/{path}"
    with httpx.Client(timeout=60.0) as client:
        resp = client.put(url, headers=HEADERS | _auth(), json=payload)
        if resp.status_code not in (200, 201):
            raise GitHubError(f"PUT {path}: {resp.status_code} {resp.text[:200]}")
    return (resp.json().get("commit") or {}).get("sha", "")


def get_file_ref(path: str, ref: str) -> FileContent:
    """Читает файл на конкретном ref (коммит, ветка)."""
    url = f"{API}/repos/{CONFIG.github_repo}/contents/{path}"
    with httpx.Client(timeout=30.0) as client:
        resp = client.get(url, headers=HEADERS | _auth(), params={"ref": ref})
    if resp.status_code != 200:
        raise GitHubError(f"GET {path}@{ref}: {resp.status_code} {resp.text[:200]}")
    data = resp.json()
    if data.get("type") != "file":
        raise GitHubError(f"{path}@{ref} — не файл")
    return FileContent(
        path=data["path"],
        text=base64.b64decode(data["content"]).decode("utf-8", "replace"),
        sha=data["sha"],
    )


def list_commits(per_page: int = 10, path: str | None = None) -> list[dict[str, Any]]:
    """Последние коммиты репозитория (или папки)."""
    url = f"{API}/repos/{CONFIG.github_repo}/commits"
    params: dict[str, Any] = {"per_page": per_page}
    if path:
        params["path"] = path
    with httpx.Client(timeout=30.0) as client:
        resp = client.get(url, headers=HEADERS | _auth(), params=params)
    if resp.status_code != 200:
        raise GitHubError(f"GET commits: {resp.status_code} {resp.text[:200]}")
    return resp.json()


def get_commit(sha: str) -> dict[str, Any]:
    url = f"{API}/repos/{CONFIG.github_repo}/commits/{sha}"
    with httpx.Client(timeout=30.0) as client:
        resp = client.get(url, headers=HEADERS | _auth())
    if resp.status_code != 200:
        raise GitHubError(f"GET commit {sha}: {resp.status_code} {resp.text[:200]}")
    return resp.json()


def _git(path: str, method: str, payload: dict[str, Any] | None = None) -> Any:
    url = f"{API}/repos/{CONFIG.github_repo}/git/{path}"
    with httpx.Client(timeout=60.0) as client:
        resp = client.request(method, url, headers=HEADERS | _auth(), json=payload)
    if resp.status_code not in (200, 201):
        raise GitHubError(f"{method} git/{path}: {resp.status_code} {resp.text[:300]}")
    return resp.json() if resp.content else {}


def revert_commit(commit_sha: str, message: str | None = None) -> str:
    """Откатывает изменения коммита через git data API (один новый коммит).

    Восстанавливает файлы (в т.ч. site/**) к состоянию до коммита и
    удаляет добавленные им файлы. Возвращает SHA нового коммита.
    """
    commit = get_commit(commit_sha)
    parents = commit.get("parents") or []
    if not parents:
        raise GitHubError(f"У коммита {commit_sha[:7]} нет родителя — нечего откатывать.")
    parent_sha = parents[0]["sha"]
    files = [f for f in commit.get("files") or [] if f.get("filename", "").startswith("site/")]
    if not files:
        raise GitHubError(
            f"Коммит {commit_sha[:7]} не меняет папку site/ — откатывать нечего."
        )
    entries: list[dict[str, Any]] = []
    for f in files:
        name = f["filename"]
        if f.get("status") == "removed":
            entries.append({"path": name, "mode": "100644", "type": "blob", "sha": None})
            continue
        try:
            content = get_file_ref(name, parent_sha)
        except GitHubError:
            continue
        entries.append(
            {
                "path": name,
                "mode": "100644",
                "type": "blob",
                "sha": content.sha,
            }
        )
    ref = _git(f"ref/heads/{CONFIG.github_branch}", "GET")
    head_sha = ref["object"]["sha"]
    head_commit = _git(f"commits/{head_sha}", "GET")
    base_tree = head_commit["tree"]["sha"]
    tree = _git("trees", "POST", {"base_tree": base_tree, "tree": entries})
    new_commit = _git(
        "commits",
        "POST",
        {
            "message": message
            or f"feat: откат коммита {commit_sha[:7]} к прежнему состоянию [админ-бот]",
            "tree": tree["sha"],
            "parents": [head_sha],
        },
    )
    _git(
        f"refs/heads/{CONFIG.github_branch}",
        "PATCH",
        {"sha": new_commit["sha"], "force": False},
    )
    return new_commit["sha"]
