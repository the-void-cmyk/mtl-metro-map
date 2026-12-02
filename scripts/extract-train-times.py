#!/usr/bin/env python3
"""
Build data/train-times.json: the first and last departure of every train line,
per direction, at every station in data/stations.json, for an ordinary
weekday, Saturday and Sunday, read from the operators' GTFS schedule feeds.

Run it from the repository root with the three feed archives as arguments:

    python3 -I scripts/extract-train-times.py \\
        --stm  /path/to/GTFS_STM.zip \\
        --exo  /path/to/exo-trains/google_transit.zip \\
        --rem  /path/to/rem/gtfs.zip

Where the archives come from (download them yourself, then pass the paths):
    STM metro   https://www.stm.info/a-propos/documents-donnees/donnees-ouvertes
                ("GTFS planifiés")
    exo trains  https://exo.quebec/fr/a-propos/donnees-ouvertes
                ("Lignes de train 11 a 15")
    REM         https://donnees.artm.quebec/catalogue/dataset/offres-de-service-planifie-du-reseau-express-metropolitain
                ("Offre de service la plus recente")

Optional arguments:
    --week YYYY-MM-DD        Monday of the week whose times are published.
    --check-week YYYY-MM-DD  Monday of a second week, compared with the first.
    --out PATH               Output file (default data/train-times.json).
    --today YYYY-MM-DD       Date written into the freshness stamp.

Without --week, the script picks the first ordinary week (no calendar
exception in any of the three feeds on any of its seven days) that starts on
or after the coming Monday, and the next ordinary week after it as the check
week. It prints the dates it used.

The archives are read in place with zipfile and csv. Nothing inside them is
executed or extracted to disk. Run Python with -I so that nothing from the
current directory can shadow the standard library.

Method, in short:
  * A service day is the set of service_ids active on a date, from
    calendar.txt plus the additions and removals in calendar_dates.txt.
  * GTFS writes trips after midnight as 24:35:00 or 25:05:00. Those belong to
    the service day the trip started on, so they are kept as service-day
    times, and the output keeps the same convention ("24:35" means 12:35 a.m.
    at the end of that service day).
  * A departure is a stop_time that is not the trip's last stop and whose
    pickup_type is not 1 (no boarding).
  * Metro and REM, "toward X": X is a branch end, meaning a final stop that no
    other trip of that line and direction runs past. A departure counts toward
    X only if its trip actually reaches X, so a short trip that ends at
    Henri-Bourassa or Bois-Franc is never reported as the last train to
    Montmorency or Deux-Montagnes. STM and REM station pages list first and
    last departures per terminus in the same way; the validation table at the
    end of the run compares the two.
  * exo trains: one row per direction, labelled with every destination served
    from that station in that direction (exo labels its own line pages the
    same way, for example "Lucien-L'Allier / Parc / De la Concorde"). Each
    first and last departure records where that particular train ends.
  * Every row also lists the distinct stop patterns of its trains
    ("patterns"), and where a station's trains follow more than one pattern
    (short trips, express trains that skip stops, REM branches), the times are
    also given per pattern ("groups"). A route page keeps only the patterns
    that serve both ends of a leg, so it never offers a train that skips the
    rider's stop or ends before it.
  * REM times carry seconds. They are truncated to the minute, which matches
    REM's own station pages in most cells and is never later than them.
  * A weekday value is accepted only if Monday to Friday of the week all give
    the same answer; otherwise the script stops with an error.
  * A day with no departure is written as null ("no service that day"). A
    station that cannot be matched to the feed by name is listed under
    "unmatched" and gets no times. Stations with an "opens" year are skipped.

After writing the file, the script prints a validation table against the
verified times on src/app/[locale]/schedule/page.tsx and against a few STM,
REM and exo station pages copied by hand (see STM_PAGES below).
"""

from __future__ import annotations

import argparse
import csv
import datetime as dt
import hashlib
import io
import json
import re
import sys
import unicodedata
import zipfile
from collections import defaultdict
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent
DATA = REPO / "data"

DAY_TYPES = ("weekday", "saturday", "sunday")
WEEKDAY_NAMES = ("monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday")

FEEDS = {
    "stm": {
        "operator": "STM",
        "source": "https://www.stm.info/a-propos/documents-donnees/donnees-ouvertes",
        "network": "metro",
        "mode": "terminus",
    },
    "rem": {
        "operator": "REM",
        "source": "https://donnees.artm.quebec/catalogue/dataset/offres-de-service-planifie-du-reseau-express-metropolitain",
        "network": "rem",
        "mode": "terminus",
    },
    "exo": {
        "operator": "exo",
        "source": "https://exo.quebec/fr/a-propos/donnees-ouvertes",
        "network": "exo",
        "mode": "direction",
    },
}

