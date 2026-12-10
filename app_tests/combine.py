"""One verdict out of the results of the apps of one app-tests run.

    python -m app_tests.combine --sha <40 hex> --apps a,b --results <folder> \
        --attempt <1-3> [--prior a:pass,b:fail] [--cancelled a,b] --out <folder>

Each app ran in a job of its own and uploaded the artifact `app-tests-<app>` (<app>/result.json,
<app>/summary.md, <app>/run.log); `--results` holds the artifacts merged, one folder per app. An
app whose result.json is missing was lost with its runner, unless `--cancelled` names it: its job
was cancelled or reached its time limit before it reported. A result.json with no entry for the
app is read by its exit code: 2 is a failure whose `status` says why the app cannot run, 4 a
setup fault, anything else no verdict. Writes to `--out`:

  result.json   the shape report_failure.py reads: `apps` holds the apps with a verdict,
                `no_verdict` {app: reason} the others, `setup_faults` the ones whose setup
                the run cannot work with (never retried)
  verdict.json  {state, description, retry, prior}: the commit status to post, the ids to send
                again ("a,b", empty when none) and every verdict so far ("a:pass,b:fail")
  summary.md    the status, the apps without a verdict and the ones sent again

The state, first match wins: a failing app (also one of `--prior`) is `failure`, even while other
apps are retried; a setup fault is `error`; apps without a verdict are `pending` and retried, and
`error` at the third attempt; else `success`. An empty `--apps` is `success`, "no app in scope".
Prints the description.

A change an earlier run of the repository already passed takes that pass instead of results:

    python -m app_tests.combine --sha <40 hex> --apps a --attempt 1 --repo <owner/repository> \
        --carried <run address> --out <folder>

`--carried` is the address of that run, `https://github.com/<owner/repository>/actions/runs/<id>`
of `--repo`, and `--results` is not read. It takes exactly one app at attempt 1. The app is
listed as passed with no leg, so the failure report closes its issue; the description names the
carried run, `prior` is the pass and `retry` is empty. A failure is never carried.
"""
from __future__ import annotations

import argparse
import json
import re
import sys
from pathlib import Path

from .model import EXIT_BAD_INPUT, EXIT_CONFIG, EXIT_FAILED, EXIT_INFRA, EXIT_OK, SHA, SLUG, STATUS_MAX

MAX_ATTEMPTS = 3
NO_APP = "no app in scope"
LOST = "no result: the runner was lost before it reported"
CANCELLED = "the job was cancelled or reached its time limit before it reported"
PASS, FAIL = "pass", "fail"
SUCCESS, FAILURE, ERROR, PENDING = "success", "failure", "error", "pending"


def parse_prior(text: str) -> dict[str, str]:
    """{app: pass|fail} out of `a:pass,b:fail`; ValueError for anything else."""
    prior: dict[str, str] = {}
    for item in (t for t in (text or "").split(",") if t):
        app, _, state = item.partition(":")
        if not SLUG.fullmatch(app) or state not in (PASS, FAIL):
            raise ValueError(f"{item!r} is not <app>:pass or <app>:fail")
        prior[app] = state
    return prior


def format_prior(prior: dict[str, str]) -> str:
    return ",".join(f"{a}:{prior[a]}" for a in sorted(prior))


def _entry(doc, app: str) -> dict | None:
    for a in (doc.get("apps") or []) if isinstance(doc, dict) else []:
        if isinstance(a, dict) and a.get("app") == app:
            return a
    return None


def _reason(doc: dict, app: str) -> str:
    return str((doc.get("no_verdict") or {}).get(app) or doc.get("config_error")
               or doc.get("infra_error") or doc.get("status") or "no verdict")


def _bad_input(app: str, doc: dict) -> dict:
    return {"app": app, "ok": False, "clone": "", "egress_added": [], "legs": [
        {"name": "input", "status": FAIL, "detail": str(doc.get("status") or "bad input"),
         "seconds": 0}]}


def _one_line(text: str) -> str:
    line = " ".join(text.split())
    return line if len(line) <= STATUS_MAX else line[:STATUS_MAX - 3] + "..."


