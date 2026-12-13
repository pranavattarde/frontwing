from datetime import date
import unittest
from unittest.mock import patch

import reconcile_archive as archive


def event(number=1, **changes):
    return dict({"year": 2018, "round": number, "name": "São Paulo Grand Prix",
                 "event_date": "2018-11-11", "status": "completed"}, **changes)


def row(number=1, **changes):
    return dict({"year": 2018, "round": number, "name": "Brazilian GP",
                 "session_id": f"2018_{number}_race", "date": "2018-11-12", "winners": 1,
                 "source": "Jolpica F1 archive", "entrants": 20, "positions": 20, "driver_codes": 20,
                 "timed_drivers": 16, "timed_laps": 1060, "missing_laps": 0}, **changes)


class ArchiveTests(unittest.TestCase):
    def setUp(self):
        output = patch("reconcile_archive.print")
        output.start()
        self.addCleanup(output.stop)

    def test_official_name_aliases_and_utc_boundary(self):
        for title in ("Brazilian GP", "S├úo Paulo Grand Prix", "SAO PAULO", "São Paulo GP"):
            self.assertTrue(archive.complete(event(), row(name=title)))
        self.assertTrue(archive.complete(event(), row(date="2018-11-10")))

    def test_arbitrary_venue_and_partial_data_do_not_pass(self):
        for changes in ({"date": "2018-11-13"}, {"name": "Spanish GP"}, {"entrants": 2}, {"source": None},
                        {"positions": 19}, {"driver_codes": 19}, {"winners": 2}, {"winners": None},
                        {"timed_drivers": 1}, {"timed_laps": None}, {"missing_laps": 1}, {"missing_laps": None}):
            self.assertFalse(archive.complete(event(), row(**changes)))

    @patch("reconcile_archive.call")
    def test_calendar_ignores_future_and_scheduled_rounds(self, call):
        call.side_effect = [{"years": [2018]}, {"gps": [
            event(), event(2, status="scheduled"), event(3, event_date="2018-11-15")
        ]}]
        self.assertEqual(list(archive.calendar(date(2018, 11, 11))), [(2018, 1)])

    @patch("reconcile_archive.call")
    def test_partial_or_duplicate_calendar_fails_closed(self, call):
        for pages in ([{"years": [2020, 2018]}], [{"years": [2019, 2018]}, {"gps": []}],
                      [{"years": [2019, 2018]}, {"gps": [event(year=2019)]}, {"gps": [event(), event()]}]):
            call.side_effect = pages
            with self.assertRaises(ValueError):
                archive.calendar(date(2020, 1, 1))

    @patch("reconcile_archive.calendar", return_value={(2018, 1): event()})
    @patch("reconcile_archive.call")
    def test_read_only_mode_never_publishes(self, call, calendar):
        for rows in ([], [row(2)], [row(), row()], [row(year=2019)]):
            call.reset_mock()
            call.return_value = {"races": rows}
            with self.assertRaises(SystemExit):
                archive.run()
            call.assert_called_once_with("sessions/archive/coverage")

    @patch("reconcile_archive.calendar", return_value={(2018, i): event(i) for i in (1, 6, 7, 8)})
    @patch("reconcile_archive.call")
    def test_batches_then_fallback_only_for_unverified_rounds(self, call, calendar):
        call.side_effect = [
            {"races": [row(8)]}, RuntimeError("timeout"), {"rounds": []},
            {"races": [row(6), row(7), row(8)]}, {"status": "published"},
            {"races": [row(i) for i in (1, 6, 7, 8)]},
        ]
        archive.run(refresh=True)
        self.assertEqual([c.args[0] for c in call.call_args_list if c.args[1:]], [
            "sessions/maintenance/archive-batch/2018/7", "sessions/maintenance/archive-batch/2018/1",
            "sessions/maintenance/archive/2018/1",
        ])

    @patch("reconcile_archive.calendar", return_value={(2018, i): event(i) for i in range(1, 24)})
    @patch("reconcile_archive.call")
    def test_failed_recheck_is_reported_and_individual_attempts_are_bounded(self, call, calendar):
        call.return_value = {"races": [], "status": "published"}
        with self.assertRaisesRegex(SystemExit, "23 races"):
            archive.run(refresh=True)
        singles = [c.args[0] for c in call.call_args_list if c.args[0].startswith("sessions/maintenance/archive/")]
        self.assertEqual(len(set(singles)), archive.SINGLE_LIMIT)


if __name__ == "__main__":
    unittest.main()