# GTFS route -> repo line id. Each entry carries a word that must appear in
# the route's long name, so a renumbered route fails loudly instead of being
# attached to the wrong line.
ROUTES = {
    # STM metro, matched on route_id (route_type 1 only).
    "stm": {
        "1": ("green", "Verte"),
        "2": ("orange", "Orange"),
        "4": ("yellow", "Jaune"),
        "5": ("blue", "Bleue"),
    },
    # REM, matched on route_id. The feed splits the line into its branches.
    "rem": {
        "S1": ("rem-a", "Deux-Montagnes"),
        "S2": ("rem-a", "Bois-Franc"),
        "S3": ("rem-a", "Anse"),
    },
    # exo trains, matched on route_short_name.
    "exo": {
        "VH": ("exo1", "Vaudreuil"),
        "SJ": ("exo2", "Saint-J"),
        "SH": ("exo3", "Mont-Saint-Hilaire"),
        "CA": ("exo4", "Candiac"),
        "MA": ("exo5", "Mascouche"),
    },
}

# Repo stations whose name in data/stations.json differs from the operator's
# current name by more than accents, hyphens or a "(REM)" / "(Exo)" suffix.
# Each one is an explicit decision, listed here so it can be reviewed.
ALIASES = {
    # exo calls this station "Gare Pincourt" (stop ids TVA1B / TVA1D, for
    # Terrasse-Vaudreuil); the repo uses the full "Pincourt-Terrasse-Vaudreuil".
    ("exo", "terrasse-vaudreuil"): "Pincourt",
}


# ---------------------------------------------------------------------------
# Reading
# ---------------------------------------------------------------------------

class Feed:
    def __init__(self, key: str, path: Path):
        self.key = key
        self.path = path
        self.zip = zipfile.ZipFile(path)
        self.names = set(self.zip.namelist())

    def rows(self, name: str):
        if name not in self.names:
            return
        with self.zip.open(name) as f:
            yield from csv.DictReader(io.TextIOWrapper(f, encoding="utf-8-sig"))

    def sha256(self) -> str:
        h = hashlib.sha256()
        with open(self.path, "rb") as f:
            for chunk in iter(lambda: f.read(1 << 20), b""):
                h.update(chunk)
        return h.hexdigest()


def parse_date(s: str) -> dt.date:
    return dt.date(int(s[0:4]), int(s[4:6]), int(s[6:8]))


def secs(t: str) -> int:
    h, m, s = (int(x) for x in t.strip().split(":"))
    return h * 3600 + m * 60 + s


def hhmm(seconds: int) -> str:
    # Service-day time, so hours can be 24 or more.
    return f"{seconds // 3600:02d}:{(seconds % 3600) // 60:02d}"


def norm(name: str) -> str:
    s = unicodedata.normalize("NFKD", name)
    s = "".join(c for c in s if not unicodedata.combining(c)).lower()
    s = re.sub(r"[^a-z0-9]+", "-", s).strip("-")
    return re.sub(r"^gare-", "", s)


def clean_feed_name(name: str) -> str:
    s = re.sub(r"\s+", " ", name).strip()
    s = re.sub(r"^station\s+", "", s, flags=re.I)
    if not re.fullmatch(r"gare centrale", s, flags=re.I):
        s = re.sub(r"^gare\s+", "", s, flags=re.I)
    s = re.sub(r"\s*-\s*zone\s+[a-z]$", "", s, flags=re.I)
    s = re.sub(r"\s*-?\s*quai\s+\d+$", "", s, flags=re.I)
    return s.strip()


def repo_match_name(station: dict) -> str:
    return re.sub(r"\s*\((rem|exo)\)\s*$", "", station["name"], flags=re.I)


# ---------------------------------------------------------------------------
# Calendars
# ---------------------------------------------------------------------------

def load_calendar(feed: Feed):
    weekly = {}
    for r in feed.rows("calendar.txt"):
        weekly[r["service_id"]] = (
            {d for d in WEEKDAY_NAMES if r[d] == "1"},
            parse_date(r["start_date"]),
            parse_date(r["end_date"]),
        )
    exceptions = defaultdict(dict)  # date -> service_id -> 1 (added) / 2 (removed)
    for r in feed.rows("calendar_dates.txt"):
        exceptions[parse_date(r["date"])][r["service_id"]] = r["exception_type"]
    return weekly, exceptions


def services_on(day: dt.date, weekly, exceptions) -> set:
    name = WEEKDAY_NAMES[day.weekday()]
    active = {sid for sid, (days, start, end) in weekly.items() if name in days and start <= day <= end}
    for sid, kind in exceptions.get(day, {}).items():
        if kind == "1":
            active.add(sid)
        elif kind == "2":
            active.discard(sid)
    return active


def feed_info(feed: Feed) -> dict:
    for r in feed.rows("feed_info.txt"):
        return r
    return {}


# ---------------------------------------------------------------------------
# Stations
# ---------------------------------------------------------------------------

