"""Offline tests. Run with python -B -m unittest discover -s tools."""

import io
import json
import os
import subprocess
import sys
import tempfile
import unittest
import xml.etree.ElementTree as ET
from datetime import date, datetime, timezone
from pathlib import Path
from unittest.mock import patch

from downloads import releases, snapshot, totals

SCRIPT = Path(__file__).resolve().with_name("downloads.py")
DATA = [
    {"prerelease": True, "assets": [
        {"name": "main.js", "download_count": 5, "id": 11},
        {"name": "foliolark-papers-0.1.0-desktop.zip", "download_count": 2},
        {"name": "foliolark-papers-0.1.0-source.zip", "download_count": 51},
        {"name": "manifest.json", "download_count": 306}
    ]},
    {"assets": [{"name": "main.js", "download_count": 7, "id": 12}]},
    {"draft": True, "assets": [{"name": "main.js", "download_count": 99}]},
]


class SnapshotTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.addCleanup(os.chdir, os.getcwd())
        os.chdir(temp.name)
        self.history = Path("stats/downloads.csv")
        self.figure = Path("images/downloads.svg")

    def test_counters_and_paging(self):
        self.assertEqual(totals(DATA + [DATA[1]]), (12, 2))
        replies = [io.BytesIO(json.dumps([DATA[1]] * 100).encode()),
                   io.BytesIO(json.dumps(DATA).encode())]
        with patch("downloads.urlopen", side_effect=replies) as request:
            self.assertEqual(totals(releases()), (12, 2))
            self.assertEqual(request.call_count, 2)
            self.assertTrue(request.call_args.args[0].full_url.endswith("&page=2"))

    def test_rename_preserves_desktop_downloads(self):
        current = {"assets": [
            {"name": "main.js", "download_count": 3, "id": 13},
            {"name": "boann-0.2.0-desktop.zip", "download_count": 4, "id": 14},
            {"name": "boann-0.2.0-source.zip", "download_count": 21},
            {"name": "other-0.2.0-desktop.zip", "download_count": 7},
        ]}
        snapshot(DATA + [current], date(2026, 1, 4))
        self.assertEqual(self.history.read_text().splitlines()[-1], "2026-01-04,15,6")
        self.assertEqual(ET.parse(self.figure).findtext("{*}title"), "Boann download history")

    def test_snapshots_are_observations(self):
        first = date(2026, 1, 2)
        snapshot(DATA, first)
        one = self.figure.read_text(encoding="utf-8")
        ET.fromstring(one)
        self.assertNotIn("<polyline", one)
        self.assertIn("First snapshot", one)
        snapshot(DATA[1:], first)
        snapshot(DATA, date(2026, 1, 5))
        self.assertEqual(self.history.read_text().splitlines()[1:],
                         ["2026-01-02,7,0", "2026-01-05,12,2"])
        two = self.figure.read_text(encoding="utf-8")
        ET.fromstring(two)
        self.assertEqual(two.count("<polyline"), 2)
        self.assertNotIn("First snapshot", two)

    def test_failure_preserves_previous_data(self):
        snapshot(DATA, date(2026, 1, 1))
        original = self.history.read_bytes()
        for bad in ([], {}, [{"assets": [{"name": "main.js", "download_count": -1}]}]):
            with self.assertRaises(ValueError):
                snapshot(bad, date(2026, 1, 2))
            self.assertEqual(self.history.read_bytes(), original)

    def test_offline_cli(self):
        fixture = Path("release.json")
        fixture.write_text(json.dumps(DATA), encoding="utf-8-sig")
        subprocess.run([sys.executable, "-B", str(SCRIPT), "--input", str(fixture)], check=True)
        self.assertIn(str(datetime.now(timezone.utc).date()), self.history.read_text())
        ET.parse(self.figure)


if __name__ == "__main__":
    unittest.main()
