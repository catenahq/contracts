"""The verdicts a repository of apps holds: what a pull request carries and what main tags."""
from __future__ import annotations

import unittest

from app_tests import carry, passed, verdicts

REPO = "o/apps"
RUN = "https://github.com/o/apps/actions/runs/5"
TAG_RUN = "https://github.com/o/apps/actions/runs/2"
HEAD, BEFORE, BASE, COMMIT, PARENT = ("a" * 40, "b" * 40, "c" * 40, "d" * 40, "e" * 40)


def status(description="passed 1 app(s): web", state="success", creator="renovate[bot]", url=RUN,
           context="app-tests"):
    return {"context": context, "state": state, "creator": {"login": creator}, "target_url": url,
            "description": description}


def api(statuses, pulls=()):
    def get(path):
        if "/pulls" in path:
            return list(pulls)
        sha = path.split("/commits/")[1].split("/")[0]
        return statuses.get(sha, [])
    return get


class Tools:
    def __init__(self, same=(), tag_run=""):
        self.holds, self.tag_run = set(same), tag_run

    def fetch(self, sha):
        pass

    def same(self, app, ref, base, cand):
        return cand in self.holds

    def output(self, script, *args, stdin=""):
        return "web" if args[0] == "changed" else self.tag_run

    def git(self, *args):
        return {"rev-list": COMMIT, "rev-parse": PARENT, "diff": "blueprints/web/logo.png",
                "ls-tree": "blob"}[args[0]]


class Passed(unittest.TestCase):
    def judged(self, **kwargs):
        return verdicts.passed(api({HEAD: [status(**kwargs)]}), REPO, HEAD, "renovate")

    def test_a_pass_of_the_app_names_its_apps_and_run(self):
        self.assertEqual(self.judged(), ({"web"}, RUN))
        self.assertEqual(self.judged(description="passed 1 app(s): web (the same change as run 4)")[0], {"web"})

    def test_anything_else_is_no_pass(self):
        for kwargs in ({"state": "failure"}, {"state": "pending"}, {"creator": "someone"},
                       {"url": "https://github.com/o/ops/actions/runs/5"},
                       {"description": "no app in scope"}, {"context": "app-ci"}):
            with self.subTest(kwargs):
                self.assertEqual(self.judged(**kwargs), (frozenset(), ""))

    def test_the_newest_status_decides(self):
        newest_first = api({HEAD: [status(state="failure"), status()]})
        self.assertEqual(verdicts.passed(newest_first, REPO, HEAD, "renovate")[1], "")


class Carry(unittest.TestCase):
    def carried(self, statuses, tools):
        return carry.carry(api(statuses), tools, REPO, "web", HEAD, BASE, BEFORE, "renovate")

    def test_the_pass_of_the_previous_head_is_carried_when_it_holds_the_change(self):
        self.assertEqual(self.carried({BEFORE: [status()]}, Tools(same=[BEFORE])), RUN)
        self.assertEqual(self.carried({BEFORE: [status()]}, Tools()), "")

    def test_a_pass_of_another_app_is_not_carried(self):
        self.assertEqual(self.carried({HEAD: [status("passed 1 app(s): web-x")]}, Tools(same=[HEAD])), "")

    def test_the_tag_s_run_is_carried_only_when_it_is_this_repository_s(self):
        self.assertEqual(self.carried({}, Tools(tag_run=TAG_RUN)), TAG_RUN)
        self.assertEqual(self.carried({}, Tools(tag_run="https://github.com/o/ops/actions/runs/2")), "")

    def test_an_unreadable_verdict_runs_the_apps(self):
        def broken(path):
            raise ValueError("unreadable")

        self.assertEqual(carry.carry(broken, Tools(same=[HEAD]), REPO, "web", HEAD, BASE, "", "renovate"), "")


class Tags(unittest.TestCase):
    PR = {"merged_at": "2026-01-01T00:00:00Z", "base": {"ref": "main"}, "head": {"sha": HEAD}}

    def tagged(self, statuses, tools, pulls=None):
        pulls = [self.PR] if pulls is None else pulls
        return passed.passed(api(statuses, pulls), tools, REPO, BASE, COMMIT, "main", "renovate")

    def test_the_merged_head_s_pass_tags_the_commit(self):
        self.assertEqual(self.tagged({HEAD: [status()]}, Tools(same=[HEAD])), [("web", COMMIT, RUN)])

    def test_no_pass_no_head_or_another_change_tags_nothing(self):
        self.assertEqual(self.tagged({}, Tools(same=[HEAD])), [])
        self.assertEqual(self.tagged({HEAD: [status()]}, Tools()), [])
        self.assertEqual(self.tagged({HEAD: [status()]}, Tools(same=[HEAD]), pulls=[]), [])

    def test_a_failed_lookup_is_not_an_absent_pass(self):
        def broken(path):
            raise ValueError("unreadable")

        with self.assertRaises(ValueError):
            passed.passed(broken, Tools(), REPO, BASE, COMMIT, "main", "renovate")


if __name__ == "__main__":
    unittest.main()
