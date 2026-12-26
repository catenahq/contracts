"""The apps a push to the default branch passed, to be tagged by app-tag.yml.

    python -m app_tests.passed --repo <owner/repository> --before <sha> --after <sha> \
        --branch <default branch> --slug <app slug> --tools <folder> --tree <folder> --out <file>

For each commit of the push on the first-parent line, the apps it changes are taken from the
app-tests status of the head of the pull request merged as the commit: the status names the
app, and the head holds the change the commit holds (presentation aside). No app is run
again. Writes one line per app, `<app> <commit> <run address>`; an app without such a pass
gets a warning and no line."""
from __future__ import annotations

import argparse
import sys
from pathlib import Path

from . import verdicts
from .model import SHA


def merged_head(api: verdicts.Api, repo: str, commit: str, branch: str) -> str:
    """The head of the pull request merged into `branch` as `commit`, or ""."""
    for pr in api(f"repos/{repo}/commits/{commit}/pulls"):
        if pr.get("merged_at") and pr["base"]["ref"] == branch:
            return pr["head"]["sha"]
    return ""


def passed(api: verdicts.Api, tools: verdicts.Tools, repo: str, before: str, after: str,
           branch: str, slug: str) -> list[tuple[str, str, str]]:
    found = []
    commits = tools.git("rev-list", "--reverse", "--first-parent", f"{before}..{after}").split()
    for commit in commits:
        parent = tools.git("rev-parse", f"{commit}^")
        paths = tools.git("diff", "--name-only", parent, commit)
        apps = [app for app in tools.output("app_check.py", "changed", stdin=paths + "\n").split()
                # An app the commit deletes has nothing to tag.
                if tools.git("ls-tree", commit, "--", f"blueprints/{app}/docker-compose.yml")]
        if not apps:
            continue
        head = merged_head(api, repo, commit, branch)
        tested, run = verdicts.passed(api, repo, head, slug) if head else (frozenset(), "")
        if head:
            tools.fetch(head)
        for app in apps:
            if app in tested and tools.same(app, commit, parent, head):
                found.append((app, commit, run))
            else:
                print(f"::warning::{app}: {commit} has no app-tests pass of its change, so it is not tagged")
    return found


def main(argv: list[str] | None = None) -> int:
    p = argparse.ArgumentParser(prog="python -m app_tests.passed")
    for name in ("--repo", "--before", "--after", "--branch", "--slug", "--tools", "--tree", "--out"):
        p.add_argument(name, required=True)
    args = p.parse_args(argv)
    if not (SHA.fullmatch(args.before) and SHA.fullmatch(args.after)) or set(args.before) == {"0"}:
        print("bad input: --before and --after name the two ends of a push", file=sys.stderr)
        return 2
    tools = verdicts.Tools(Path(args.tools), Path(args.tree))
    found = passed(verdicts.gh_api, tools, args.repo, args.before, args.after, args.branch, args.slug)
    Path(args.out).write_text("".join(f"{a} {c} {r}\n" for a, c, r in found), encoding="utf-8")
    return 0


if __name__ == "__main__":
    sys.exit(main())