def load_station_groups(feed: Feed, used_stop_ids: set):
    """Group platform stop_ids into stations. Returns stop_id -> group id and
    group id -> display name."""
    stops = {s["stop_id"]: s for s in feed.rows("stops.txt")}
    group_of = {}
    names = {}
    for sid in used_stop_ids:
        s = stops[sid]
        if feed.key == "exo":
            gid = s.get("stop_code") or s["stop_name"]
            display = clean_feed_name(s["stop_name"])
        else:
            gid = s.get("parent_station") or sid
            parent = stops.get(gid)
            # STM parent rows are upper case without accents, so the display
            # name comes from the platform row. REM parents are spelled well.
            source = s["stop_name"] if feed.key == "stm" or not parent else parent["stop_name"]
            display = clean_feed_name(source)
        group_of[sid] = gid
        if gid in names and names[gid] != display:
            raise SystemExit(f"{feed.key}: station {gid} has two names, {names[gid]!r} and {display!r}")
        names[gid] = display
    seen = {}
    for gid, display in names.items():
        k = norm(display)
        if k in seen and seen[k] != gid:
            raise SystemExit(f"{feed.key}: two stations normalise to {k!r}: {seen[k]} and {gid}")
        seen[k] = gid
    return group_of, names


def match_stations(feed_key: str, network: str, stations: list, names: dict):
    """Explicit repo station id -> feed group id mapping, by name only."""
    by_norm = {norm(n): gid for gid, n in names.items()}
    mapping, unmatched, skipped = {}, [], []
    for st in stations:
        if st["network"] != network:
            continue
        if st.get("opens"):
            skipped.append(st["id"])
            continue
        alias = ALIASES.get((feed_key, st["id"]))
        key = norm(alias if alias else repo_match_name(st))
        gid = by_norm.get(key)
        if gid is None:
            unmatched.append(st["id"])
        else:
            mapping[st["id"]] = gid
    used = set(mapping.values())
    dupes = [gid for gid in used if list(mapping.values()).count(gid) > 1]
    if dupes:
        raise SystemExit(f"{feed_key}: several repo stations map to the same feed station: {dupes}")
    feed_only = sorted(names[g] for g in names if g not in used)
    return mapping, unmatched, skipped, feed_only


# ---------------------------------------------------------------------------
# Trips
# ---------------------------------------------------------------------------

def load_trips(feed: Feed):
    routes = {}
    for r in feed.rows("routes.txt"):
        if feed.key == "stm" and r["route_type"] != "1":
            continue
        code = r["route_short_name"] if feed.key == "exo" else r["route_id"]
        entry = ROUTES[feed.key].get(code)
        if entry is None:
            raise SystemExit(f"{feed.key}: route {code!r} ({r['route_long_name']}) is not in ROUTES; review the mapping")
        line, word = entry
        if word.lower() not in r["route_long_name"].lower():
            raise SystemExit(f"{feed.key}: route {code!r} is {r['route_long_name']!r}, expected it to mention {word!r}")
        routes[r["route_id"]] = line
    trips = {}
    for t in feed.rows("trips.txt"):
        if t["route_id"] in routes:
            trips[t["trip_id"]] = {
                "line": routes[t["route_id"]],
                "service": t["service_id"],
                "dir": t.get("direction_id", "") or "0",
                "stops": [],
            }
    for st in feed.rows("stop_times.txt"):
        trip = trips.get(st["trip_id"])
        if trip is None:
            continue
        trip["stops"].append((
            int(st["stop_sequence"]),
            st["stop_id"],
            secs(st["departure_time"] or st["arrival_time"]),
            (st.get("pickup_type") or "0") != "1",
        ))
    used = set()
    for trip in trips.values():
        trip["stops"].sort()
        used.update(s[1] for s in trip["stops"])
    return trips, used


# ---------------------------------------------------------------------------
# Extraction
# ---------------------------------------------------------------------------

def merge_sequences(seqs):
    """Ordered union of several stop sequences of one direction."""
    merged = []
    for seq in sorted(seqs, key=len, reverse=True):
        for i, g in enumerate(seq):
            if g in merged:
                continue
            prev = next((seq[j] for j in range(i - 1, -1, -1) if seq[j] in merged), None)
            merged.insert(merged.index(prev) + 1 if prev is not None else 0, g)
    return merged


def extract_day(trips, group_of, active, mode):
    """For one service day: {(group, row_key): cell} for the whole row,
    {(group, row_key, stop_pattern): cell} split by the trains' stop pattern,
    and the row definitions. A cell is {"first": (s, dest), "last": (s, dest), "n": int}."""
    running = [t for t in trips.values() if t["service"] in active and len(t["stops"]) > 1]
    by_line_dir = defaultdict(list)
    for t in running:
        t["groups"] = [group_of[s[1]] for s in t["stops"]]
        by_line_dir[(t["line"], t["dir"])].append(t)

    def blank():
        return {"first": None, "last": None, "n": 0}

    def add(c, dep, dest):
        if c["first"] is None or dep < c["first"][0]:
            c["first"] = (dep, dest)
        if c["last"] is None or dep > c["last"][0]:
            c["last"] = (dep, dest)
        c["n"] += 1

    cells = defaultdict(blank)
    pcells = defaultdict(blank)
    rows = {}
    for (line, d), ts in by_line_dir.items():
        if mode == "terminus":
            passed = {g for t in ts for g in t["groups"][:-1]}
            ends = {t["groups"][-1] for t in ts} - passed
            targets = [(f"{line}:{d}:{end}", end) for end in sorted(ends)]
        else:
            targets = [(f"{line}:{d}", None)]
        for key, end in targets:
            seqs = set()
            for t in ts:
                if end is not None and end not in t["groups"]:
                    continue
                pattern = tuple(t["groups"])
                seqs.add(pattern)
                for i, (seq, sid, dep, pickup) in enumerate(t["stops"][:-1]):
                    g = t["groups"][i]
                    if not pickup:
                        continue
                    if end is not None and end not in t["groups"][i + 1:]:
                        continue
                    add(cells[(g, key)], dep, t["groups"][-1])
                    add(pcells[(g, key, pattern)], dep, t["groups"][-1])
            rows[key] = {"line": line, "dir": d, "end": end, "seqs": seqs}
    return cells, pcells, rows


