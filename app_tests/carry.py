"""The pass a change of one app already has, for the `carry` input of app-tests.yml.

    python -m app_tests.carry --repo <owner/repository> --app <id> --head <sha> --base <sha> \
        [--before <sha>] --slug <app slug> --tools <folder> --tree <folder>

Prints the address of a run of `--repo`, or an empty line when the apps have to run. The
first of these that holds the change gives it: the head itself; the head the branch had
before the push (`--before`); the run that made the app's newest tag. A commit holds the
change when the app's files differ from the head's in presentation alone, and likewise
where each is judged from. A failure is never carried, and a candidate that cannot be read
runs the apps."""
from __future__ import annotations

import argparse
import subprocess
import sys
from pathlib import Path

from . import verdicts
from .model import SHA, SLUG


def carry(api: verdicts.Api, tools: verdicts.Tools, repo: str, app: str, head: str, base: str,
          before: str, slug: str) -> str:
    for cand in (head, before):
        if not SHA.fullmatch(cand) or set(cand) == {"0"}:
            continue
        try:
            apps, run = verdicts.passed(api, repo, cand, slug)
            if apps != {app}:
                continue
            tools.fetch(cand)
            if tools.same(app, head, base, cand):
                return run
        except (subprocess.CalledProcessError, RuntimeError, ValueError) as e:
            print(f"::warning::{cand}: its verdict could not be read: {e}", file=sys.stderr)
    run = tools.output("versions.py", "tested-run", app, "--ref", head)
    return run if verdicts.run_pattern(repo).fullmatch(run) else ""


def main(argv: list[str] | None = None) -> int:
    p = argparse.ArgumentParser(prog="python -m app_tests.carry")
    for name in ("--repo", "--app", "--head", "--base", "--slug", "--tools", "--tree"):
        p.add_argument(name, required=True)
    p.add_argument("--before", default="")
    args = p.parse_args(argv)
    if not (SLUG.fullmatch(args.app) and SHA.fullmatch(args.head) and SHA.fullmatch(args.base)):
        print("bad input: an app id or a sha is malformed", file=sys.stderr)
        return 2
    tools = verdicts.Tools(Path(args.tools), Path(args.tree))
    print(carry(verdicts.gh_api, tools, args.repo, args.app, args.head, args.base, args.before,
                args.slug))
    return 0


if __name__ == "__main__":
    sys.exit(main())
