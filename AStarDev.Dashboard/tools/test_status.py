"""Run with: python3 -m unittest discover AStarDev.Dashboard/tools"""
import datetime as dt
import getpass
import tempfile
import unittest
from pathlib import Path

import status


def at(text):
    return int(dt.datetime.fromisoformat(text).timestamp())


def entry(kind, text, command="/x/backup.sh"):
    return {"MESSAGE": f"({getpass.getuser()}) {kind} ({command})", "__REALTIME_TIMESTAMP": str(at(text) * 1_000_000)}


class CronDue(unittest.TestCase):
    def test_finds_the_previous_and_next_time(self):
        now = at("2026-12-27 16:30")  # a Sunday
        for expression, previous, following in [
            ("0 2 * * *", "2026-12-27 02:00", "2026-12-28 02:00"),
            ("0 20 * * *", "2026-12-26 20:00", "2026-12-27 20:00"),
            ("*/20 * * * *", "2026-12-27 16:20", "2026-12-27 16:40"),
            ("0 9 * * 1-5", "2026-12-25 09:00", "2026-12-28 09:00"),
            ("0 9 * * 7", "2026-12-27 09:00", "2027-01-03 09:00"),
            ("30 6 1 * 5", "2026-12-25 06:30", "2027-01-01 06:30"),
            ("@monthly", "2026-12-01 00:00", "2027-01-01 00:00"),
        ]:
            with self.subTest(expression):
                self.assertEqual(status.cron_due(expression, now), at(previous))
                self.assertEqual(status.cron_due(expression, now, forward=True), at(following))


class CronJob(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        original, status.RESULTS = status.RESULTS, Path(folder.name)
        self.addCleanup(setattr, status, "RESULTS", original)
        self.now = at("2026-12-27 16:30")

    def state(self, *entries, line="0 2 * * * /x/backup.sh"):
        return status.cron_job(line, self.now, list(entries))["state"]

    def result(self, code, *errors):
        text = [str(at("2026-12-27 02:00")), str(at("2026-12-27 02:03")), str(code), *errors]
        (status.RESULTS / "backup.status").write_text("\n".join(text))

    def test_uses_the_recorded_result(self):
        self.result(0)
        self.assertEqual(self.state(entry("CMD", "2026-12-27 02:00")), "ok")
        self.result(1, "line 60: exit 23")
        job = status.cron_job("0 2 * * * /x/backup.sh", self.now, [entry("CMD", "2026-12-27 02:00")])
        self.assertEqual((job["state"], job["log"]), ("failed", ["line 60: exit 23"]))

    def test_is_unknown_when_it_ran_without_recording_a_result(self):
        self.assertEqual(self.state(entry("CMD", "2026-12-27 02:00"), entry("CMDEND", "2026-12-27 02:03")), "unknown")

    def test_is_running_until_cron_logs_the_end(self):
        self.now = at("2026-12-27 02:01")
        self.assertEqual(self.state(entry("CMD", "2026-12-27 02:00")), "running")

    def test_is_missed_when_the_last_due_time_passed(self):
        self.assertEqual(self.state(entry("CMD", "2026-12-26 02:00"), entry("CMDEND", "2026-12-26 02:03")), "missed")

    def test_ignores_comments_and_settings(self):
        for line in ("# 0 2 * * * /x/backup.sh", "MAILTO=me", ""):
            self.assertIsNone(status.cron_job(line, self.now, []))

    def test_does_not_guess_a_schedule_it_cannot_read(self):
        self.assertEqual(self.state(line="0 2 * * MON /x/backup.sh"), "waiting")


if __name__ == "__main__":
    unittest.main()