def week_dates(monday: dt.date):
    return {
        "weekday": [monday + dt.timedelta(days=i) for i in range(5)],
        "saturday": [monday + dt.timedelta(days=5)],
        "sunday": [monday + dt.timedelta(days=6)],
    }


def extract_week(feed_data, monday):
    """Returns per feed: day_type -> (cells, rows), checking Monday to Friday agree."""
    out = {}
    problems = []
    for key, fd in feed_data.items():
        per_type = {}
        for day_type, dates in week_dates(monday).items():
            results = []
            for day in dates:
                active = services_on(day, fd["weekly"], fd["exceptions"])
                results.append((day, *extract_day(fd["trips"], fd["group_of"], active, FEEDS[key]["mode"])))
            day0, cells0, pcells0, rows0 = results[0]
            for day, cells, pcells, rows in results[1:]:
                for x0, x in ((cells0, cells), (pcells0, pcells)):
                    a = {k: (v["first"], v["last"], v["n"]) for k, v in x0.items()}
                    b = {k: (v["first"], v["last"], v["n"]) for k, v in x.items()}
                    if a != b:
                        diff = sorted(set(a) ^ set(b) | {k for k in set(a) & set(b) if a[k] != b[k]}, key=str)
                        problems.append(f"{key}: {day0} and {day} differ for {len(diff)} station rows, e.g. {diff[:3]}")
            per_type[day_type] = (cells0, rows0, pcells0)
        out[key] = per_type
    return out, problems


def ordinary_week(feeds_data, monday):
    for fd in feeds_data.values():
        for i in range(7):
            day = monday + dt.timedelta(days=i)
            if day < fd["valid_from"] or day > fd["valid_until"] or day in fd["exceptions"]:
                return False
    return True


def pick_weeks(feeds_data, today, week_arg, check_arg):
    if week_arg:
        week = dt.date.fromisoformat(week_arg)
    else:
        week = today + dt.timedelta(days=(7 - today.weekday()) % 7 or 7)
        while not ordinary_week(feeds_data, week):
            week += dt.timedelta(days=7)
            if week > max(fd["valid_until"] for fd in feeds_data.values()):
                raise SystemExit("no ordinary week found inside the feeds' validity")
    if check_arg:
        check = dt.date.fromisoformat(check_arg)
    else:
        check = week + dt.timedelta(days=7)
        while not ordinary_week(feeds_data, check):
            check += dt.timedelta(days=7)
            if check > max(fd["valid_until"] for fd in feeds_data.values()):
                raise SystemExit("no second ordinary week found inside the feeds' validity")
    for w in (week, check):
        if w.weekday() != 0:
            raise SystemExit(f"{w} is not a Monday")
        if not ordinary_week(feeds_data, w):
            raise SystemExit(f"the week of {w} has a calendar exception or falls outside a feed's validity")
    return week, check


# ---------------------------------------------------------------------------
# Validation against published operator times
# ---------------------------------------------------------------------------

SCHEDULE_PAGE = REPO / "src" / "app" / "[locale]" / "schedule" / "page.tsx"

# First and last passages copied by hand from STM station pages on
# 2026-11-28, used only to check this script. Values are "first/last" per day.
STM_PAGES_CHECKED = "2026-11-28"
STM_PAGES = {
    "lionel-groulx": {
        ("green", "Angrignon"): ("05:55/01:06", "05:55/01:37", "05:55/01:07"),
        ("green", "Honoré-Beaugrand"): ("05:40/00:45", "05:40/01:15", "05:40/00:45"),
        ("orange", "Côte-Vertu"): ("05:53/01:06", "05:54/01:36", "05:54/01:07"),
        ("orange", "Montmorency"): ("05:45/00:45", "05:46/01:15", "05:45/00:46"),
    },
    "henri-bourassa": {
        ("orange", "Côte-Vertu"): ("05:29/00:38", "05:29/01:08", "05:29/00:38"),
        ("orange", "Montmorency"): ("06:09/01:12", "05:49/01:43", "05:49/01:13"),
    },
    "jean-talon": {
        ("orange", "Côte-Vertu"): ("05:36/00:45", "05:37/01:16", "05:37/00:46"),
        ("orange", "Montmorency"): ("06:02/01:06", "06:03/01:36", "06:03/01:06"),
        ("blue", "Saint-Michel"): ("05:40/00:56", "05:40/01:26", "05:40/00:55"),
        ("blue", "Snowdon"): ("05:34/00:48", "05:33/01:19", "05:33/00:48"),
    },
    "jean-drapeau": {
        ("yellow", "Berri-UQAM"): ("05:32/01:02", "05:32/01:32", "05:32/01:02"),
        ("yellow", "Longueuil-Université de Sherbrooke"): ("05:33/01:03", "05:33/01:33", "05:33/01:03"),
    },
}

