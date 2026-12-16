"""Scheduler contract tests. No production keys or network access required."""
import unittest
from datetime import datetime, timezone, timedelta
from pathlib import Path
from tempfile import TemporaryDirectory
import json
import os
from unittest.mock import patch, call
from urllib.error import HTTPError

import publication as pub
import refresh_plan as planner


class PlannerTests(unittest.TestCase):
    def setUp(self):
        self.now = datetime(2028, 7, 17, 22, tzinfo=timezone.utc)
        self.calendar = {
            "round_number": {"0": 0, "1": 1},
            "gmt_offset": {"1": "-07:00"},
            **{f"session{i}_date": {"1": f"2028-07-{i+3:02d}T20:00:00"} for i in range(1, 6)}
        }
        self.race = {"season": "2028", "round": "1", "Results": [{"position": "1", "points": "25"}]}
        self.public = patch.object(planner, "public_json", side_effect=self.feed).start()
        self.addCleanup(patch.stopall)

    def feed(self, url):
        if "f1schedule" in url:
            return self.calendar
        self.assertTrue(url.startswith("https://api.jolpi.ca/ergast/f1/2028/1/results.json"))
        return {"MRData": {"RaceTable": {"Races": [self.race]}}}

    def test_idle_ticks_touch_only_public_feeds_and_clock_does_not_slide(self):
        publish, editorial, prior, expected = planner.plan(self.now, {})
        self.assertTrue(publish and editorial)
        self.assertEqual(expected, "2028/1")
        for minutes in (15, 120, 359):
            publish, editorial, prior, _ = planner.plan(self.now + timedelta(minutes=minutes), prior)
            self.assertFalse(publish or editorial)
        self.assertEqual(planner.plan(self.now + timedelta(hours=6), prior)[:2], (True, True))
        self.assertTrue(all(pub.API not in c.args[0] for c in self.public.call_args_list))

    def test_new_calendar_or_correction_publishes_immediately(self):
        _, _, prior, _ = planner.plan(self.now, {})
        self.race["Results"][0]["points"] = "12.5"
        publish, editorial, prior, _ = planner.plan(self.now, prior)
        self.assertTrue(publish)
        self.assertFalse(editorial)
        self.calendar["session2_date"]["1"] = "2028-07-05T20:30:00"
        self.assertEqual(planner.plan(self.now, prior)[:2], (True, False))

    def test_local_evening_race_and_post_race_cadence(self):
        start = datetime(2028, 7, 9, 3, tzinfo=timezone.utc)
        for offset in (-95, -1, 0, 5, 24, 25):
            now = start + timedelta(hours=offset)
            _, _, prior, _ = planner.plan(now, {})
            self.assertEqual(planner.plan(now, prior)[:2], (offset <= 24, False))

    def test_incomplete_or_unavailable_supplier_never_hides_a_change(self):
        _, _, prior, _ = planner.plan(self.now, {})
        self.race["round"] = "9"
        self.assertTrue(planner.plan(self.now, prior)[0])
        self.public.side_effect = TimeoutError()
        self.assertTrue(planner.plan(self.now, prior)[0])

    def test_new_year_uses_previous_schedule_until_new_one_is_published(self):
        self.public.side_effect = [HTTPError("", 404, "missing", {}, None), self.calendar]
        _, events = planner.schedule(2029)
        self.assertEqual(events[1][-1].year, 2028)
        self.assertTrue(self.public.call_args.args[0].endswith("schedule_2028.json"))

    def test_dispatch_and_nightly_always_execute_all_tasks(self):
        with TemporaryDirectory() as d, patch.dict(os.environ, {"RUNNER_TEMP": d, "GITHUB_OUTPUT": d + "/output"}):
            with patch.object(planner, "datetime", wraps=datetime) as dt:
                dt.now.return_value = self.now
                for event, cron in (("workflow_dispatch", ""), ("schedule", planner.NIGHTLY), ("schedule", "7 * * * 1-4")):
                    os.environ.update(GITHUB_EVENT_NAME=event, PUBLICATION_CRON=cron)
                    planner.main()
            lines = Path(d, "output").read_text().splitlines()
            self.assertEqual([line for line in lines if line.startswith(("publish=", "editorial="))],
                             ["publish=true", "editorial=true"] * 2 + ["publish=false", "editorial=false"])
            self.assertEqual(lines.count("expected=2028/1"), 3)
            self.assertEqual(lines.count("changed=true"), 1)
            receipt = json.loads(Path(d, "frontwing-publication.json").read_text())
            self.assertEqual(set(receipt), {"digest", "checkpoint"})