def _failing(current: dict[str, dict], prior_failed: list[str]) -> str:
    parts = []
    for app in sorted({*current, *prior_failed}):
        legs = [leg["name"] for leg in (current.get(app) or {}).get("legs", [])
                if leg.get("status") == FAIL]
        parts.append(f"{app} ({', '.join(legs) or 'no leg ran'})" if app in current else app)
    return "failed: " + "; ".join(parts)


def combine(sha: str, apps: list[str], docs: dict[str, dict | None], attempt: int,
            prior: dict[str, str], cancelled: frozenset[str] = frozenset()) -> tuple[dict, dict]:
    """(result.json, verdict.json) of `apps`, whose result documents are `docs`
    (None for a missing one); `prior` holds the verdicts of earlier attempts and
    `cancelled` the apps whose job was cancelled."""
    if not 1 <= attempt <= MAX_ATTEMPTS:
        raise ValueError(f"attempt {attempt} is not 1, 2 or 3")
    entries: dict[str, dict] = {}
    none: dict[str, str] = {}
    faults: list[str] = []
    added: dict[str, list[str]] = {}
    for app in sorted(set(apps)):
        doc = docs.get(app)
        if not isinstance(doc, dict) and app in cancelled:
            none[app] = CANCELLED
            faults.append(app)
            continue
        if not isinstance(doc, dict):
            none[app] = LOST
            continue
        code = doc.get("exit_code")
        if (entry := _entry(doc, app)) is not None:
            entries[app] = entry
            if entry.get("egress_added"):
                added[app] = list(entry["egress_added"])
        elif code == EXIT_BAD_INPUT:
            entries[app] = _bad_input(app, doc)
        elif code == EXIT_CONFIG:
            none[app] = _reason(doc, app)
            faults.append(app)
        else:
            none[app] = _reason(doc, app)
    merged = {**prior, **{a: PASS if e.get("ok") else FAIL for a, e in entries.items()}}
    failed = sorted(a for a, v in merged.items() if v == FAIL)
    retryable = sorted(a for a in none if a not in faults)
    if failed:
        state = FAILURE
        text = _failing({a: e for a, e in entries.items() if not e.get("ok")},
                        [a for a in failed if a not in entries])
        retry = retryable if attempt < MAX_ATTEMPTS else []
    elif faults:
        state, text, retry = ERROR, f"no verdict: {none[faults[0]]}", []
    elif none and attempt < MAX_ATTEMPTS:
        state, retry = PENDING, retryable
        text = f"no verdict for {len(none)} app(s), running again: {', '.join(retryable)}"
    elif none:
        state, retry = ERROR, []
        text = f"no verdict: the runners failed {MAX_ATTEMPTS} times: {', '.join(sorted(none))}"
    elif not merged:
        state, text, retry = SUCCESS, NO_APP, []
    else:
        state, retry = SUCCESS, []
        text = f"passed {len(merged)} app(s): {', '.join(sorted(merged))}"
    if any(not e.get("ok") for e in entries.values()):
        code = EXIT_FAILED
    elif faults:
        code = EXIT_CONFIG
    elif none:
        code = EXIT_INFRA
    else:
        code = EXIT_OK
    description = _one_line(text)
    result = {"sha": sha, "exit_code": code, "status": description, "infra_error": "",
              "config_error": "", "egress_added": added, "no_verdict": none,
              "setup_faults": faults, "apps": [entries[a] for a in sorted(entries)]}
    verdict = {"state": state, "description": description, "retry": ",".join(retry),
               "prior": format_prior(merged)}
    return result, verdict


