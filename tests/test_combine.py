"""The verdict of an app-tests run out of the results of its apps: which state the commit status
gets, which apps are sent again, and what the failure report is given.

Run: uv run --locked python -m unittest discover -s tests -t .
"""
from __future__ import annotations

import contextlib
import io
import json
import tempfile
import unittest
from pathlib import Path

from app_tests import combine, report_failure

SHA = "a" * 40


def entry(app, *legs, egress_added=()):
    """The app's entry of a result.json: legs are (name, status) pairs."""
    legs = legs or (("install", "pass"),)
    return {"app": app, "ok": all(s != "fail" for _, s in legs), "clone": "runner",
            "egress_added": list(egress_added),
            "legs": [{"name": n, "status": s, "detail": f"{n} detail", "seconds": 1} for n, s in legs]}


def doc(code, *entries, no_verdict=None, infra="", config="", status=""):
    return {"sha": SHA, "exit_code": code, "status": status, "infra_error": infra,
            "config_error": config, "egress_added": {}, "no_verdict": no_verdict or {},
            "apps": list(entries)}


def passed(app):
    return doc(0, entry(app))


def failed(app, *names):
    return doc(1, entry(app, *[(n, "fail") for n in names or ("restore",)]))


def no_verdict(app, why="Docker Hub's pull rate limit"):
    return doc(3, no_verdict={app: why}, infra=why, status=f"no verdict: {why}")


def fault(app, why="the app needs 9000 MiB and the runner has 7000 MiB available"):
    return doc(4, no_verdict={app: why}, config=why, status=f"no verdict: {why}")


def run(apps, docs, attempt=1, prior=""):
    return combine.combine(SHA, apps, docs, attempt, combine.parse_prior(prior))


def put(folder: Path, app: str, document: dict) -> None:
    (folder / app).mkdir(parents=True)
    (folder / app / "result.json").write_text(json.dumps(document))


def main(argv) -> tuple[int, str]:
    out = io.StringIO()
    with contextlib.redirect_stdout(out), contextlib.redirect_stderr(io.StringIO()):
        code = combine.main(argv)
    return code, out.getvalue()


class TheStates(unittest.TestCase):
    def test_every_app_passing_is_a_success_listing_them_all_and_nothing_is_sent_again(self):
        result, verdict = run(["b", "a"], {"a": passed("a"), "b": passed("b")})
        self.assertEqual(verdict, {"state": "success", "description": "passed 2 app(s): a, b", "retry": "",
                                   "prior": "a:pass,b:pass"})
        self.assertEqual(result["exit_code"], 0)
        self.assertEqual([a["app"] for a in result["apps"]], ["a", "b"])
        self.assertEqual((result["no_verdict"], result["setup_faults"]), ({}, []))

    def test_the_order_of_the_states(self):
        cases = [
            ("a failure posts at once while the app without a verdict is retried",
             {"a": failed("a", "update_oldest", "egress"), "b": None}, 1, "failure", "b"),
            ("a failure with an app still unjudged at the last attempt retries nothing",
             {"a": failed("a"), "b": no_verdict("b")}, 3, "failure", ""),
            ("a failure beats a setup fault, and the setup fault is not retried",
             {"a": failed("a"), "b": fault("b"), "c": no_verdict("c")}, 2, "failure", "c"),
            ("a setup fault is an error nobody retries",
             {"a": passed("a"), "b": fault("b")}, 1, "error", ""),
            ("a setup fault stops the retry of an app without a verdict too",
             {"a": no_verdict("a"), "b": fault("b")}, 1, "error", ""),
            ("an app without a verdict is retried with the status pending",
             {"a": passed("a"), "b": no_verdict("b")}, 1, "pending", "b"),
            ("the third attempt without a verdict is an error",
             {"a": passed("a"), "b": no_verdict("b")}, 3, "error", ""),
            ("a missing artifact is an app without a verdict",
             {"a": passed("a"), "b": None}, 2, "pending", "b"),
        ]
        for name, docs, attempt, state, retry in cases:
            with self.subTest(name):
                _, verdict = run(sorted(docs), docs, attempt)
                self.assertEqual((verdict["state"], verdict["retry"]), (state, retry))

    def test_the_failure_description_names_the_failing_legs_and_keeps_the_other_app_out_of_it(self):
        _, verdict = run(["a", "b"], {"a": failed("a", "update_oldest", "egress"), "b": passed("b")})
        self.assertEqual(verdict["description"], "failed: a (update_oldest, egress)")
        self.assertEqual(verdict["prior"], "a:fail,b:pass")

    def test_a_setup_fault_posts_the_harness_sentence(self):
        _, verdict = run(["a"], {"a": fault("a", "no swarm")})
        self.assertEqual(verdict["description"], "no verdict: no swarm")

    def test_the_last_attempt_names_the_apps_that_never_got_a_verdict(self):
        _, verdict = run(["a", "b"], {"a": None, "b": no_verdict("b")}, attempt=3)
        self.assertEqual(verdict["description"], "no verdict: the runners failed 3 times: a, b")


