"""The app-tests verdicts a repository of apps holds: the commit status `app-tests` the verdict
job of app-tests.yml posts, read back for the carry of a pull request and for the tags of main.

A lookup that fails raises: a verdict that cannot be read is unknown, never absent."""
from __future__ import annotations

import json
import os
import re
import subprocess
from collections.abc import Callable
from pathlib import Path

CONTEXT = "app-tests"
_PASSED = re.compile(r"passed \d+ app\(s\): (?P<apps>[a-z0-9-]+(?:, [a-z0-9-]+)*)(?: \(.*\))?")

Api = Callable[[str], object]


def gh_api(path: str) -> object:
    done = subprocess.run(["gh", "api", path], capture_output=True, text=True, check=True)
    return json.loads(done.stdout)


def run_pattern(repo: str) -> re.Pattern[str]:
    return re.compile(rf"https://github\.com/{re.escape(repo)}/actions/runs/\d+")


def passed(api: Api, repo: str, sha: str, slug: str) -> tuple[frozenset[str], str]:
    """(the apps, the run) of the newest app-tests status of `sha`, when it is a success the
    App `slug` posted for a run of `repo`; (empty, "") otherwise."""
    statuses = api(f"repos/{repo}/commits/{sha}/statuses?per_page=100")
    newest = next((s for s in statuses if s.get("context") == CONTEXT), None)
    if (newest is None or newest.get("state") != "success"
            or (newest.get("creator") or {}).get("login") != f"{slug}[bot]"
            or not run_pattern(repo).fullmatch(newest.get("target_url") or "")):
        return frozenset(), ""
    match = _PASSED.fullmatch(newest.get("description") or "")
    if not match:
        return frozenset(), ""
    return frozenset(match["apps"].split(", ")), newest["target_url"]


class Tools:
    """The catalog tools (`build/*.py` of catena-templates) over the tree of a repository of
    apps. They run without the GitHub token."""

    def __init__(self, tools: Path, tree: Path):
        self.tools, self.tree = tools.resolve(), tree.resolve()

    def run(self, script: str, *args: str, stdin: str = "") -> subprocess.CompletedProcess[str]:
        env = {k: v for k, v in os.environ.items() if k not in ("GH_TOKEN", "GITHUB_TOKEN")}
        env.update(TEMPLATES_ROOT=str(self.tree), UV_NO_CONFIG="1")
        return subprocess.run(["uv", "run", "--quiet", str(self.tools / "build" / script), *args],
                              cwd=self.tree, env=env, input=stdin, capture_output=True, text=True,
                              check=False)

    def same(self, app: str, ref: str, base: str, cand: str) -> bool:
        """Whether `cand` holds the change `ref` holds, judged from `base`."""
        done = self.run("versions.py", "same", app, "--ref", ref, "--base", base, "--from", cand)
        if done.returncode not in (0, 1):
            raise RuntimeError(f"versions.py same ended {done.returncode}: {done.stderr.strip()}")
        return done.returncode == 0

    def output(self, script: str, *args: str, stdin: str = "") -> str:
        done = self.run(script, *args, stdin=stdin)
        if done.returncode != 0:
            raise RuntimeError(f"{script} {args[0]} ended {done.returncode}: {done.stderr.strip()}")
        return done.stdout.strip()

    def git(self, *args: str) -> str:
        return subprocess.run(["git", "-C", str(self.tree), *args], capture_output=True, text=True,
                              check=True).stdout.strip()

    def fetch(self, sha: str) -> None:
        """Make commit `sha` present in the tree; raises when origin does not give it."""
        have = subprocess.run(["git", "-C", str(self.tree), "cat-file", "-e", f"{sha}^{{commit}}"],
                              capture_output=True, check=False)
        if have.returncode != 0:
            self.git("fetch", "--quiet", "--no-tags", "origin", sha)
