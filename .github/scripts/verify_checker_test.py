"""Run with: python3 -B -m unittest discover .github/scripts "*_test.py" """
import contextlib
import importlib.util
import io
import json
import os
import pathlib
import tempfile
import unittest
from datetime import datetime, timezone
from unittest import mock

spec = importlib.util.spec_from_file_location("checker", pathlib.Path(__file__).with_name("verify-checker.py"))
checker = importlib.util.module_from_spec(spec)
spec.loader.exec_module(checker)

NOW = datetime(2027, 1, 20, 12, 0, tzinfo=timezone.utc)
OLD = "2027-01-13T11:59:00.000Z"
YOUNG = "2027-01-13T12:01:00.000Z"  # a minute too young


class Age(unittest.TestCase):
    def setUp(self):
        checker.good.clear()
        checker.bad.clear()
        checker.notes.clear()

    def check(self, published, fixes=()):
        checker.check_age(published, list(fixes), NOW)
        return not checker.bad

    def test_old_normal_release_passes(self):
        self.assertTrue(self.check(OLD))

    def test_young_normal_release_fails(self):
        self.assertFalse(self.check(YOUNG))
        self.assertIn("2027-01-20 12:01 UTC", checker.bad[0])

    def test_old_security_fix_passes_and_is_named(self):
        self.assertTrue(self.check(OLD, ["GHSA-aaaa-bbbb-cccc"]))
        self.assertIn("GHSA-aaaa-bbbb-cccc", " ".join(checker.good))

    def test_young_security_fix_fails(self):
        self.assertFalse(self.check(YOUNG, ["GHSA-aaaa-bbbb-cccc"]))

    def test_missing_or_odd_publication_time_fails(self):
        for published in (None, "unknown"):
            self.setUp()
            self.assertFalse(self.check(published))


LOCKED = {
    "version": "27.1.1",
    "resolved": "https://registry.npmjs.org/vnu-jar/-/vnu-jar-27.1.1.tgz",
    "integrity": "sha512-main",
}


class SameVersionAsMain(unittest.TestCase):
    """Runs the whole script, with an invented package-lock.json here and on main."""

    def passes(self, on_main=LOCKED, **changes):
        checker.good.clear()
        checker.bad.clear()
        checker.notes.clear()
        lock = lambda entry: {"packages": {"node_modules/vnu-jar": {k: v for k, v in entry.items() if v is not None}}}
        answers = lambda url: lock(on_main) if url.endswith("/main/package-lock.json") else self.fail(f"Asked for {url}")
        before = os.getcwd()
        with tempfile.TemporaryDirectory() as folder:
            pathlib.Path(folder, "package-lock.json").write_text(json.dumps(lock({**LOCKED, **changes})))
            os.chdir(folder)
            try:
                with mock.patch.object(checker, "fetch_json", answers), mock.patch.object(checker.sys, "argv", ["x"]), \
                        mock.patch.dict(os.environ, {"GITHUB_STEP_SUMMARY": ""}), \
                        contextlib.redirect_stdout(io.StringIO()), self.assertRaises(SystemExit) as stop:
                    checker.main()
            finally:
                os.chdir(before)
        return stop.exception.code == 0

    def test_unchanged_passes(self):
        self.assertTrue(self.passes())

    def test_changed_address_fails(self):
        self.assertFalse(self.passes(resolved="https://example.com/vnu-jar-27.1.1.tgz"))
        self.assertFalse(self.passes(resolved="https://registry.npmjs.org/other/-/other-27.1.1.tgz"))
        self.assertFalse(self.passes(resolved=None))

    def test_changed_checksum_fails(self):
        self.assertFalse(self.passes(integrity="sha512-other"))
        self.assertFalse(self.passes(integrity="sha512-main sha512-other"))
        self.assertFalse(self.passes(integrity=None))

    def test_an_address_outside_npm_fails_even_when_main_has_it_too(self):
        elsewhere = {**LOCKED, "resolved": "https://example.com/vnu-jar-27.1.1.tgz"}
        self.assertFalse(self.passes(on_main=elsewhere, **elsewhere))


if __name__ == "__main__":
    unittest.main()
