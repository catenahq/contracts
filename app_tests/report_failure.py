"""Opens or updates the issue of an app whose `app-tests` failed, in the app's repository, and
closes it once the app passes.

    python -m app_tests.report_failure --result <result.json> \
        --repo <owner/repository> --run-url <url> [--dry-run]

Reads the result.json combine.py writes. Each app with a failing leg has one open issue labelled
`app:<id>`; its body is rewritten with the failing legs and the last 200 lines of each leg's
detail, scrubbed of secrets, tokens, generated values and email addresses (the repository may be
public). An app that passed has its open issue closed with a comment naming the commit and the
run. An app without a verdict changes nothing. The token is read from GH_TOKEN and never printed.
The app-tests workflow runs this for commits of the repository's default branch only.
"""
from __future__ import annotations

import argparse
import json
import os
import re
import sys
import urllib.error
import urllib.request

from .model import EXIT_FAILED, SHA, SLUG

LINES = 200
LINE_MAX = 500
BODY_MAX = 60000
TITLE = "app-tests failing: {app}"
LABEL_COLOR = "d93f0b"
API = "https://api.github.com"

REDACTED = "[removed]"

_SECRET_KEY = (r"[\w.-]*(?:secret|token|passw(?:or)?d|passwd|pwd|api[_-]?key|private[_-]?key|"
               r"access[_-]?key|credential|auth|cookie|session|salt|signature|license)[\w.-]*")
_RULES: list[tuple[re.Pattern, str]] = [
    (re.compile(r"-----BEGIN [A-Z ]*PRIVATE KEY-----.*?(?:-----END [A-Z ]*PRIVATE KEY-----|\Z)", re.S),
     REDACTED),
    (re.compile(r"(?i)\b(authorization|proxy-authorization)\b(\s*[:=]\s*)[^\n]*"),
     rf"\1\2{REDACTED}"),
    (re.compile(r"(?i)\bbearer\s+[\w.~+/=-]+"), f"Bearer {REDACTED}"),
    (re.compile(r"(://)[^/\s:@]*:[^/\s@]*@"), rf"\1{REDACTED}@"),
    (re.compile(rf"(?i)(\b{_SECRET_KEY}[\"']?\s*[:=]\s*)(\"[^\"\n]*\"|'[^'\n]*'|[^\s,;&\"']+)"),
     rf"\1{REDACTED}"),
    (re.compile(r"\b(?:gh[pousr]_|github_pat_|glpat-|xox[abprs]-|sk-|AKIA|ASIA)[A-Za-z0-9_-]{8,}"),
     REDACTED),
    (re.compile(r"\beyJ[\w-]{8,}\.[\w-]{8,}\.[\w-]*"), REDACTED),
    (re.compile(r"[\w.+-]+@[\w-]+(?:\.[\w-]+)+"), "[email]"),
]
_LONG = re.compile(r"(?<![\w/.:-])[A-Za-z0-9+_=-]{20,}(?![\w/.-])")
_HEX = re.compile(r"[0-9a-f]{32,}")


def _generated(m: re.Match) -> str:
    """A long random-looking value: a hex run of 32 or more, or 20 or more characters
    holding a lowercase letter, an uppercase letter and a digit."""
    s = m.group(0)
    if _HEX.fullmatch(s) or (re.search(r"[a-z]", s) and re.search(r"[A-Z]", s) and re.search(r"\d", s)):
        return REDACTED
    return s


def scrub(text: str) -> str:
    for rule, repl in _RULES:
        text = rule.sub(repl, text)
    return _LONG.sub(_generated, text)


def tail(detail: str, lines: int = LINES) -> str:
    kept = detail.splitlines()[-lines:]
    return "\n".join(scrub(line)[:LINE_MAX] for line in kept)


def _fence(text: str) -> str:
    fence = "```"
    while fence in text:
        fence += "`"
    return f"{fence}\n{text}\n{fence}"


def body(app: dict, sha: str, run_url: str) -> str:
    failed = [leg for leg in app["legs"] if leg["status"] == "fail"]
    out = [f"The `app-tests` run for `{app['app']}` failed at `{sha}`.", "",
           f"Run: {run_url}", "", "Failing legs: " + (", ".join(f"`{leg['name']}`" for leg in failed)
                                                      or "none ran"), ""]
    for leg in failed:
        out += [f"### {leg['name']}", "", _fence(tail(leg.get("detail", "")) or "(no output)"), ""]
    text = "\n".join(out)
    return text if len(text) <= BODY_MAX else text[:BODY_MAX - 20] + "\n\n(truncated)\n"