def carried(sha: str, apps: list[str], attempt: int, repo: str, url: str) -> tuple[dict, dict]:
    """(result.json, verdict.json) of the one app of `apps` taking the pass of the run of `repo`
    at `url`, which judged the same change."""
    match = re.fullmatch(rf"https://github\.com/{re.escape(repo)}/actions/runs/(\d+)", url)
    if not match:
        raise ValueError(f"{url!r} is not the address of a run of {repo}")
    if len(set(apps)) != 1 or attempt != 1:
        raise ValueError("a carried pass takes exactly one app at attempt 1")
    app = apps[0]
    description = _one_line(f"passed 1 app(s): {app} (the same change as run {match.group(1)})")
    result = {"sha": sha, "exit_code": EXIT_OK, "status": description, "infra_error": "",
              "config_error": "", "egress_added": {}, "no_verdict": {}, "setup_faults": [],
              "apps": [{"app": app, "ok": True, "clone": "", "egress_added": [], "legs": []}]}
    verdict = {"state": SUCCESS, "description": description, "retry": "", "prior": format_prior({app: PASS})}
    return result, verdict


def markdown(result: dict, verdict: dict, carried_from: str = "") -> str:
    lines = [f"# app-tests {result['sha']}", "", f"{verdict['state']}: {verdict['description']}", ""]
    if carried_from:
        lines += [f"Carried from {carried_from}", ""]
    for app, why in result["no_verdict"].items():
        lines.append(f"- {app}: no verdict, {' '.join(why.split())[:300]}")
    if result["no_verdict"]:
        lines.append("")
    if verdict["retry"]:
        lines += [f"Running again: {verdict['retry']}", ""]
    if not carried_from and (result["apps"] or result["no_verdict"]):
        lines += ["Each app's legs are in the summary of its job and in its artifact `app-tests-<app>`.", ""]
    return "\n".join(lines)


def read_results(folder: Path, apps: list[str]) -> dict[str, dict | None]:
    docs: dict[str, dict | None] = {}
    for app in apps:
        try:
            docs[app] = json.loads((folder / app / "result.json").read_text(encoding="utf-8"))
        except (OSError, ValueError):
            docs[app] = None
    return docs


def main(argv: list[str] | None = None) -> int:
    p = argparse.ArgumentParser(prog="python -m app_tests.combine")
    p.add_argument("--sha", required=True)
    p.add_argument("--apps", default="", help="comma-separated ids of the apps that ran")
    p.add_argument("--results", help="folder of the merged artifacts: one folder per app (not read with --carried)")
    p.add_argument("--attempt", type=int, required=True)
    p.add_argument("--prior", default="", help="verdicts of earlier attempts: a:pass,b:fail")
    p.add_argument("--cancelled", default="", help="comma-separated ids of the apps whose job was cancelled")
    p.add_argument("--carried", default="", help="address of the run whose pass the same change takes")
    p.add_argument("--repo", default="", help="OWNER/NAME of the repository whose run --carried names")
    p.add_argument("--out", required=True)
    args = p.parse_args(argv)
    apps = [a for a in args.apps.split(",") if a]
    cancelled = [a for a in args.cancelled.split(",") if a]
    try:
        if not SHA.fullmatch(args.sha) or not all(SLUG.fullmatch(a) for a in apps + cancelled):
            raise ValueError("a sha or an app id is malformed")
        if args.carried:
            if not re.fullmatch(r"[\w.-]+/[\w.-]+", args.repo):
                raise ValueError("--carried needs --repo OWNER/NAME")
            result, verdict = carried(args.sha, apps, args.attempt, args.repo, args.carried)
        elif not args.results:
            raise ValueError("--results is required unless --carried is given")
        else:
            result, verdict = combine(args.sha, apps, read_results(Path(args.results), apps),
                                      args.attempt, parse_prior(args.prior), frozenset(cancelled))
    except ValueError as e:
        print(f"bad input: {e}", file=sys.stderr)
        return EXIT_BAD_INPUT
    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)
    (out / "result.json").write_text(json.dumps(result, indent=2) + "\n", encoding="utf-8")
    (out / "verdict.json").write_text(json.dumps(verdict, indent=2) + "\n", encoding="utf-8")
    (out / "summary.md").write_text(markdown(result, verdict, args.carried), encoding="utf-8")
    print(verdict["description"])
    return EXIT_OK


if __name__ == "__main__":
    sys.exit(main())
