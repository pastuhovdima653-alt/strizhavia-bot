#!/usr/bin/env python3
"""Прямой деплой статики в Cloudflare Pages (direct upload)."""
import hashlib
import json
import os
import subprocess
import sys

TOKEN = os.environ["CLOUDFLARE_API_TOKEN"]
ACCOUNT = os.environ.get("CLOUDFLARE_ACCOUNT_ID", "151847fb6b01e2d44195968b81fef15a")
API = f"https://api.cloudflare.com/client/v4/accounts/{ACCOUNT}/pages/projects"


def collect(root):
    files = {}
    for dirpath, _, names in os.walk(root):
        for n in names:
            full = os.path.join(dirpath, n)
            rel = os.path.relpath(full, root).replace(os.sep, "/")
            files[rel] = full
    return files


def deploy(project, root):
    files = collect(root)
    manifest = {"files": {}}
    args = []
    for rel, full in sorted(files.items()):
        digest = hashlib.md5(open(full, "rb").read()).hexdigest()
        manifest["files"][rel] = digest
        args += ["-F", f"file@{rel}=@{full}"]
    manifest_path = os.path.join(root, "pages-manifest.json")
    with open(manifest_path, "w") as f:
        json.dump(manifest, f)
    try:
        cmd = ["curl", "-s", "-X", "POST",
               "-H", f"Authorization: Bearer {TOKEN}",
               "-F", "manifest=@pages-manifest.json;type=application/json"] + args + [
               f"{API}/{project}/deployments"]
        out = subprocess.run(cmd, cwd=root, capture_output=True, text=True).stdout
    finally:
        os.remove(manifest_path)
    data = json.loads(out)
    if not data.get("success"):
        print("FAIL", project, out[:800])
        return False
    print("OK", project, data["result"]["url"])
    return True


if __name__ == "__main__":
    base = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    ok = deploy("podelis-landing", os.path.join(base, "landing"))
    ok = deploy("podelis-miniapp", os.path.join(base, "miniapp")) and ok
    sys.exit(0 if ok else 1)
