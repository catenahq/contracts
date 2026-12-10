"""The app-tests failure report: scrubbing, the 200-line tail, and opening, updating or closing
one issue per app.

Run: uv run --locked python -m unittest discover -s tests -t .
"""
from __future__ import annotations

import contextlib
import io
import json
import tempfile
import unittest
from pathlib import Path
from unittest import mock

from app_tests import report_failure as rf

SHA = "a" * 40
GH_TOKEN = "gh" + "p_" + "A1b2C3d4E5f6G7h8I9j0K1l2M3n4"
PEM = "-----BEGIN " + "PRIVATE KEY-----\nMIIEvQIBADANBg\n-----END " + "PRIVATE KEY-----"


def app(detail: str, name: str = "kimai") -> dict:
    return {"app": name, "ok": False, "legs": [
        {"name": "install", "status": "pass", "detail": "fine"},
        {"name": "update_oldest", "status": "fail", "detail": detail}]}


def result(code: int = 1, apps=None) -> dict:
    return {"sha": SHA, "exit_code": code, "apps": [app("boom")] if apps is None else apps}


class Fake:
    """The GitHub API: issues it lists, the status a label creation answers, the calls made."""

    def __init__(self, issues=None, label_status=201):
        self.issues, self.label_status, self.calls = issues or [], label_status, []

    def __call__(self, method, url, payload):
        self.calls.append((method, url.removeprefix(rf.API), payload))
        if method == "GET":
            return 200, self.issues
        if url.endswith("/labels"):
            return self.label_status, {}
        if method == "POST":
            return 201, {"number": 7}
        return 200, {}


def api(fake):
    return rf.Api("catenahq/catena-templates", "tok", fake)


class Scrub(unittest.TestCase):
    def test_scrub_removes_the_value(self):
        for line, gone in [
            (f"token={GH_TOKEN}", GH_TOKEN),
            ("DB_PASSWORD=hunter2hunter2", "hunter2hunter2"),
            ('{"admin_password": "s3cr3t value"}', "s3cr3t value"),
            ("Authorization: Basic dXNlcjpwYXNz", "dXNlcjpwYXNz"),
            ("curl -H 'Bearer abc.def-123'", "abc.def-123"),
            ("pull https://user:pw0rd@registry.example/app", "pw0rd"),
            ("mail sent to jane.doe@example.com", "jane.doe@example.com"),
            ("key AKIA" + "ABCDEFGHIJKLMNOP used", "ABCDEFGHIJKLMNOP"),
            ("jwt eyJhbGciOiJIUzI1.eyJzdWIiOiIxMjM0.c2lnbmF0dXJl", "eyJhbGciOiJIUzI1"),
            ("generated Xk9fQ2mPzL7vNb4TqRw8Ya", "Xk9fQ2mPzL7vNb4TqRw8Ya"),
            ("digest 0123456789abcdef0123456789abcdef01234567", "0123456789abcdef0123456789abcdef01234567"),
            (PEM, "MIIEvQIBADANBg"),
        ]:
            with self.subTest(line):
                self.assertNotIn(gone, rf.scrub(line))

    def test_scrub_keeps_ordinary_log_text(self):
        line = "leg update_oldest failed: catena-nextcloud_app 1/1 not running at /var/lib/catena/apps"
        self.assertEqual(rf.scrub(line), line)

    def test_scrub_removes_a_key_value_but_keeps_the_key(self):
        self.assertEqual(rf.scrub("api_key=abcdef"), "api_key=[removed]")


class TailAndBody(unittest.TestCase):
    def test_the_tail_keeps_the_last_200_lines(self):
        kept = rf.tail("\n".join(f"line {i}" for i in range(500))).splitlines()
        self.assertEqual((kept[0], kept[-1], len(kept)), ("line 300", "line 499", 200))

    def test_a_long_line_is_cut(self):
        self.assertEqual(len(rf.tail("x" * 5000)), rf.LINE_MAX)

    def test_the_body_names_the_sha_run_and_failing_legs_only(self):
        text = rf.body(app("boom"), SHA, "https://example.test/run/1")
        for want in (SHA, "https://example.test/run/1", "### update_oldest", "boom"):
            self.assertIn(want, text)
        self.assertNotIn("### install", text)

    def test_the_body_scrubs_and_survives_a_fence_in_the_log(self):
        text = rf.body(app("```\n" + f"token={GH_TOKEN}"), SHA, "u")
        self.assertNotIn(GH_TOKEN, text)
        self.assertIn("````", text)

    def test_the_body_is_capped(self):
        text = rf.body(app("\n".join("y" * 400 for _ in range(200))), SHA, "u")
        self.assertLessEqual(len(text), rf.BODY_MAX)


class Selection(unittest.TestCase):
    def test_only_a_failed_run_reports(self):
        self.assertEqual([a["app"] for a in rf.failing_apps(result())], ["kimai"])
        self.assertEqual(rf.failing_apps(result(code=0, apps=[])), [])
        self.assertEqual(rf.failing_apps(result(code=3, apps=[])), [])

    def test_a_passing_app_and_a_bad_id_are_skipped(self):
        ok = {"app": "n8n", "ok": True, "legs": []}
        bad = app("boom", name="../x")
        self.assertEqual([a["app"] for a in rf.failing_apps(result(apps=[ok, bad, app("boom")]))], ["kimai"])