class Api:
    """The few GitHub REST calls the report needs."""

    def __init__(self, repo: str, token: str, request=None):
        self.repo, self.token = repo, token
        self._request = request or self._http

    def _http(self, method: str, url: str, payload: dict | None):
        data = json.dumps(payload).encode() if payload is not None else None
        req = urllib.request.Request(url, data=data, method=method, headers={
            "Authorization": f"Bearer {self.token}", "Accept": "application/vnd.github+json",
            "X-GitHub-Api-Version": "2022-11-28", "Content-Type": "application/json"})
        try:
            with urllib.request.urlopen(req, timeout=30) as r:
                raw = r.read()
                return r.status, json.loads(raw) if raw else None
        except urllib.error.HTTPError as e:
            return e.code, None

    def call(self, method: str, path: str, payload: dict | None = None):
        return self._request(method, f"{API}/repos/{self.repo}{path}", payload)

    def open_issue(self, app: str) -> int | None:
        status, doc = self.call("GET", f"/issues?state=open&labels=app:{app}&per_page=50")
        if status != 200:
            raise RuntimeError(f"listing issues of app:{app}: HTTP {status}")
        title = TITLE.format(app=app)
        for issue in doc:
            if "pull_request" not in issue and issue.get("title") == title:
                return issue["number"]
        return None

    def ensure_label(self, app: str) -> None:
        status, _ = self.call("POST", "/labels", {"name": f"app:{app}", "color": LABEL_COLOR})
        if status not in (201, 422):
            raise RuntimeError(f"creating label app:{app}: HTTP {status}")

    def report(self, app: dict, sha: str, run_url: str) -> str:
        text = body(app, sha, run_url)
        number = self.open_issue(app["app"])
        if number is None:
            self.ensure_label(app["app"])
            status, doc = self.call("POST", "/issues", {
                "title": TITLE.format(app=app["app"]), "body": text, "labels": [f"app:{app['app']}"]})
            if status != 201:
                raise RuntimeError(f"opening the issue of {app['app']}: HTTP {status}")
            return f"opened #{doc['number']} for {app['app']}"
        status, _ = self.call("PATCH", f"/issues/{number}", {"body": text})
        if status != 200:
            raise RuntimeError(f"updating issue #{number}: HTTP {status}")
        return f"updated #{number} for {app['app']}"

    def close(self, app: str, sha: str, run_url: str) -> str | None:
        number = self.open_issue(app)
        if number is None:
            return None
        status, _ = self.call("POST", f"/issues/{number}/comments",
                              {"body": f"`{app}` passed at `{sha}`.\n\nRun: {run_url}"})
        if status != 201:
            raise RuntimeError(f"commenting on issue #{number}: HTTP {status}")
        status, _ = self.call("PATCH", f"/issues/{number}", {"state": "closed", "state_reason": "completed"})
        if status != 200:
            raise RuntimeError(f"closing issue #{number}: HTTP {status}")
        return f"closed #{number} for {app}"


def failing_apps(result: dict) -> list[dict]:
    if result.get("exit_code") != EXIT_FAILED:
        return []
    return [a for a in result.get("apps", []) if not a.get("ok") and SLUG.fullmatch(a.get("app", ""))]


def passing_apps(result: dict) -> list[str]:
    return [a["app"] for a in result.get("apps", []) if a.get("ok") and SLUG.fullmatch(a.get("app", ""))]


def main(argv: list[str] | None = None, request=None) -> int:
    p = argparse.ArgumentParser(prog="python -m app_tests.report_failure")
    p.add_argument("--result", required=True, help="result.json of combine.py")
    p.add_argument("--repo", required=True, help="OWNER/NAME of the app's repository")
    p.add_argument("--run-url", required=True)
    p.add_argument("--dry-run", action="store_true", help="print the issue bodies, call nothing")
    args = p.parse_args(argv)
    with open(args.result, encoding="utf-8") as f:
        result = json.load(f)
    sha = result.get("sha", "")
    if not SHA.fullmatch(sha) or not re.fullmatch(r"[\w.-]+/[\w.-]+", args.repo):
        print("bad sha or repository", file=sys.stderr)
        return 2
    apps, passed = failing_apps(result), passing_apps(result)
    if args.dry_run:
        for a in apps:
            print(body(a, sha, args.run_url))
        for name in passed:
            print(f"{name} passed: its open issue is closed")
        return 0
    token = os.environ.get("GH_TOKEN", "")
    if (apps or passed) and not token:
        print("GH_TOKEN is not set", file=sys.stderr)
        return 2
    api = Api(args.repo, token, request)
    rc = 0
    for a in apps:
        rc |= _attempt(lambda: api.report(a, sha, args.run_url))
    for name in passed:
        rc |= _attempt(lambda: api.close(name, sha, args.run_url))
    return rc


def _attempt(call) -> int:
    """Print what one issue call did; 1 when the API refused it."""
    try:
        if (done := call()) is not None:
            print(done)
        return 0
    except RuntimeError as e:
        print(f"report_failure: {e}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main())
