import unittest
from reconcile_archive import missing


class ArchiveTests(unittest.TestCase):
    def test_only_completed_unambiguous_entries(self):
        field = {"teams": [{"rounds": [
            {"round": 2, "archive_round": 5, "name": "Earlier", "session_id": "stored"}
        ]}]}
        def entry(i, **changes):
            return dict({"round": i, "year": 2025, "name": f"GP {i}", "location": f"venue {i}",
                         "session_id": f"2025_r{i}_gp_race", "status": "completed",
                         "event_date": "2025-05-01"}, **changes)

        events = [
            entry(1), entry(2, name="Earlier"), entry(3, location="repeat"),
            entry(4, location="repeat"), entry(5), entry(6, status="scheduled"),
            entry(7, session_id="stored"), entry(8, session_id="../other"),
            entry(9, event_date="2026-01-01"), entry(10, session_id="2025_são_paulo_gp_race")
        ]
        self.assertEqual([item["round"] for item in missing(events, field, "2026-01-01")], [10, 1])


if __name__ == "__main__":
    unittest.main()
