"""Run with: python3 -B -m unittest discover .github/scripts "*_test.py" """
import importlib.util
import pathlib
import unittest
from datetime import datetime, timezone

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


if __name__ == "__main__":
    unittest.main()