class CancelledJobs(unittest.TestCase):
    def test_a_job_cancelled_before_it_reported_is_an_error_that_is_not_sent_again(self):
        # It uploads nothing, as a lost runner does; the job's own conclusion tells them apart.
        result, verdict = combine.combine(SHA, ["a", "b"], {"a": None, "b": None}, 1, {}, frozenset({"a"}))
        self.assertEqual((verdict["state"], verdict["retry"]), ("error", ""))
        self.assertEqual(verdict["description"], f"no verdict: {combine.CANCELLED}")
        self.assertEqual(result["setup_faults"], ["a"])
        self.assertEqual(result["no_verdict"]["b"], combine.LOST)

    def test_a_failure_still_posts_while_a_cancelled_app_stays_unretried(self):
        result, verdict = combine.combine(SHA, ["a", "b", "c"], {"a": failed("a"), "b": None, "c": None}, 1, {},
                                          frozenset({"b"}))
        self.assertEqual((verdict["state"], verdict["retry"]), ("failure", "c"))
        self.assertEqual(result["setup_faults"], ["b"])

    def test_a_cancelled_job_that_reported_keeps_its_report(self):
        result, verdict = combine.combine(SHA, ["a"], {"a": passed("a")}, 1, {}, frozenset({"a"}))
        self.assertEqual(verdict["state"], "success")
        self.assertEqual(result["setup_faults"], [])


class WhatStaysOutOfApps(unittest.TestCase):
    def test_a_missing_artifact_is_a_lost_runner_and_stays_out_of_the_apps(self):
        result, _ = run(["a", "b"], {"a": passed("a"), "b": None})
        self.assertEqual([a["app"] for a in result["apps"]], ["a"])
        self.assertEqual(result["no_verdict"], {"b": combine.LOST})
        self.assertEqual(result["exit_code"], 3)

    def test_an_app_without_a_verdict_never_reaches_the_failure_report(self):
        result, _ = run(["a", "b", "c"], {"a": failed("a"), "b": no_verdict("b"), "c": None})
        self.assertEqual(result["exit_code"], 1)
        self.assertEqual([a["app"] for a in report_failure.failing_apps(result)], ["a"])

    def test_a_run_that_ended_in_an_error_keeps_the_verdict_of_an_app_it_finished(self):
        crashed = doc(3, entry("a", ("install", "fail")), no_verdict={"b": "oom"}, infra="oom")
        result, verdict = run(["a"], {"a": crashed})
        self.assertEqual([a["app"] for a in result["apps"]], ["a"])
        self.assertEqual(verdict["state"], "failure")

    def test_a_document_with_no_entry_and_no_reason_still_gives_the_app_a_reason(self):
        result, _ = run(["a"], {"a": {"exit_code": 3, "status": "the job failed before catena-app-test ran",
                                      "apps": []}})
        self.assertEqual(result["no_verdict"], {"a": "the job failed before catena-app-test ran"})

    def test_an_app_that_cannot_run_is_a_failure_with_the_input_as_its_leg(self):
        why = "the app requires Catena 0.17.0 and the newest release is v0.16.2"
        result, verdict = run(["a"], {"a": {"exit_code": 2, "status": why, "apps": []}})
        self.assertEqual(verdict["state"], "failure")
        self.assertEqual(verdict["description"], "failed: a (input)")
        self.assertEqual(result["apps"][0]["legs"][0]["detail"], why)

    def test_the_egress_hosts_a_change_adds_are_gathered_per_app(self):
        docs = {"a": doc(0, entry("a", egress_added=["evil.example.com"])), "b": passed("b")}
        result, _ = run(["a", "b"], docs)
        self.assertEqual(result["egress_added"], {"a": ["evil.example.com"]})


