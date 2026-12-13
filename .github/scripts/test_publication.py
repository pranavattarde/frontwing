"""Scheduler contract tests. No production keys or network access required."""
import unittest
from unittest.mock import patch, call
from urllib.error import HTTPError

import publication as pub


class PublicationTests(unittest.TestCase):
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
