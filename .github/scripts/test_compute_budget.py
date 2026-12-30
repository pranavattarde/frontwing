"""No CI credentials, data supplier, database or telemetry ingestion required."""
from datetime import datetime, timedelta, timezone
import json
import unittest
from unittest.mock import patch

import compute_budget
import refresh_plan


class ComputeTests(unittest.TestCase):
    now = datetime(2032, 2, 11, tzinfo=timezone.utc)
    reading = dict(start="2032-02-01T00:00Z", end="2032-03-01T00:00Z",
                   as_of=now.isoformat(), used=30, limit=100)

    def test_pace_and_remaining_headroom_in_a_leap_year(self):
        report = compute_budget.report(json.dumps(self.reading), self.now)
        self.assertNotIn("warning", report)
        self.assertIn("87.00 by 2032-03-01", report)
        self.assertIn("3.68 CU-hours/day", report)

    def test_overrun_warning_before_exhaustion_and_stale_readings(self):
        for change in ({"used": 35}, {"used": 110}, {"limit": 0}, {"as_of": "2032-02-07T00:00Z"},
                       {"end": "2032-02-11T00:00Z"}, {"used": "unknown"}, {"used": -1}):
            with self.subTest(change=change):
                value = compute_budget.report(json.dumps({**self.reading, **change}), self.now)
                self.assertTrue(value.startswith("::warning::"))
        self.assertIn("unknown", compute_budget.report(None, self.now))
        self.assertNotIn("private", compute_budget.report("private", self.now))

    @patch.object(refresh_plan, "upstream", return_value=("unchanged", False, "2032/1"))
    def test_idle_publication_budget_on_quarter_hour_ticks(self, _):
        prior = {}
        publications = 0
        ticks = sorted([*range(7, 24 * 60, 15), 3 * 60 + 31])
        for minute in ticks:
            now = self.now + timedelta(minutes=minute)
            nightly = now.hour == 3 and now.minute == 31
            publish, _, prior, _ = refresh_plan.plan(now, prior, force=nightly)
            publications += int(publish)
        # Include the initial cold start and a forced nightly checkpoint.
        self.assertLessEqual(publications, 5)
        self.assertGreaterEqual(publications, 4)


if __name__ == "__main__":
    unittest.main()