class EarlierAttempts(unittest.TestCase):
    def test_the_verdicts_of_earlier_attempts_count_with_this_attempt_s(self):
        _, verdict = run(["b"], {"b": passed("b")}, attempt=2, prior="a:pass")
        self.assertEqual(verdict, {"state": "success", "description": "passed 2 app(s): a, b", "retry": "",
                                   "prior": "a:pass,b:pass"})

    def test_an_earlier_failure_stays_the_verdict_and_is_not_reported_again(self):
        result, verdict = run(["b"], {"b": passed("b")}, attempt=2, prior="a:fail")
        self.assertEqual((verdict["state"], verdict["description"]), ("failure", "failed: a"))
        self.assertEqual(verdict["prior"], "a:fail,b:pass")
        self.assertEqual(result["exit_code"], 0)
        self.assertEqual(report_failure.failing_apps(result), [])

    def test_a_retry_that_loses_the_app_again_goes_on_while_the_failure_stands(self):
        _, verdict = run(["b"], {"b": None}, attempt=2, prior="a:fail")
        self.assertEqual((verdict["state"], verdict["retry"], verdict["prior"]), ("failure", "b", "a:fail"))

    def test_the_prior_list_is_checked(self):
        self.assertEqual(combine.parse_prior(""), {})
        self.assertEqual(combine.parse_prior("a:pass,b-2:fail"), {"a": "pass", "b-2": "fail"})
        for bad in ("a", "a:maybe", "A:pass", "../x:pass", "a:pass;b:fail"):
            with self.subTest(bad), self.assertRaises(ValueError):
                combine.parse_prior(bad)

    def test_an_attempt_outside_one_to_three_is_refused(self):
        for attempt in (0, 4):
            with self.subTest(attempt), self.assertRaises(ValueError):
                run(["a"], {"a": passed("a")}, attempt=attempt)


class TheDescription(unittest.TestCase):
    def test_no_description_is_over_140_characters(self):
        apps = [f"application{i}" for i in range(40)]
        _, verdict = run(apps, {a: failed(a, "update_oldest", "egress") for a in apps})
        self.assertEqual(len(verdict["description"]), 140)
        self.assertTrue(verdict["description"].endswith("..."))
        _, verdict = run(apps, {a: passed(a) for a in apps})
        self.assertEqual(len(verdict["description"]), 140)

    def test_an_empty_run_is_a_success_that_says_no_app_was_in_scope(self):
        _, verdict = run([], {})
        self.assertEqual((verdict["state"], verdict["description"], verdict["prior"]),
                         ("success", "no app in scope", ""))


RUN = "https://github.com/o/r/actions/runs/7"


def carry(apps=("a",), attempt=1, url=RUN):
    return combine.carried(SHA, list(apps), attempt, "o/r", url)


class CarriedPasses(unittest.TestCase):
    def test_a_carried_pass_names_the_run_and_lists_the_app_as_passed_so_its_issue_closes(self):
        result, verdict = carry()
        self.assertEqual(verdict, {"state": "success", "description": "passed 1 app(s): a (the same change as run 7)",
                                   "retry": "", "prior": "a:pass"})
        self.assertEqual(report_failure.passing_apps(result), ["a"])
        self.assertEqual(result["exit_code"], 0)

    def test_a_carry_that_breaks_a_rule_is_refused(self):
        cases = [
            ("two apps", {"apps": ("a", "b")}),
            ("no app", {"apps": ()}),
            ("a retry", {"attempt": 2}),
            ("a run of another repository", {"url": "https://github.com/o/ops/actions/runs/7"}),
            ("an address with more after the run", {"url": RUN + "/x"}),
        ]
        for name, kwargs in cases:
            with self.subTest(name), self.assertRaises(ValueError):
                carry(**kwargs)