# Same idea for the REM station pages (rem.info/en/travelling/stations/...)
# and an exo stop page (exo.quebec/fr/horaire-train/arret/...), copied by hand
# on 2026-11-28. The REM feed carries seconds; rem.info's station pages agree
# with truncating them in most cells, so that is what this script does.
REM_PAGES = {
    "gare-centrale-rem": {
        ("rem-a", "Deux-Montagnes"): ("05:56/01:10", "05:48/01:40", "05:48/01:10"),
        ("rem-a", "Anse-à-l'Orme"): ("05:48/00:55", "05:56/01:25", "05:56/00:55"),
        ("rem-a", "Brossard"): ("05:37/01:14", "05:37/01:44", "05:37/01:14"),
    },
    "anse-a-l-orme": {
        ("rem-a", "Brossard"): ("05:36/00:34", "05:36/01:03", "05:36/00:33"),
    },
}
EXO_PAGES = {
    "sainte-therese": {
        ("exo2", "Lucien-L'Allier"): ("05:38/22:00", "08:16/20:06", "08:16/20:06"),
    },
    # exo.quebec/fr/horaire-train/arret/9074-gare-ahuntsic, read 2026-12-02:
    # weekdays only, 06:31 to 21:09 toward Côte-de-Liesse.
    "ahuntsic": {
        ("exo5", "Côte-de-Liesse"): ("06:31/21:09", None, None),
    },
}


def service_time(clock: str) -> str:
    """Published "00:35" -> service-day "24:35" (before 4:00 is the night end
    of the previous service day, as on the schedule page)."""
    h, m = (int(x) for x in clock.split(":"))
    return f"{h + 24 if h < 4 else h:02d}:{m:02d}"


def parse_schedule_page():
    """The verified tables in the schedule page: metro termini, the Berri-UQAM
    last Green and Orange trains, and the REM termini."""
    if not SCHEDULE_PAGE.exists():
        return None
    src = SCHEDULE_PAGE.read_text(encoding="utf-8")

    def day_times(expr):
        m = re.fullmatch(r'everyDay\("(\d\d:\d\d)"\)', expr.strip())
        if m:
            return {d: m.group(1) for d in DAY_TYPES}
        return {d: re.search(rf'{d}:\s*"(\d\d:\d\d)"', expr).group(1) for d in DAY_TYPES}

    dep = re.compile(
        r'\{\s*(?:fromId:\s*"(?P<fromId>[^"]+)",\s*)?from:\s*"(?P<from>[^"]+)",\s*to:\s*"(?P<to>[^"]+)",\s*'
        r'first:\s*(?P<first>everyDay\("[^"]+"\)|\{[^}]*\}),\s*last:\s*(?P<last>everyDay\("[^"]+"\)|\{[^}]*\})\s*\}'
    )

    def block(start, end):
        a, b = src.index(start), src.index(end)
        return [
            {"fromId": m["fromId"], "from": m["from"], "to": m["to"], "first": day_times(m["first"]), "last": day_times(m["last"])}
            for m in dep.finditer(src[a:b])
        ]

    berri = re.search(r"const BERRI_LAST_GREEN_ORANGE[^=]*=\s*(\{[^}]*\})", src)
    return {
        "metro": block("const METRO", "const BERRI_LAST_GREEN_ORANGE"),
        "berri": day_times(berri.group(1)) if berri else None,
        "rem": block("const REM_DEPARTURES", "const REM_FREQUENCY"),
    }


