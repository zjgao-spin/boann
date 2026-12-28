#!/usr/bin/env python3
"""Snapshot public release file counters and render two separate download series."""

import argparse
import csv
import json
import math
import re
from datetime import date, datetime, timezone
from pathlib import Path
from urllib.request import Request, urlopen

API = "https://api.github.com/repos/zjgao-spin/foliolark-papers/releases"
FIELDS = ("date_utc", "main_js", "desktop_zip")
# Include the original release assets so the rename preserves the cumulative count.
ARCHIVE = re.compile(r"(?:foliolark-papers|boann)-[0-9][0-9A-Za-z.+_-]*-desktop\.zip")
NAVY, MUTED = "#182f46", "#526575"


def releases():
    """Fetch public releases including prereleases, without any login or telemetry."""
    result = []
    page = 1
    while True:
        request = Request(
            f"{API}?per_page=100&page={page}",
            headers={"Accept": "application/vnd.github+json", "User-Agent": "Boann-stats"},
        )
        with urlopen(request, timeout=30) as response:
            batch = json.load(response)
        if not isinstance(batch, list):
            raise ValueError("Invalid GitHub releases response")
        result.extend(batch)
        if len(batch) < 100:
            return result
        page += 1


def totals(data):
    """Count only the two files of interest. Never add these series together."""
    if not isinstance(data, list):
        raise ValueError("Expected a JSON array of releases")
    counts = [0, 0]
    seen = set()
    found = False
    for release in data:
        if release.get("draft"):
            continue
        for asset in release["assets"]:
            name = asset["name"]
            if name != "main.js" and not ARCHIVE.fullmatch(name):
                continue
            if asset.get("state", "uploaded") != "uploaded":
                continue
            key = asset.get("id")
            if key is not None and key in seen:
                continue
            count = asset["download_count"]
            if type(count) is not int or count < 0:
                raise ValueError(f"Invalid download count for {name}")
            counts[0 if name == "main.js" else 1] += count
            if key is not None:
                seen.add(key)
            found = True
    if not found:
        raise ValueError("No matching release files. Leaving existing statistics intact.")
    return tuple(counts)


def chart(rows):
    days = sorted(rows)
    first, last = days[0], days[-1]
    span = (last - first).days
    maximum = max(1, max(max(pair) for pair in rows.values()))
    unit = 10 ** math.floor(math.log10(maximum))
    top = next(n * unit for n in (1, 2, 3, 4, 5, 6, 8, 10) if n * unit >= maximum)
    main, desktop = rows[last]
    description = (
        f"GitHub downloads on record as of {last} UTC. "
        f"main.js {main:,}. Desktop ZIP {desktop:,}. "
        "Counts include updates, automated checks and repeat downloads."
    )
    parts = [
        '<svg xmlns="http://www.w3.org/2000/svg" width="1040" height="430" '
        'viewBox="0 0 1040 430" role="img" aria-labelledby="heading description">',
        '<title id="heading">Boann download history</title>',
        f'<desc id="description">{description}</desc>',
        '<rect width="1040" height="430" fill="#faf8f1" rx="18"/>',
        '<g font-family="Segoe UI,Arial,sans-serif">',
    ]

    def label(x, y, value, size=16, color=MUTED, weight=400, align="start", face=""):
        parts.append(
            f'<text x="{x}" y="{y}" font-size="{size}" font-weight="{weight}" '
            f'fill="{color}" text-anchor="{align}" {face}>{value}</text>'
        )

    label(36, 50, "Release downloads", 32, NAVY, 500, face='font-family="Georgia,serif"')
    label(1004, 47, f"GitHub  /  {last} UTC", 17, align="end")
    for column, (name, ink) in enumerate((("Plugin file · main.js", "#13796e"),
                                         ("Desktop ZIP", "#ad6c13"))):
        x = 36 + 496 * column
        parts.append(f'<rect x="{x}" y="78" width="472" height="267" rx="14" '
                     'fill="#fffefa" stroke="#e3dfd4"/>')
        label(x + 24, 114, name, 19, ink, 600)
        label(x + 24, 161, f"{rows[last][column]:,}", 39, NAVY, 600)
        left = x + max(58, 25 + 9 * len(f"{top:,}"))
        right = x + 440
        for y, value in ((192, top), (290, 0)):
            label(left - 12, y + 5, f"{value:,}", 15, align="end")
            parts.append(f'<path d="M{left} {y}H{right}" stroke="#dddcd3"/>')
        points = []
        for day in days:
            fraction = (day - first).days / span if span else 0.5
            px = left + fraction * (right - left)
            py = 290 - 98 * rows[day][column] / top
            points.append(f"{px:.2f},{py:.2f}")
        if span:
            parts.append(f'<polyline points="{" ".join(points)}" fill="none" '
                         f'stroke="{ink}" stroke-width="3" stroke-linejoin="round"/>')
            label(left, 323, first, 15)
            label(right, 323, last, 15, align="end")
        else:
            label((left + right) / 2, 323, last, 15, align="middle")
        parts.append(f'<circle cx="{px:.2f}" cy="{py:.2f}" r="10" fill="{ink}" opacity=".14"/>')
        parts.append(f'<circle cx="{px:.2f}" cy="{py:.2f}" r="5" fill="{ink}"/>')
    caption = (f"Cumulative counts across releases · {len(days):,} daily snapshots"
               if span else "First snapshot · Trend lines appear after the next UTC day is recorded.")
    label(36, 379, caption, 18, NAVY, 600)
    label(36, 407, "File requests include updates, repeat downloads and automated checks. One person can download more than once.")
    parts.append("</g></svg>")
    return "\n".join(parts) + "\n"


def snapshot(data, day):
    counts = totals(data)
    history = Path("stats/downloads.csv")
    image = Path("images/downloads.svg")
    rows = {}
    if history.exists():
        with history.open(encoding="utf-8", newline="") as source:
            reader = csv.reader(source)
            if tuple(next(reader, ())) != FIELDS:
                raise ValueError("Unrecognized history header")
            for when, main, desktop in reader:
                key = date.fromisoformat(when)
                if key in rows or min(int(main), int(desktop)) < 0 or key > day:
                    raise ValueError(f"Invalid history row for {key}")
                rows[key] = (int(main), int(desktop))
    rows[day] = counts
    drawing = chart(rows)
    history.parent.mkdir(parents=True, exist_ok=True)
    image.parent.mkdir(parents=True, exist_ok=True)
    with history.open("w", encoding="utf-8", newline="") as dest:
        writer = csv.writer(dest, lineterminator="\n")
        writer.writerow(FIELDS)
        for key in sorted(rows):
            writer.writerow((key, *rows[key]))
    image.write_text(drawing, encoding="utf-8")
    print(f"{day} UTC · main.js {counts[0]} · desktop ZIP {counts[1]}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--input", type=Path, help="Local JSON array of GitHub releases")
    args = parser.parse_args()
    payload = json.loads(args.input.read_text(encoding="utf-8-sig")) if args.input else releases()
    snapshot(payload, datetime.now(timezone.utc).date())