class TheApiCalls(unittest.TestCase):
    def test_a_new_failure_opens_a_labelled_issue(self):
        fake = Fake()
        self.assertEqual(api(fake).report(app("boom"), SHA, "u"), "opened #7 for kimai")
        self.assertEqual([(m, p.split("?")[0]) for m, p, _ in fake.calls],
                         [("GET", "/repos/catenahq/catena-templates/issues"),
                          ("POST", "/repos/catenahq/catena-templates/labels"),
                          ("POST", "/repos/catenahq/catena-templates/issues")])
        created = fake.calls[-1][2]
        self.assertEqual((created["labels"], created["title"]), (["app:kimai"], "app-tests failing: kimai"))
        self.assertEqual(fake.calls[0][1].count("labels=app:kimai"), 1)

    def test_a_repeat_failure_rewrites_the_open_issue_body(self):
        fake = Fake(issues=[{"number": 3, "title": "app-tests failing: kimai"}])
        self.assertEqual(api(fake).report(app("again"), SHA, "u"), "updated #3 for kimai")
        method, path, payload = fake.calls[-1]
        self.assertEqual(method, "PATCH")
        self.assertTrue(path.endswith("/issues/3"))
        self.assertIn("again", payload["body"])
        self.assertEqual(len(fake.calls), 2)

    def test_a_pull_request_or_another_title_is_not_the_issue(self):
        fake = Fake(issues=[{"number": 1, "title": "app-tests failing: kimai", "pull_request": {}},
                            {"number": 2, "title": "something else"}])
        self.assertIsNone(api(fake).open_issue("kimai"))

    def test_a_label_that_exists_is_fine_and_other_errors_raise(self):
        api(Fake(label_status=422)).ensure_label("kimai")
        with self.assertRaises(RuntimeError):
            api(Fake(label_status=403)).ensure_label("kimai")


class TheCommandLine(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(self.enterContext(tempfile.TemporaryDirectory()))

    def run_main(self, doc, fake, token="tok", extra=()):
        """(exit code, stdout, stderr) of main over doc, with GH_TOKEN set to token."""
        path = self.tmp / "result.json"
        path.write_text(json.dumps(doc))
        out, err = io.StringIO(), io.StringIO()
        with mock.patch.dict("os.environ", {"GH_TOKEN": token}), \
                contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
            code = rf.main(["--result", str(path), "--repo", "catenahq/catena-templates",
                            "--run-url", "u", *extra], request=fake)
        return code, out.getvalue(), err.getvalue()

    def test_main_reports_each_failing_app(self):
        code, out, _ = self.run_main(result(apps=[app("a"), app("b", name="n8n")]), Fake())
        self.assertEqual(code, 0)
        self.assertEqual(out.count("opened"), 2)

    def test_main_calls_nothing_for_a_run_without_a_verdict(self):
        fake = Fake()
        self.assertEqual(self.run_main(result(code=3, apps=[]), fake, token="")[0], 0)
        self.assertEqual(fake.calls, [])

    def test_main_needs_a_token_when_there_is_something_to_report(self):
        self.assertEqual(self.run_main(result(), Fake(), token="")[0], 2)

    def test_main_rejects_a_bad_sha(self):
        doc = result()
        doc["sha"] = "nothex"
        self.assertEqual(self.run_main(doc, Fake())[0], 2)

    def test_main_returns_1_when_the_api_refuses(self):
        code, _, err = self.run_main(result(), Fake(label_status=403))
        self.assertEqual(code, 1)
        self.assertIn("creating label", err)

    def test_a_pass_closes_the_app_s_open_issue_with_the_commit_and_the_run(self):
        fake = Fake(issues=[{"number": 3, "title": "app-tests failing: n8n"}])
        code, out, _ = self.run_main(result(code=3, apps=[{"app": "n8n", "ok": True, "legs": []}]), fake)
        self.assertEqual((code, out.strip()), (0, "closed #3 for n8n"))
        (_, comment, said), (method, path, state) = fake.calls[-2:]
        self.assertTrue(comment.endswith("/issues/3/comments"))
        self.assertIn(SHA, said["body"])
        self.assertIn("Run: u", said["body"])
        self.assertEqual((method, state["state"]), ("PATCH", "closed"))
        self.assertTrue(path.endswith("/issues/3"))

    def test_a_pass_without_an_open_issue_changes_nothing(self):
        fake = Fake()
        code, out, _ = self.run_main(result(code=0, apps=[{"app": "n8n", "ok": True, "legs": []}]), fake)
        self.assertEqual((code, out), (0, ""))
        self.assertEqual([m for m, _, _ in fake.calls], ["GET"])

    def test_dry_run_prints_bodies_and_calls_nothing(self):
        fake = Fake()
        code, out, _ = self.run_main(result(), fake, extra=["--dry-run"])
        self.assertEqual((code, fake.calls), (0, []))
        self.assertIn("update_oldest", out)


if __name__ == "__main__":
    unittest.main()