def validate(all_rows, feeds_data):
    lines = []

    def rows_for(feed_key, station_name=None, repo_id=None):
        fd = feeds_data[feed_key]
        gid = fd["mapping"].get(repo_id) if repo_id else {norm(n): g for g, n in fd["names"].items()}.get(norm(station_name))
        return all_rows.get((feed_key, gid), []) if gid else None

    def find(rows, toward, line=None):
        for r in rows or []:
            if line and r["line"] != line:
                continue
            if any(norm(t["name"]) == norm(toward) for t in r["toward"]):
                return r
        return None

    def minutes(t):
        h, m = (int(x) for x in t.split(":"))
        return h * 60 + m

    def compare(source, station, line, toward, row, ref_first, ref_last, only=None):
        for d in (only if only is not None else DAY_TYPES):
            got = row["days"][d] if row else None
            gf = got["first"] if got else "none"
            gl = got["last"] if got else "none"
            rf = service_time(ref_first[d]) if ref_first else None
            rl = service_time(ref_last[d]) if ref_last else None
            ok = (rf is None or rf == gf) and (rl is None or rl == gl)
            note = []
            for label, ref, feed in (("first", rf, gf), ("last", rl, gl)):
                if ref and feed != "none" and ref != feed:
                    delta = minutes(feed) - minutes(ref)
                    note.append(f"{label}: feed {abs(delta)} min {'earlier' if delta < 0 else 'later'}")
            lines.append((source, station, line, toward, d, rf or "", gf if rf else "", rl or "", gl if rl else "",
                          "ok" if ok else "MISMATCH", "; ".join(note)))

    page = parse_schedule_page()
    if page is None:
        print("validation: schedule page not found, skipped")
    else:
        for dep in page["metro"]:
            rows = rows_for("stm", repo_id=dep["fromId"])
            compare("schedule page", dep["from"], "", dep["to"], find(rows, dep["to"]), dep["first"], dep["last"])
        if page["berri"]:
            rows = rows_for("stm", repo_id="berri-uqam")
            for line, toward in (("green", "Angrignon"), ("green", "Honoré-Beaugrand"), ("orange", "Côte-Vertu"), ("orange", "Montmorency")):
                compare("schedule page", "Berri-UQAM", line, toward, find(rows, toward, line), None, page["berri"])
        for dep in page["rem"]:
            rows = rows_for("rem", station_name=dep["from"])
            compare("schedule page", dep["from"], "rem", dep["to"], find(rows, dep["to"]), dep["first"], dep["last"])
    for feed_key, source, pages in (("stm", "stm.info station page", STM_PAGES),
                                    ("rem", "rem.info station page", REM_PAGES),
                                    ("exo", "exo.quebec stop page", EXO_PAGES)):
        for rid, ref in pages.items():
            rows = rows_for(feed_key, repo_id=rid)
            for (line, toward), per_day in ref.items():
                row = find(rows, toward, line)
                for d, v in zip(DAY_TYPES, per_day):
                    if v is None:  # the operator's page shows no train that day
                        got = row["days"][d] if row else None
                        lines.append((source, rid, line, toward, d, "none", "none" if not got else got["first"],
                                      "none", "none" if not got else got["last"], "ok" if not got else "MISMATCH", ""))
                first = {d: v.split("/")[0] for d, v in zip(DAY_TYPES, per_day) if v}
                last = {d: v.split("/")[1] for d, v in zip(DAY_TYPES, per_day) if v}
                compare(source, rid, line, toward, row, first, last, only=list(first))

    print("\nvalidation (times in service-day form: 24:35 is 12:35 a.m.)")
    print("| Source | From | Line | Toward | Day | Published first | Feed first | Published last | Feed last | Result | Difference |")
    print("|---|---|---|---|---|---|---|---|---|---|---|")
    for row in lines:
        print("| " + " | ".join(row) + " |")
    bad = [r for r in lines if r[9] != "ok"]
    print(f"validation: {len(lines) - len(bad)} of {len(lines)} rows match, {len(bad)} mismatch")
    return bad


def dump(doc: dict) -> str:
    """JSON with one station row or one pattern per line, so a re-run shows
    up in a diff as the rows that actually changed."""
    def one(v):
        return json.dumps(v, ensure_ascii=False, separators=(",", ":"))

    out = ["{"]
    out.append(f' "$comment": {one(doc["$comment"])},')
    out.append(' "generated": ' + json.dumps(doc["generated"], ensure_ascii=False, indent=1).replace("\n", "\n ") + ",")
    out.append(f' "unmatched": {one(doc["unmatched"])},')
    out.append(' "stations": {')
    items = list(doc["stations"].items())
    for i, (sid, rows) in enumerate(items):
        out.append(f"  {one(sid)}: [")
        out.append(",\n".join(f"   {one(r)}" for r in rows))
        out.append("  ]" + ("," if i < len(items) - 1 else ""))
    out.append(" },")
    out.append(' "patterns": {')
    pats = list(doc["patterns"].items())
    out.append(",\n".join(f"  {one(k)}: {one(v)}" for k, v in pats))
    out.append(" }")
    out.append("}")
    return "\n".join(out) + "\n"


# ---------------------------------------------------------------------------
# Main
# ---------------------------------------------------------------------------