class PublicationTests(unittest.TestCase):
    @patch.object(pub, "urlopen")
    def test_stale_gateway_header_is_rejected_even_with_unmarked_body(self, urlopen):
        reply = urlopen.return_value.__enter__.return_value
        reply.headers = {"X-FrontWing-Cache": "stale"}
        reply.read.return_value = b'{"status":"current"}'
        with self.assertRaisesRegex(RuntimeError, "failed after 1 attempts"):
            pub.call("sessions/test/evidence", attempts=1)

    @patch.object(pub, "sleep")
    @patch.object(pub, "decode")
    def test_stale_json_never_verifies_even_without_a_path_specific_check(self, decode, sleep):
        path = "sessions/" + self.key + "/evidence"
        for marker in ({"stale": True}, {"freshness": "stale"}, {"status": "stale"},
                       {"data": {"refresh_status": "stale"}}, {"data": {"status": "cached_fallback"}}):
            with self.subTest(marker=marker):
                decode.return_value = {**self.results[path], **marker}
                with self.assertRaisesRegex(RuntimeError, "failed after 1 attempts"):
                    pub.call(path, attempts=1)
        sleep.assert_not_called()

    @patch.object(pub, "sleep")
    @patch.object(pub, "decode")
    def test_timing_retries_stale_and_reduced_catalogues_until_fresh(self, decode, sleep):
        valid = self.results["sessions/" + self.key + "/evidence"]
        valid["laps"][0]["timing_only"] = True  # Individual laps can legitimately lack a trace.
        decode.side_effect = [{**valid, "stale": True}, {**valid, "timing_only": True},
                              {**valid, "incomplete": True}, valid]
        pub.timing(self.key, refresh=False)
        self.assertEqual(sleep.call_args_list, [call(6), call(20), call(45)])

    @patch.object(pub, "sleep")
    @patch.object(pub, "identity", side_effect=["first", "second", "third", "fourth"])
    @patch.object(pub, "decode")
    def test_transient_errors_refresh_identity_and_honour_retry_after(self, decode, identity, sleep):
        decode.side_effect = [
            HTTPError("", 503, "gateway", {}, None),
            HTTPError("", 429, "limited", {"Retry-After": "40"}, None),
            TimeoutError(),
            {"checked": []},
        ]
        pub.warm()
        self.assertEqual(sleep.call_args_list, [call(6), call(40), call(45)])
        self.assertEqual(identity.call_count, 4)
        self.assertEqual(decode.call_args.args[0].get_header("Authorization"), "Bearer fourth")

    @patch.object(pub, "sleep")
    @patch.object(pub, "decode")
    def test_terminal_errors_fail_without_retry_or_error_body(self, decode, sleep):
        decode.side_effect = HTTPError("", 400, "private diagnostic", {}, None)
        with self.assertRaisesRegex(RuntimeError, r"^sessions/test returned HTTP 400$"):
            pub.call("sessions/test")
        sleep.assert_not_called()

    @patch.object(pub, "sleep")
    @patch.object(pub, "decode", return_value={"checked": False})
    def test_malformed_success_does_not_count_as_a_refresh(self, decode, sleep):
        with self.assertRaisesRegex(RuntimeError, "failed after 2 attempts"):
            pub.call("check", attempts=2, check=lambda data: data["checked"])
        self.assertEqual(sleep.call_count, 1)

    def setUp(self):
        self.session = "2020_são_paulo_gp_race"
        self.key = "2020_s%C3%A3o_paulo_gp_race"
        self.results = {
            "hero/refresh": {"status": "refreshed", "data": {
                "freshness": "fresh", "source": "fastf1_classification_v2",
                "last_race_results": {"season": 2020, "round_number": 5,
                                      "podium": [{"code": "BBB"}, {"code": "AAA"}]}}},
            "sessions/sync-latest": {"status": "current", "session_id": self.session},
            "sessions/latest/briefing": {"id": self.session, "year": 2020, "round": 5, "drivers": [
                {"position": 1, "code": "BBB"}, {"position": 2, "code": "AAA"}]},
            "sessions/" + self.key + "/evidence": {"laps": [
                {"driver": "BBB", "duration": 91}, {"driver": "AAA", "duration": 90}]},
            "ghost-battle/refresh-latest": {"status": "published", "session_id": self.session,
                                            "driver_codes": ["AAA", "BBB"]},
        }

    def server(self, path, post=False, *, check=None):
        result = self.results[path]
        if check:
            self.assertTrue(check(result))
        return result

    def test_current_classification_still_recovers_missing_timing_catalogue(self):
        with patch.object(pub, "call", side_effect=self.server) as request:
            pub.publish()
            self.assertIn("sessions/" + self.key + "/evidence", [c.args[0] for c in request.call_args_list])

    def test_newly_published_race_cannot_be_acknowledged_by_matching_stale_data(self):
        with patch.object(pub, "call", side_effect=self.server), patch.dict(os.environ, PUBLISHED_ROUND="2020/6"):
            with self.assertRaisesRegex(RuntimeError, "differs from published round"):
                pub.publish()

    def test_old_briefing_or_wrong_replay_fails_verification(self):
        with patch.object(pub, "call", side_effect=self.server):
            self.results["sessions/latest/briefing"]["round"] = 4
            with self.assertRaisesRegex(RuntimeError, "different rounds"):
                pub.publish()
            self.results["sessions/latest/briefing"]["round"] = 5
            self.results["ghost-battle/refresh-latest"]["driver_codes"] = ["CCC", "BBB"]
            with self.assertRaisesRegex(RuntimeError, "Replay"):
                pub.publish()

    def test_recent_publication_flags_missing_recording(self):
        self.results.update({
            "sessions/reconcile/0": self.results["sessions/sync-latest"],
            "sessions/" + self.key + "/evidence/refresh": {"status": "checked", "session_id": self.session},
            "sessions/maintenance/warm-laps": {"checked": [], "deferred": [{}]},
            "sessions/maintenance/publication-health": {"status": "complete", "sessions": []},
            "sessions/" + self.key + "/replay": {"duration_s": 5000, "centerline": list(range(36))},
            "sessions/" + self.key + "/replay/0": {"drivers": [{"xy": [[1], [2]]}]},
        })
        with patch.object(pub, "call", side_effect=self.server):
            with self.assertRaisesRegex(RuntimeError, "Missing recording"):
                pub.recent("0")


if __name__ == "__main__":
    unittest.main()