class TheCommandLine(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(self.enterContext(tempfile.TemporaryDirectory()))

    def test_a_lone_app_is_read_from_its_own_folder_of_the_merged_download(self):
        put(self.tmp / "in", "a", failed("a", "restore"))
        code, out = main(["--sha", SHA, "--apps", "a", "--results", str(self.tmp / "in"),
                          "--attempt", "1", "--out", str(self.tmp / "out")])
        self.assertEqual((code, out.strip()), (0, "failed: a (restore)"))

    def test_the_command_line_reads_the_artifact_folders_and_writes_the_combined_files(self):
        put(self.tmp / "in", "a", failed("a", "egress"))
        out = self.tmp / "out"
        code, printed = main(["--sha", SHA, "--apps", "a,b", "--results", str(self.tmp / "in"),
                              "--attempt", "1", "--prior", "c:pass", "--out", str(out)])
        self.assertEqual((code, printed.strip()), (0, "failed: a (egress)"))
        verdict = json.loads((out / "verdict.json").read_text())
        self.assertEqual(verdict, {"state": "failure", "description": "failed: a (egress)", "retry": "b",
                                   "prior": "a:fail,c:pass"})
        result = json.loads((out / "result.json").read_text())
        self.assertEqual((result["sha"], result["no_verdict"]), (SHA, {"b": combine.LOST}))
        self.assertEqual([a["app"] for a in report_failure.failing_apps(result)], ["a"])
        summary = (out / "summary.md").read_text()
        self.assertIn("Running again: b", summary)
        self.assertIn(f"- b: no verdict, {combine.LOST}", summary)

    def test_the_command_line_refuses_a_malformed_sha_id_prior_or_attempt(self):
        base = ["--results", str(self.tmp), "--out", str(self.tmp / "out")]
        for bad in (["--sha", "abc", "--apps", "a", "--attempt", "1"],
                    ["--sha", SHA, "--apps", "A", "--attempt", "1"],
                    ["--sha", SHA, "--apps", "a", "--cancelled", "a,../x", "--attempt", "1"],
                    ["--sha", SHA, "--apps", "a", "--prior", "a:maybe", "--attempt", "1"],
                    ["--sha", SHA, "--apps", "a", "--attempt", "9"]):
            with self.subTest(bad):
                self.assertEqual(main([*bad, *base])[0], 2)
        self.assertFalse((self.tmp / "out").exists())

    def test_a_carried_verdict_reads_no_results_and_names_the_run_in_the_summary(self):
        out = self.tmp / "out"
        code, printed = main(["--sha", SHA, "--apps", "a", "--attempt", "1", "--repo", "o/r",
                              "--carried", RUN, "--out", str(out)])
        self.assertEqual((code, printed.strip()), (0, "passed 1 app(s): a (the same change as run 7)"))
        self.assertIn(f"Carried from {RUN}", (out / "summary.md").read_text())
        self.assertEqual(report_failure.passing_apps(json.loads((out / "result.json").read_text())), ["a"])

    def test_the_command_line_refuses_a_carry_without_its_repository_or_results_without_a_folder(self):
        out = ["--out", str(self.tmp / "out")]
        for bad in (["--sha", SHA, "--apps", "a", "--attempt", "1", "--carried", RUN],
                    ["--sha", SHA, "--apps", "a", "--attempt", "1"]):
            with self.subTest(bad):
                self.assertEqual(main([*bad, *out])[0], 2)

    def test_a_failure_is_not_carried(self):
        # The command line has no state to carry: a carry is a pass, and a failed app runs again.
        with contextlib.redirect_stderr(io.StringIO()), self.assertRaises(SystemExit) as refused:
            combine.main(["--sha", SHA, "--apps", "a", "--attempt", "1", "--repo", "o/r", "--carried", RUN,
                          "--carried-state", "failure", "--out", str(self.tmp / "out")])
        self.assertEqual(refused.exception.code, 2)
        self.assertFalse((self.tmp / "out").exists())

    def test_an_empty_list_of_apps_says_no_app_was_in_scope(self):
        code, printed = main(["--sha", SHA, "--apps", "", "--results", str(self.tmp), "--attempt", "1",
                              "--out", str(self.tmp / "out")])
        self.assertEqual((code, printed.strip()), (0, "no app in scope"))


if __name__ == "__main__":
    unittest.main()