def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--stm", required=True, type=Path)
    ap.add_argument("--exo", required=True, type=Path)
    ap.add_argument("--rem", required=True, type=Path)
    ap.add_argument("--week")
    ap.add_argument("--check-week")
    ap.add_argument("--today")
    ap.add_argument("--out", type=Path, default=DATA / "train-times.json")
    args = ap.parse_args()

    today = dt.date.fromisoformat(args.today) if args.today else dt.date.today()
    stations = json.loads((DATA / "stations.json").read_text(encoding="utf-8"))
    station_by_id = {s["id"]: s for s in stations}

    feeds_data = {}
    report = {"unmatched": {}, "notInService": [], "feedOnly": {}, "aliases": {}}
    for key in ("stm", "rem", "exo"):
        feed = Feed(key, getattr(args, key))
        info = feed_info(feed)
        weekly, exceptions = load_calendar(feed)
        trips, used = load_trips(feed)
        group_of, names = load_station_groups(feed, used)
        mapping, unmatched, skipped, feed_only = match_stations(key, FEEDS[key]["network"], stations, names)
        feeds_data[key] = {
            "feed": feed, "info": info, "weekly": weekly, "exceptions": exceptions,
            "trips": trips, "group_of": group_of, "names": names, "mapping": mapping,
            "repo_of": {g: rid for rid, g in mapping.items()},
            "valid_from": parse_date(info["feed_start_date"]),
            "valid_until": parse_date(info["feed_end_date"]),
        }
        report["unmatched"][key] = unmatched
        report["notInService"] += skipped
        report["feedOnly"][key] = feed_only
        report["aliases"].update({rid: names[mapping[rid]] for (k, rid) in ALIASES if k == key and rid in mapping})
        print(f"[{key}] {info.get('feed_publisher_name')} version {info.get('feed_version', '(none)')}, "
              f"valid {info['feed_start_date']} to {info['feed_end_date']}, {len(trips)} trips, "
              f"{len(mapping)} stations matched")

    week, check = pick_weeks(feeds_data, today, args.week, args.check_week)
    print(f"published week: {week} to {week + dt.timedelta(days=6)}; check week: {check} to {check + dt.timedelta(days=6)}")

    primary, problems = extract_week(feeds_data, week)
    secondary, problems2 = extract_week(feeds_data, check)
    if problems or problems2:
        for p in problems + problems2:
            print("UNSTABLE WEEKDAY:", p, file=sys.stderr)
        raise SystemExit("Monday to Friday do not agree; pick other weeks with --week / --check-week")

    def build(result):
        """Rows for every station in each feed, keyed by (feed, group id), and
        for every row the distinct stop patterns of its trains."""
        by_group = {}
        patterns = {}
        for key, per_type in result.items():
            fd = feeds_data[key]
            repo_of, names = fd["repo_of"], fd["names"]
            row_defs = {}
            for day_type in DAY_TYPES:
                row_defs.update(per_type[day_type][1])

            def public_key(rd):
                # "green:0:honore-beaugrand" for a terminus row, "exo1:0" for an
                # exo direction row. The end uses the repo id when there is one.
                if rd["end"] is None:
                    return f"{rd['line']}:{rd['dir']}"
                return f"{rd['line']}:{rd['dir']}:{repo_of.get(rd['end']) or norm(names[rd['end']])}"

            def cell_out(c, with_ends):
                out = {"first": hhmm(c["first"][0]), "last": hhmm(c["last"][0]), "n": c["n"]}
                if with_ends:
                    out["firstTo"] = names[c["first"][1]]
                    out["lastTo"] = names[c["last"][1]]
                return out

            def merge_cells(cs):
                m = {"first": None, "last": None, "n": 0}
                for c in cs:
                    if m["first"] is None or c["first"][0] < m["first"][0]:
                        m["first"] = c["first"]
                    if m["last"] is None or c["last"][0] > m["last"][0]:
                        m["last"] = c["last"]
                    m["n"] += c["n"]
                return m

            for rk, rd in sorted(row_defs.items()):
                # Stop patterns in repo ids. Two feed patterns that differ only
                # in stations the repo does not have become one pattern.
                feed_seqs = set()
                for day_type in DAY_TYPES:
                    r = per_type[day_type][1].get(rk)
                    if r:
                        feed_seqs |= r["seqs"]
                as_repo = {fs: tuple(repo_of[g] for g in fs if g in repo_of) for fs in feed_seqs}
                ordered = sorted(set(as_repo.values()))
                rd["repo_seq_index"] = {fs: ordered.index(rs) for fs, rs in as_repo.items()}
                rd["all_seqs"] = feed_seqs
                patterns[public_key(rd)] = [list(x) for x in ordered]

            for gid in names:
                rows = []
                for rk, rd in sorted(row_defs.items(), key=lambda kv: (kv[1]["line"], kv[1]["dir"], kv[0])):
                    with_ends = rd["end"] is None
                    days = {}
                    groups = defaultdict(dict)  # pattern index -> day type -> merged cell
                    for day_type in DAY_TYPES:
                        cells, rows_, pcells = per_type[day_type]
                        c = cells.get((gid, rk))
                        days[day_type] = cell_out(c, with_ends) if c and c["first"] else None
                        by_index = defaultdict(list)
                        for (g2, k2, fs), pc in pcells.items():
                            if g2 == gid and k2 == rk and pc["first"]:
                                by_index[rd["repo_seq_index"][fs]].append(pc)
                        for idx, cs in by_index.items():
                            groups[idx][day_type] = cell_out(merge_cells(cs), with_ends)
                    if all(v is None for v in days.values()):
                        continue
                    if rd["end"] is not None:
                        toward = [rd["end"]]
                    else:
                        # Every destination served from here in this direction,
                        # farthest first, the way exo labels its directions.
                        seqs = rd["all_seqs"]
                        order = merge_sequences(seqs)
                        served = {x[-1] for x in seqs if gid in x[:-1]}
                        toward = sorted(served, key=lambda g: -order.index(g))
                    row = {
                        "key": public_key(rd),
                        "line": rd["line"],
                        "toward": [{"name": names[g], "id": repo_of.get(g)} for g in toward],
                        "days": days,
                    }
                    # Only when this station's trains follow more than one stop
                    # pattern: the same times split by pattern ("p" indexes
                    # patterns[key]), so a route leg keeps only the trains whose
                    # pattern serves both of its ends.
                    if len(groups) > 1:
                        row["groups"] = [
                            {"p": idx, "days": {d: groups[idx].get(d) for d in DAY_TYPES}}
                            for idx in sorted(groups)
                        ]
                    rows.append(row)
                by_group[(key, gid)] = rows
        out = {}
        for key, fd in feeds_data.items():
            for rid, gid in fd["mapping"].items():
                if by_group.get((key, gid)):
                    out[rid] = by_group[(key, gid)]
        return out, patterns, by_group

    published, patterns, all_rows = build(primary)
    checked, _, _ = build(secondary)

    # Stability across the two weeks.
    diffs = []
    for rid in sorted(set(published) | set(checked)):
        a = {r["key"]: (r["days"], r.get("groups")) for r in published.get(rid, [])}
        b = {r["key"]: (r["days"], r.get("groups")) for r in checked.get(rid, [])}
        for rk in sorted(set(a) | set(b)):
            if a.get(rk) != b.get(rk):
                diffs.append((rid, rk, a.get(rk), b.get(rk)))
    print(f"rows that differ between the two weeks: {len(diffs)}")
    for rid, rk, a, b in diffs:
        print(f"  {rid} {rk}\n    {week}: {json.dumps(a, ensure_ascii=False)}\n    {check}: {json.dumps(b, ensure_ascii=False)}")

    # Line order of data/stations.json, so rows come out in the order the
    # station page lists its lines.
    # Within a metro line, directions follow the line's station order in
    # data/lines.json (Angrignon before Honore-Beaugrand), as STM station pages
    # list them. REM and exo keep the feed's direction order.
    line_stations = {l["id"]: l["stations"] for l in json.loads((DATA / "lines.json").read_text(encoding="utf-8"))}
    metro_lines = {line for line, _ in ROUTES["stm"].values()}

    def row_order(r, order):
        line_pos = order.index(r["line"]) if r["line"] in order else 99
        end = r["toward"][0]["id"]
        if r["line"] in metro_lines and end in line_stations.get(r["line"], []):
            return (line_pos, line_stations[r["line"]].index(end))
        return (line_pos, int(r["key"].split(":")[1]))

    for rid, rows in published.items():
        order = station_by_id[rid]["lineIds"]
        rows.sort(key=lambda r: row_order(r, order))
        missing = sorted({r["line"] for r in rows} - set(order))
        if missing:
            print(f"note: {rid} is served by {missing} in the feed but data/stations.json does not list it")

    generated = {
        "on": today.isoformat(),
        "publishedWeek": {"from": week.isoformat(), "to": (week + dt.timedelta(days=6)).isoformat()},
        "checkWeek": {"from": check.isoformat(), "to": (check + dt.timedelta(days=6)).isoformat()},
        "feeds": {},
    }
    for key, fd in feeds_data.items():
        info = fd["info"]
        generated["feeds"][key] = {
            "operator": FEEDS[key]["operator"],
            "source": FEEDS[key]["source"],
            "publisher": info.get("feed_publisher_name", ""),
            "version": info.get("feed_version", ""),
            "validFrom": fd["valid_from"].isoformat(),
            "validUntil": fd["valid_until"].isoformat(),
            "sha256": fd["feed"].sha256(),
        }

    doc = {
        "$comment": "Generated by scripts/extract-train-times.py from the operators' GTFS feeds. Do not edit by hand; re-run the script.",
        "generated": generated,
        "unmatched": sorted(rid for lst in report["unmatched"].values() for rid in lst),
        "stations": {rid: published[rid] for rid in sorted(published)},
        "patterns": {k: patterns[k] for k in sorted(patterns)},
    }
    args.out.write_text(dump(doc), encoding="utf-8")

    print("\nmapping report")
    for key in ("stm", "rem", "exo"):
        fd = feeds_data[key]
        print(f"  [{key}] matched {len(fd['mapping'])}; unmatched repo stations: {report['unmatched'][key] or 'none'}")
        print(f"  [{key}] feed stations with no repo station: {report['feedOnly'][key] or 'none'}")
    print(f"  aliases used: {report['aliases']}")
    print(f"  not in service (skipped): {report['notInService']}")
    print(f"\nwrote {args.out.relative_to(REPO) if args.out.is_relative_to(REPO) else args.out}: "
          f"{len(published)} stations, {sum(len(v) for v in published.values())} rows")

    validate(all_rows, feeds_data)


if __name__ == "__main__":
    main()
