"""Today's frequent transit: the lines that run every 20 minutes or better (issue #159).

The bundles carry bus stops (``d_bus``) but no routes and no frequencies, so the app could not show the service that
exists today or compare a designed network with it. This module reads each city's agencies' static GTFS feeds and adds

* ``frequent.json``: per frequent route its names, mode, agency, color, headways, polyline(s) and stops, in the bundle's
  local meters (x, y from the extent's south-west corner, like ``layers.json``);
* two cell fields, ``d_freq`` (walking distance in meters on the street network to the nearest frequent stop, found the
  way ``d_bus`` is, ``65535`` beyond 1,600 m or outside the city) and ``freq_stops`` (frequent stops per cell);
* a ``transit`` summary in the manifest: agencies, feed dates, the service day used, route counts and length, and the
  attribution each feed's license asks for.

How a route becomes frequent
----------------------------
For every feed, one **representative weekday** is chosen: of the Tuesdays, Wednesdays and Thursdays the feed covers in
its first ``WINDOW_DAYS`` days of service, the most common set of running services (so a holiday or a one-off
schedule is never picked), earliest date first. Trips running that day, with ``frequencies.txt`` expanded into
departures, give each route and direction the times its vehicles call at every stop inside the bundle's extent.

At a stop, departures less than a minute apart are one departure. The **headway** of a period is the median gap between
consecutive departures inside it (at least ``MIN_DEPARTURES`` of them, or no headway). Two periods are measured: the
midday base ``MIDDAY`` (10:00 to 15:00) and the AM peak ``AM_PEAK`` (07:00 to 09:00).

A route and direction is measured at its **reference stop**: the stop inside the extent that its trips call at most
(the first stop of a trip is often outside the extent, and short turns and branches thin the service at the ends). A
route is **frequent** when its midday headway at the reference stop is ``FREQUENT_MIN`` (20) minutes or less, in either
direction; the figures recorded are those of the better direction. Rail counts by the same rule. A stop is a
**frequent stop** when a frequent route's headway at that stop is also 20 minutes or less, so the thin outer end of a
route does not count.

Geometry comes from ``shapes.txt`` where the trips have a shape and from the sequence of stops otherwise; the busiest
shape of each direction (and any other shape that carries a fifth of a direction's trips and adds length) is kept, a
return direction that runs on the same street adds nothing, and everything is clipped to the extent.

OpenStreetMap fallback
----------------------
Only a city without a usable feed (none listed, none reachable, or none with service in the extent) falls back to
``type=route`` relations (``route`` bus, trolleybus, tram, light_rail, subway, train) from ``overpass.openstreetmap.fr``
whose ``interval`` tag (minutes, or ``HH:MM`` / ``HH:MM:SS``) is 20 or less. ``interval`` is one figure for the whole
day, so it fills the midday headway and the AM peak is left empty. Stops are the relations' stop members. The
manifest says which source each city used.

``add_transit`` adds all of this to an existing bundle without rebuilding it, like ``acs.add_acs``. Everything it
downloads (the feeds, the OpenStreetMap routes) is cached, so a later run needs no network::

    python -m citymorph_pipeline.transit --all --cache .cache
"""

from __future__ import annotations

import argparse
import json
import re
import time
import zipfile
from dataclasses import dataclass
from datetime import date, timedelta
from pathlib import Path

import numpy as np
import pandas as pd
import requests
from shapely.geometry import LineString, MultiLineString, Point, box
from shapely.ops import linemerge, unary_union

#: Midday headway (minutes) at or below which a route is frequent.
FREQUENT_MIN = 20.0
#: Periods, seconds after midnight: [start, end).
MIDDAY = (10 * 3600, 15 * 3600)
AM_PEAK = (7 * 3600, 9 * 3600)
#: Fewest departures a period needs for a headway.
MIN_DEPARTURES = 3
#: Departures at one stop closer than this (seconds) are one.
MERGE_SECONDS = 60
#: How far into a feed's service the representative weekday is looked for (days).
WINDOW_DAYS = 120
#: Direction shapes closer than this (meters) to a shape already kept add nothing; shorter remainders are dropped.
OVERLAP_BUFFER = 30.0
MIN_EXTRA_LENGTH = 150.0
#: Polylines are simplified to this tolerance (meters) and rounded to whole meters.
SIMPLIFY = 3.0
#: A walking distance beyond this (meters) is unreachable, as for d_bus.
WALK_LIMIT = 1600.0
MIRROR = "https://files.mobilitydatabase.org/{id}/latest.zip"
OVERPASS_FR = "https://overpass.openstreetmap.fr/api/interpreter"
FIELDS = ("d_freq", "freq_stops")
FILE = "frequent.json"
FORMAT = 1


@dataclass(frozen=True)
class Feed:
    """One agency's static GTFS feed, as listed in the Mobility Database catalog (feeds_v2.csv)."""

    id: str  # the catalog id; also the name of the cached zip
    agency: str
    license: str  # the license or terms of use the catalog lists for the feed
    attribution: str
    direct: str  # the agency's own URL, for the record (the mirror is what is downloaded)

    @property
    def url(self) -> str:
        return MIRROR.format(id=self.id)


RTD = Feed("mdb-178", "Regional Transportation District (RTD)", "https://www.rtd-denver.com/business-center/open-spatial-data/gtfs-license-agreement",
           "Schedule data: Regional Transportation District, Denver", "https://www.rtd-denver.com/files/gtfs/google_transit.zip")
THERIDE = Feed("mdb-415", "Ann Arbor Area Transportation Authority (TheRide)", "No license listed in the catalog; published openly by the agency",
               "Schedule data: Ann Arbor Area Transportation Authority (TheRide)", "https://www.theride.org/sites/default/files/google/google_transit.zip")
MADISON = Feed("mdb-394", "Metro Transit, City of Madison", "No license listed in the catalog; the feed carries its own terms_of_use.txt",
               "Schedule data: Metro Transit, City of Madison", "https://transitdata.cityofmadison.com/GTFS/mmt_gtfs.zip")
MBTA = Feed("mdb-437", "Massachusetts Bay Transportation Authority (MBTA)", "https://www.mass.gov/files/documents/2017/10/27/develop_license_agree_0.pdf",
            "Schedule data: Massachusetts Bay Transportation Authority (MBTA)", "https://cdn.mbta.com/MBTA_GTFS.zip")
ACTRANSIT = Feed("mdb-2455", "Alameda-Contra Costa Transit District (AC Transit)", "https://www.actransit.org/data-terms-and-conditions/",
                 "Schedule data: AC Transit", "https://api.actransit.org/transit/gtfs/download (needs a key; the mirror is keyless)")
BART = Feed("mdb-53", "Bay Area Rapid Transit (BART)", "http://www.bart.gov/schedules/developers/developer-license-agreement",
            "Schedule data: Bay Area Rapid Transit (BART)", "https://www.bart.gov/dev/schedules/google_transit.zip")
VALLEY = Feed("mdb-147", "Valley Metro (published by the City of Phoenix)", "http://www.opendefinition.org/licenses/odc-by",
              "Schedule data: Valley Metro and the City of Phoenix (ODC-BY)",
              "https://phoenixopendata.com/dataset/3eae9a4a-98b9-40c8-8df7-8c00c1756235/resource/28ccc0a5-49c8-495c-b91f-193de5ce2cb7/download/googletransit.zip")
LAMETRO_BUS = Feed("mdb-29", "Los Angeles County Metropolitan Transportation Authority (LA Metro), bus", "http://developer.metro.net/the-basics/policies/terms-and-conditions/",
                   "Schedule data: Los Angeles County Metropolitan Transportation Authority", "https://gitlab.com/LACMTA/gtfs_bus/raw/master/gtfs_bus.zip")
LAMETRO_RAIL = Feed("mdb-30", "Los Angeles County Metropolitan Transportation Authority (LA Metro), rail", "https://developer.metro.net/terms-conditions/",
                    "Schedule data: Los Angeles County Metropolitan Transportation Authority", "https://gitlab.com/LACMTA/gtfs_rail/raw/master/gtfs_rail.zip")
PASADENA = Feed("mdb-41", "Pasadena Transit", "https://www.cityofpasadena.net/pasadena-transit/real-time-applications/",
                "Schedule data: Pasadena Transit", "https://rt.pasadenatransit.net/rtt/public/utility/gtfs.aspx")
# The catalog marks LTD's feed inactive; its mirror holds the most recent one the agency published (service to 2026-01-31).
LTD = Feed("mdb-131", "Lane Transit District (LTD)", "No license listed in the catalog; published openly by the agency",
           "Schedule data: Lane Transit District", "https://www.ltd.org/files/library/ltdgtfs.zip (no longer served)")
TRANSFORT = Feed("mdb-3521", "Transfort, City of Fort Collins", "http://www.ridetransfort.com/img/site_specific/uploads/Transfort_GTFS_License_Agreement.pdf",
                 "Schedule data: Transfort, City of Fort Collins", "https://ridetransfort.com/wp-content/uploads/transfort_gtfs.zip")
CHAPEL_HILL = Feed("tld-89", "Chapel Hill Transit", "No license listed in the catalog; published openly by the agency",
                   "Schedule data: Chapel Hill Transit", "https://mychtransit.org/gtfs")
CTTRANSIT = Feed("mdb-553", "Connecticut Transit (CTtransit)", "https://www.cttransit.com/about/developers/terms-of-use",
                 "Schedule data: Connecticut Transit (CTtransit)", "https://www.cttransit.com/sites/default/files/gtfs/googlect_transit.zip")
CATS = Feed("mdb-2065", "Capital Area Transit System (CATS), Baton Rouge", "No license listed in the catalog; published openly by the agency",
            "Schedule data: Capital Area Transit System (CATS)", "https://cats.rideralerts.com/InfoPoint/gtfs-zip.ashx")

#: Each prebuilt city's feeds. A city with an empty list uses the OpenStreetMap fallback.
FEEDS: dict[str, list[Feed]] = {
    "boulder": [RTD],
    "ann-arbor": [THERIDE],
    "madison": [MADISON],
    "cambridge": [MBTA],
    "berkeley": [ACTRANSIT, BART],
    "tempe": [VALLEY],
    "pasadena": [LAMETRO_BUS, LAMETRO_RAIL, PASADENA],
    "eugene": [LTD],
    "fort-collins": [TRANSFORT],
    "chapel-hill": [CHAPEL_HILL],
    "new-haven": [CTTRANSIT],
    "baton-rouge": [CATS],
}

OSM_ROUTES = ("bus", "trolleybus", "tram", "light_rail", "subway", "train")
MODES = {0: "tram", 1: "metro", 2: "rail", 3: "bus", 4: "ferry", 5: "cable tram", 6: "gondola", 7: "funicular", 11: "trolleybus", 12: "monorail"}


def mode_name(route_type) -> str:
    """The mode of a GTFS ``route_type``, including the extended (hundreds) types."""
    try:
        t = int(route_type)
    except (TypeError, ValueError):
        return "bus"
    if t in MODES:
        return MODES[t]
    if 100 <= t < 200:
        return "rail"
    if 200 <= t < 300 or 700 <= t < 800:
        return "bus"
    if 400 <= t < 500:
        return "metro" if t < 405 else "rail"
    if 800 <= t < 900:
        return "trolleybus"
    if 900 <= t < 1000:
        return "tram"
    if 1000 <= t < 1100:
        return "ferry"
    return "bus"


# ---------------------------------------------------------------------------------------- downloads
def download(url: str, dest: Path, tries: int = 4) -> Path:
    """Fetch ``url`` to ``dest`` once (kept in the cache), writing atomically."""
    if dest.exists() and dest.stat().st_size > 0:
        return dest
    dest.parent.mkdir(parents=True, exist_ok=True)
    last: Exception | None = None
    for k in range(tries):
        try:
            tmp = dest.with_suffix(dest.suffix + ".part")
            with requests.get(url, stream=True, timeout=300) as r:
                r.raise_for_status()
                with open(tmp, "wb") as fh:
                    for chunk in r.iter_content(1 << 20):
                        fh.write(chunk)
            tmp.replace(dest)
            return dest
        except (requests.RequestException, OSError) as e:  # noqa: PERF203 - retry loop
            last = e
            time.sleep(2 * (k + 1))
    raise RuntimeError(f"could not download {url}: {last}")


# ---------------------------------------------------------------------------------------- reading a feed
def _read(z: zipfile.ZipFile, name: str, usecols: list[str] | None = None, **kw) -> pd.DataFrame | None:
    """One GTFS table as strings, only the columns that exist; None when the feed lacks the file."""
    if name not in z.namelist():
        return None
    with z.open(name) as fh:
        head = pd.read_csv(fh, nrows=0, encoding="utf-8-sig").columns
    cols = [c for c in usecols if c in head] if usecols else None
    with z.open(name) as fh:
        return pd.read_csv(fh, dtype=str, usecols=cols, encoding="utf-8-sig", keep_default_na=False, **kw)


def seconds(col: pd.Series) -> np.ndarray:
    """``H:MM:SS`` (hours may pass 24) as seconds; NaN where empty."""
    parts = col.str.strip().str.split(":", expand=True)
    if parts.shape[1] < 2:
        return np.full(len(col), np.nan)
    h = pd.to_numeric(parts[0], errors="coerce")
    m = pd.to_numeric(parts[1], errors="coerce")
    s = pd.to_numeric(parts[2], errors="coerce").fillna(0) if parts.shape[1] > 2 else 0
    return (h * 3600 + m * 60 + s).to_numpy(dtype=float)


def _dates(a: str, b: str):
    d0, d1 = date(int(a[:4]), int(a[4:6]), int(a[6:])), date(int(b[:4]), int(b[4:6]), int(b[6:]))
    d = d0
    while d <= d1:
        yield d
        d += timedelta(days=1)


def services_by_day(calendar: pd.DataFrame | None, exceptions: pd.DataFrame | None, first: date | None = None,
                    days: int = WINDOW_DAYS) -> dict[date, frozenset[str]]:
    """The services running on each date of the first ``days`` days of the feed's service: ``calendar.txt`` weekly
    patterns inside their date ranges, then ``calendar_dates.txt`` additions (type 1) and removals (type 2)."""
    run: dict[date, set[str]] = {}
    names = ("monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday")
    if calendar is not None and len(calendar):
        start = min(c for c in calendar["start_date"])
        first = first or date(int(start[:4]), int(start[4:6]), int(start[6:]))
        for row in calendar.itertuples(index=False):
            for d in _dates(max(row.start_date, first.strftime("%Y%m%d")), row.end_date):
                if (d - first).days >= days:
                    break
                if getattr(row, names[d.weekday()]) == "1":
                    run.setdefault(d, set()).add(row.service_id)
    if exceptions is not None and len(exceptions):
        ex = exceptions.assign(d=pd.to_datetime(exceptions["date"], format="%Y%m%d").dt.date)
        first = first or ex["d"].min()
        for row in ex.itertuples(index=False):
            if not (0 <= (row.d - first).days < days):
                continue
            if row.exception_type == "1":
                run.setdefault(row.d, set()).add(row.service_id)
            elif row.exception_type == "2":
                run.get(row.d, set()).discard(row.service_id)
    return {d: frozenset(s) for d, s in run.items() if s}


def service_span(calendar: pd.DataFrame | None, exceptions: pd.DataFrame | None, feed_info: pd.DataFrame | None) -> tuple[str, str]:
    """The first and last date (YYYYMMDD) the feed has service for: ``calendar.txt``, else ``calendar_dates.txt``, else
    the dates ``feed_info.txt`` declares. Empty strings when the feed says nothing."""
    if calendar is not None and len(calendar):
        return str(calendar["start_date"].min()), str(calendar["end_date"].max())
    if exceptions is not None and len(exceptions):
        return str(exceptions["date"].min()), str(exceptions["date"].max())
    if feed_info is not None and len(feed_info) and "feed_start_date" in feed_info:
        return str(feed_info["feed_start_date"].iloc[0]), str(feed_info["feed_end_date"].iloc[0])
    return "", ""


def representative_day(by_day: dict[date, frozenset[str]]) -> tuple[date, frozenset[str]] | None:
    """The earliest Tuesday, Wednesday or Thursday whose set of running services is the most common among them."""
    mid = {d: s for d, s in by_day.items() if d.weekday() in (1, 2, 3)}
    if not mid:
        return None
    counts: dict[frozenset[str], int] = {}
    for s in mid.values():
        counts[s] = counts.get(s, 0) + 1
    best = max(counts.values())
    pick = min(d for d, s in mid.items() if counts[s] == best)
    return pick, mid[pick]


# ---------------------------------------------------------------------------------------- headways
def dedupe(times: np.ndarray, merge: float = MERGE_SECONDS) -> np.ndarray:
    """Sorted departures with any within ``merge`` seconds of the one before dropped."""
    t = np.sort(times)
    if len(t) < 2:
        return t
    keep = [t[0]]
    for v in t[1:]:
        if v - keep[-1] >= merge:
            keep.append(v)
    return np.asarray(keep)


def headway(times: np.ndarray, period: tuple[int, int], minimum: int = MIN_DEPARTURES) -> float | None:
    """Median gap (minutes) between consecutive departures in ``period``; None with fewer than ``minimum`` of them."""
    t = dedupe(times[(times >= period[0]) & (times < period[1])])
    if len(t) < minimum:
        return None
    return float(np.median(np.diff(t)) / 60.0)


def is_frequent(midday: float | None, limit: float = FREQUENT_MIN) -> bool:
    return midday is not None and midday <= limit


def expand_frequencies(times: pd.DataFrame, freq: pd.DataFrame | None) -> pd.DataFrame:
    """Replace the stop times of each trip that ``frequencies.txt`` lists with one copy per departure it describes
    (the trip's own times shifted to start at each headway step). ``times`` has trip_id, stop_id and t (seconds);
    ``freq`` has trip_id, start (seconds), end, step. Trips without a frequency row pass through unchanged."""
    if freq is None or not len(freq):
        return times
    first = times.groupby("trip_id")["t"].transform("min")
    rel = times.assign(rel=times["t"] - first)
    listed = set(freq["trip_id"])
    keep = rel[~rel["trip_id"].isin(listed)][["trip_id", "stop_id", "t"]]
    parts = [keep]
    for row in freq.itertuples(index=False):
        base = rel[rel["trip_id"] == row.trip_id]
        if base.empty or not row.step or row.step <= 0:
            continue
        for start in np.arange(row.start, row.end, row.step):
            parts.append(pd.DataFrame({"trip_id": row.trip_id, "stop_id": base["stop_id"].to_numpy(), "t": start + base["rel"].to_numpy()}))
    return pd.concat(parts, ignore_index=True)


@dataclass
class RouteStats:
    """Headways of one route and direction at its reference stop."""

    route_id: str
    direction: str
    ref_stop: str
    midday: float | None
    am: float | None
    trips: int
    stops: dict[str, float]  # stop id -> midday headway there, for the stops with one


def route_headways(df: pd.DataFrame) -> list[RouteStats]:
    """Headways per route and direction from ``df`` (route_id, direction, stop_id, t seconds, trip_id): the reference
    stop is the one with the most trips, ties to the smaller id; the midday headway is then measured at every stop."""
    out: list[RouteStats] = []
    for (route, direction), g in df.groupby(["route_id", "direction"], sort=True):
        counts = g.groupby("stop_id")["trip_id"].nunique()
        ref = sorted(counts[counts == counts.max()].index)[0]
        stop_mid: dict[str, float] = {}
        for stop, gs in g.groupby("stop_id"):
            h = headway(gs["t"].to_numpy(), MIDDAY)
            if h is not None:
                stop_mid[stop] = h
        tr = g[g["stop_id"] == ref]["t"].to_numpy()
        out.append(RouteStats(route, direction, ref, headway(tr, MIDDAY), headway(tr, AM_PEAK), int(counts.max()), stop_mid))
    return out


# ---------------------------------------------------------------------------------------- geometry
def clip_local(line_lonlat, to_crs, origin: tuple[float, float], size: tuple[float, float]):
    """A lon/lat line in the bundle's local meters (x, y from ``origin``), clipped to ``(0, 0, w, h)``."""
    import shapely
    from pyproj import Transformer

    tf = Transformer.from_crs(4326, to_crs, always_xy=True)

    def local(c: np.ndarray) -> np.ndarray:
        x, y = tf.transform(c[:, 0], c[:, 1])
        return np.column_stack([np.asarray(x) - origin[0], np.asarray(y) - origin[1]])

    g = shapely.transform(line_lonlat, local)
    return g.intersection(box(0, 0, *size))


def pieces(g) -> list[LineString]:
    """The line parts of a geometry (a clip can leave points and collections)."""
    if g.is_empty:
        return []
    if isinstance(g, LineString):
        return [g]
    if isinstance(g, MultiLineString):
        return list(g.geoms)
    return [p for geom in getattr(g, "geoms", []) for p in pieces(geom)]


def join(g):
    """Touching line parts of ``g`` joined end to end (``linemerge`` itself refuses a single line)."""
    u = unary_union(g)
    return u if isinstance(u, LineString) or u.is_empty else linemerge(u)


def merge_shapes(candidates: list[LineString]) -> list[LineString]:
    """Keep the first candidate whole; from each later one keep only what lies farther than ``OVERLAP_BUFFER`` from
    what is kept, if at least ``MIN_EXTRA_LENGTH`` long. Candidates come busiest first."""
    kept: list[LineString] = []
    union = None
    for c in candidates:
        if c.is_empty:
            continue
        if union is None:
            add = [c]
        else:
            add = [p for p in pieces(c.difference(union)) if p.length >= MIN_EXTRA_LENGTH]
        for p in add:
            kept.append(p)
        union = unary_union([*kept]).buffer(OVERLAP_BUFFER) if kept else None
    out: list[LineString] = []
    for p in kept:
        s = p.simplify(SIMPLIFY)
        if s.length > 0:
            out.append(s)
    if len(out) > 1:
        out = pieces(join(out)) or out
    return out


def polyline(p: LineString) -> list[list[int]]:
    return [[int(round(x)), int(round(y))] for x, y in p.coords]


def hex_color(v: str | None) -> str | None:
    v = (v or "").strip().lstrip("#")
    return f"#{v.lower()}" if re.fullmatch(r"[0-9a-fA-F]{6}", v) else None


# ---------------------------------------------------------------------------------------- one GTFS feed
@dataclass
class FeedResult:
    routes: list[dict]
    info: dict


def analyze_feed(path: Path, feed: Feed, lonlat_box: tuple[float, float, float, float], to_crs, origin: tuple[float, float],
                 size: tuple[float, float]) -> FeedResult | None:
    """The frequent routes of one feed inside the extent (``lonlat_box`` is its bounding box in lon/lat; ``origin`` and
    ``size`` place it in local meters). None when the feed has no service on any day or nothing inside the extent."""
    with zipfile.ZipFile(path) as z:
        stops = _read(z, "stops.txt", ["stop_id", "stop_name", "stop_lat", "stop_lon"])
        calendar = _read(z, "calendar.txt")
        exceptions = _read(z, "calendar_dates.txt")
        feed_info = _read(z, "feed_info.txt")
        day = representative_day(services_by_day(calendar, exceptions))
        if stops is None or day is None:
            return None
        service_day, services = day
        stops = stops.assign(lat=pd.to_numeric(stops["stop_lat"], errors="coerce"), lon=pd.to_numeric(stops["stop_lon"], errors="coerce"))
        x0, y0, x1, y1 = lonlat_box
        inside = stops[(stops["lon"] >= x0) & (stops["lon"] <= x1) & (stops["lat"] >= y0) & (stops["lat"] <= y1)]
        if inside.empty:
            return None
        trips = _read(z, "trips.txt", ["route_id", "service_id", "trip_id", "direction_id", "shape_id"])
        trips = trips[trips["service_id"].isin(services)].copy()
        trips["direction"] = trips["direction_id"] if "direction_id" in trips else "0"
        trips["direction"] = trips["direction"].replace("", "0")
        if "shape_id" not in trips:
            trips["shape_id"] = ""
        stop_ids = set(inside["stop_id"])
        trip_ids = set(trips["trip_id"])
        freq = _read(z, "frequencies.txt")
        if freq is not None and len(freq):
            freq = pd.DataFrame({"trip_id": freq["trip_id"], "start": seconds(freq["start_time"]), "end": seconds(freq["end_time"]),
                                 "step": pd.to_numeric(freq["headway_secs"], errors="coerce")})
            freq = freq[freq["trip_id"].isin(trip_ids)].dropna()
        listed = set(freq["trip_id"]) if freq is not None else set()
        chunks = []
        with z.open("stop_times.txt") as fh:
            head = pd.read_csv(fh, nrows=0, encoding="utf-8-sig").columns
        cols = [c for c in ("trip_id", "stop_id", "departure_time", "arrival_time", "stop_sequence") if c in head]
        with z.open("stop_times.txt") as fh:
            for ch in pd.read_csv(fh, dtype=str, usecols=cols, encoding="utf-8-sig", keep_default_na=False, chunksize=1_000_000):
                # Only the stops inside the extent matter, except for trips that frequencies.txt repeats: those keep every
                # stop so their first departure (the base of the repeats) is known.
                ch = ch[ch["trip_id"].isin(trip_ids) & (ch["stop_id"].isin(stop_ids) | ch["trip_id"].isin(listed))]
                if ch.empty:
                    continue
                t = seconds(ch["departure_time"]) if "departure_time" in ch else np.full(len(ch), np.nan)
                if "arrival_time" in ch:
                    t = np.where(np.isnan(t), seconds(ch["arrival_time"]), t)
                seq = pd.to_numeric(ch["stop_sequence"], errors="coerce").to_numpy() if "stop_sequence" in ch else np.zeros(len(ch))
                chunks.append(pd.DataFrame({"trip_id": ch["trip_id"].to_numpy(), "stop_id": ch["stop_id"].to_numpy(), "t": t, "seq": seq}))
        if not chunks:
            return None
        st = pd.concat(chunks, ignore_index=True).dropna(subset=["t"])
        if listed:
            repeated = expand_frequencies(st[st["trip_id"].isin(listed)][["trip_id", "stop_id", "t"]], freq)
            tm = pd.concat([st[~st["trip_id"].isin(listed)][["trip_id", "stop_id", "t"]], repeated], ignore_index=True)
        else:
            tm = st[["trip_id", "stop_id", "t"]]
        tm = tm[tm["stop_id"].isin(stop_ids)]
        df = tm.merge(trips[["trip_id", "route_id", "direction"]], on="trip_id", how="inner")
        if df.empty:
            return None
        stats = route_headways(df)
        routes_tbl = _read(z, "routes.txt", ["route_id", "agency_id", "route_short_name", "route_long_name", "route_type", "route_color"])
        agency = _read(z, "agency.txt", ["agency_id", "agency_name"])
        by_route: dict[str, list[RouteStats]] = {}
        for s in stats:
            by_route.setdefault(s.route_id, []).append(s)
        frequent = {r: ss for r, ss in by_route.items() if any(is_frequent(s.midday) for s in ss)}
        # Geometry for the frequent routes: the shapes the busiest trips use, else the stops in order.
        shapes_needed = set(trips[trips["route_id"].isin(frequent)]["shape_id"]) - {""}
        shape_pts: dict[str, list[tuple[float, float]]] = {}
        if shapes_needed and "shapes.txt" in z.namelist():
            sh = _read(z, "shapes.txt", ["shape_id", "shape_pt_lat", "shape_pt_lon", "shape_pt_sequence"])
            sh = sh[sh["shape_id"].isin(shapes_needed)]
            sh = sh.assign(seq=pd.to_numeric(sh["shape_pt_sequence"], errors="coerce"), la=pd.to_numeric(sh["shape_pt_lat"], errors="coerce"),
                           lo=pd.to_numeric(sh["shape_pt_lon"], errors="coerce")).dropna(subset=["seq", "la", "lo"]).sort_values(["shape_id", "seq"])
            for sid, g in sh.groupby("shape_id"):
                shape_pts[sid] = list(zip(g["lo"], g["la"], strict=True))
    stop_xy = {r.stop_id: (r.lon, r.lat) for r in inside.itertuples()}
    stop_name = dict(zip(inside["stop_id"], inside["stop_name"] if "stop_name" in inside else [""] * len(inside), strict=True))
    seq_of = st[["trip_id", "stop_id", "seq"]][st["stop_id"].isin(stop_ids)]
    agency_names = dict(zip(agency["agency_id"], agency["agency_name"], strict=True)) if agency is not None and "agency_id" in agency else {}
    default_agency = next(iter(agency["agency_name"]), feed.agency) if agency is not None and len(agency) else feed.agency
    meta = routes_tbl.set_index("route_id") if routes_tbl is not None else pd.DataFrame()
    out: list[dict] = []
    for rid, ss in sorted(frequent.items()):
        good = [s for s in ss if is_frequent(s.midday)]
        best = min(good, key=lambda s: s.midday)
        am = min((s.am for s in good if s.am is not None), default=None)
        rt = meta.loc[rid] if rid in meta.index else None
        rtrips = trips[trips["route_id"] == rid]
        cand: list[tuple[int, LineString]] = []
        for s in good:
            dt = rtrips[rtrips["direction"] == s.direction]
            use_shapes = [(sid, n) for sid, n in dt["shape_id"].value_counts().items() if sid and sid in shape_pts and len(shape_pts[sid]) > 1]
            if use_shapes:
                top = use_shapes[0][1]
                for sid, n in use_shapes:
                    if sid == use_shapes[0][0] or n >= 0.2 * dt.shape[0] and n >= 0.2 * top:
                        g = clip_local(LineString(shape_pts[sid]), to_crs, origin, size)
                        cand.extend((n, p) for p in pieces(g))
            else:  # the stops of the trip that calls at most stops inside the extent, in order
                ts = seq_of[seq_of["trip_id"].isin(set(dt["trip_id"]))]
                if ts.empty:
                    continue
                trip = ts.groupby("trip_id").size().idxmax()
                order = ts[ts["trip_id"] == trip].sort_values("seq")["stop_id"]
                pts = [stop_xy[i] for i in order if i in stop_xy]
                if len(pts) > 1:
                    cand.extend((dt.shape[0], p) for p in pieces(clip_local(LineString(pts), to_crs, origin, size)))
        cand.sort(key=lambda c: -c[0])
        lines = merge_shapes([c[1] for c in cand])
        if not lines:
            continue
        fstops: dict[str, tuple[float, float]] = {}
        for s in good:
            for sid, h in s.stops.items():
                if h <= FREQUENT_MIN and sid in stop_xy:
                    p = clip_local(Point(*stop_xy[sid]), to_crs, origin, size)
                    if not p.is_empty:
                        fstops[sid] = (p.x, p.y)
        ag = agency_names.get(str(rt["agency_id"]), default_agency) if rt is not None and "agency_id" in meta.columns else default_agency
        out.append({
            "id": f"{feed.id}:{rid}",
            "short": (rt["route_short_name"] if rt is not None and "route_short_name" in meta.columns else "") or "",
            "long": (rt["route_long_name"] if rt is not None and "route_long_name" in meta.columns else "") or "",
            "mode": mode_name(rt["route_type"] if rt is not None and "route_type" in meta.columns else 3),
            "agency": ag,
            "color": hex_color(rt["route_color"]) if rt is not None and "route_color" in meta.columns else None,
            "midday": round(best.midday, 1),
            "am": None if am is None else round(am, 1),
            "lines": [polyline(p) for p in lines],
            "stops": [[f"{feed.id}:{sid}", round(x), round(y)] for sid, (x, y) in sorted(fstops.items())],
            "stopNames": {f"{feed.id}:{sid}": stop_name.get(sid, "") for sid in fstops},
        })
    span = service_span(calendar, exceptions, feed_info)
    info = {
        "id": feed.id, "agency": feed.agency, "license": feed.license, "attribution": feed.attribution, "url": feed.direct,
        "start": span[0], "end": span[1],
        "serviceDay": service_day.isoformat(), "routesInExtent": len(by_route), "frequentRoutes": len(out),
    }
    return FeedResult(out, info)


# ---------------------------------------------------------------------------------------- OpenStreetMap fallback
def parse_interval(v: str | None) -> float | None:
    """The OpenStreetMap ``interval`` tag in minutes: ``20``, ``20 min``, ``00:20`` or ``00:20:00``."""
    if not v:
        return None
    v = v.strip().lower()
    m = re.fullmatch(r"(\d+):(\d{2})(?::(\d{2}))?", v)
    if m:
        return int(m[1]) * 60 + int(m[2]) + int(m[3] or 0) / 60.0
    m = re.fullmatch(r"(\d+(?:\.\d+)?)\s*(?:min\w*)?", v)
    return float(m[1]) if m else None


def osm_query(bbox: tuple[float, float, float, float]) -> str:
    s, w, n, e = bbox[1], bbox[0], bbox[3], bbox[2]
    kinds = "|".join(OSM_ROUTES)
    return f'[out:json][timeout:180];relation["type"="route"]["route"~"^({kinds})$"]["interval"]({s},{w},{n},{e});out geom;'


def fetch_osm_routes(bbox: tuple[float, float, float, float], cache: Path) -> dict:
    """Routes with an ``interval`` tag inside ``bbox`` (west, south, east, north), cached as ``osm_transit_routes.json``."""
    path = cache / "osm_transit_routes.json"
    if path.exists():
        return json.loads(path.read_text())
    last: Exception | None = None
    for k in range(4):
        try:
            r = requests.post(OVERPASS_FR, data={"data": osm_query(bbox)}, timeout=240)
            r.raise_for_status()
            data = r.json()
            cache.mkdir(parents=True, exist_ok=True)
            path.write_text(json.dumps(data))
            return data
        except (requests.RequestException, ValueError) as e:  # noqa: PERF203 - retry loop
            last = e
            time.sleep(10 * (k + 1))
    raise RuntimeError(f"Overpass failed for transit routes: {last}")


def analyze_osm(data: dict, to_crs, origin: tuple[float, float], size: tuple[float, float]) -> FeedResult:
    """Frequent routes from Overpass ``out geom`` relations: ``interval`` of 20 minutes or less."""
    routes: list[dict] = []
    for el in data.get("elements", []):
        tags = el.get("tags", {})
        h = parse_interval(tags.get("interval"))
        if el.get("type") != "relation" or not is_frequent(h):
            continue
        ways = [LineString([(p["lon"], p["lat"]) for p in m["geometry"]]) for m in el.get("members", [])
                if m.get("type") == "way" and m.get("geometry") and len(m["geometry"]) > 1 and m.get("role", "") in ("", "forward", "backward")]
        if not ways:
            continue
        merged = join(ways)
        lines = merge_shapes([c for part in pieces(merged) for c in pieces(clip_local(part, to_crs, origin, size))])
        if not lines:
            continue
        stops = []
        for m in el.get("members", []):
            if m.get("type") == "node" and str(m.get("role", "")).startswith("stop") and "lat" in m:
                p = clip_local(Point(m["lon"], m["lat"]), to_crs, origin, size)
                if not p.is_empty:
                    stops.append([f"osm:n{m['ref']}", round(p.x), round(p.y)])
        routes.append({
            "id": f"osm:r{el['id']}", "short": tags.get("ref", ""), "long": tags.get("name", ""),
            "mode": {"light_rail": "tram", "subway": "metro", "train": "rail"}.get(tags.get("route", ""), tags.get("route", "bus")),
            "agency": tags.get("operator") or tags.get("network") or "", "color": hex_color(tags.get("colour")),
            "midday": round(h, 1), "am": None, "lines": [polyline(p) for p in lines], "stops": stops, "stopNames": {},
        })
    info = {"id": "osm", "agency": "OpenStreetMap contributors", "license": "ODbL 1.0", "attribution": "Route data: OpenStreetMap contributors (ODbL)",
            "url": OVERPASS_FR, "start": "", "end": "", "serviceDay": "", "routesInExtent": len(data.get("elements", [])), "frequentRoutes": len(routes)}
    return FeedResult(routes, info)


# ---------------------------------------------------------------------------------------- the bundle
def cell_fields(stops: list[tuple[float, float]], d_freq_active: np.ndarray, active: np.ndarray, nx: int, ny: int, cell: float) -> dict[str, np.ndarray]:
    """``d_freq`` (walking meters to the nearest frequent stop, 65535 outside ``active`` or beyond the limit) and
    ``freq_stops`` (frequent stops per cell) from stop positions in local meters."""
    n = nx * ny
    d = np.full(n, 65535, np.float32)
    d[active] = d_freq_active
    cnt = np.zeros(n, np.float32)
    for x, y in stops:
        c, r = int(x // cell), int(y // cell)
        if 0 <= c < nx and 0 <= r < ny:
            cnt[r * nx + c] += 1
    return {"d_freq": d, "freq_stops": cnt}


def add_transit(slug: str, out_dir: Path, cache_root: Path, feeds: list[Feed] | None = None, osm: bool = False) -> dict:
    """Add ``frequent.json``, ``d_freq`` and ``freq_stops`` to the bundle ``out_dir/slug`` without rebuilding it. Replaces
    them when already present. Returns the manifest's ``transit`` summary. Feeds come from ``FEEDS`` unless given;
    ``osm`` forces the OpenStreetMap fallback."""
    import geopandas as gpd
    from pyproj import Transformer

    from . import fetch, network, raster

    root = out_dir / slug
    mf_path = root / "manifest.json"
    manifest = json.loads(mf_path.read_text())
    nx, ny, cell = manifest["nx"], manifest["ny"], manifest["cellSize"]
    n = nx * ny
    names: list[str] = manifest["fields"]
    raw = np.fromfile(root / "cells.bin", dtype="<f4")
    if raw.size != n * len(names):
        raise RuntimeError(f"{slug}: cells.bin holds {raw.size} values, expected {n * len(names)}")
    arrays = {k: raw[i * n:(i + 1) * n] for i, k in enumerate(names)}
    cache = cache_root / slug
    cache.mkdir(parents=True, exist_ok=True)
    extent = tuple(manifest["extent"])
    crs = manifest["crs"]
    origin = (extent[0], extent[1])
    size = (extent[2] - extent[0], extent[3] - extent[1])
    tf = Transformer.from_crs(crs, 4326, always_xy=True)
    xs, ys = tf.transform([extent[0], extent[2], extent[0], extent[2]], [extent[1], extent[1], extent[3], extent[3]])
    lonlat_box = (min(xs), min(ys), max(xs), max(ys))
    routes: list[dict] = []
    infos: list[dict] = []
    skipped: list[str] = []
    for feed in [] if osm else (FEEDS.get(slug, []) if feeds is None else feeds):
        try:
            path = download(feed.url, cache_root / "gtfs" / f"{feed.id}.zip")
            res = analyze_feed(path, feed, lonlat_box, crs, origin, size)
        except Exception as e:  # noqa: BLE001 - one unusable feed must not stop the city
            skipped.append(f"{feed.id}: {type(e).__name__}: {e}")
            print(f"[transit] {slug}: {feed.id} unusable ({type(e).__name__}: {e})")
            continue
        if res is None:
            skipped.append(f"{feed.id}: no service inside the extent")
            continue
        routes += res.routes
        infos.append(res.info)
    source = "gtfs"
    if not infos:
        res = analyze_osm(fetch_osm_routes(lonlat_box, cache), crs, origin, size)
        routes, infos, source = res.routes, [res.info], "osm"
    stop_pos: dict[str, tuple[float, float]] = {}
    for r in routes:
        for sid, x, y in r["stops"]:
            stop_pos[sid] = (x, y)
    names_by_stop = {sid: nm for r in routes for sid, nm in r.pop("stopNames", {}).items() if nm}
    # d_freq: the walking distance to the nearest frequent stop, found the way d_bus is (network.cost_matrix).
    area = fetch.StudyArea(name=manifest["place"], crs=crs, boundary=gpd.GeoDataFrame(geometry=[box(*extent)], crs=crs), extent=extent)
    g = raster.FineGrid(extent, 10.0, cell)
    if (g.nx, g.ny) != (nx, ny):
        raise RuntimeError(f"{slug}: grid {g.nx}x{g.ny} does not match the bundle's {nx}x{ny}")
    active = np.nonzero(arrays["city"] > 0.05)[0]
    dist = np.full(len(active), network.UNREACHABLE, np.float32)
    if stop_pos:
        fetch.configure_osmnx(cache)
        edges = network.walk_edges(fetch.fetch_graph(area, cache, "walk"))
        cell_pts = network.cell_points(g, active, crs)
        pts = gpd.GeoSeries([Point(origin[0] + x, origin[1] + y) for x, y in stop_pos.values()], crs=crs)
        dist = network.cost_matrix(edges, cell_pts, pts, threshold=WALK_LIMIT, k=1).min(axis=1).astype(np.float32)
    new = cell_fields(list(stop_pos.values()), dist, active, nx, ny, cell)
    kept = [k for k in names if k not in new]
    tmp = root / "cells.bin.tmp"
    with open(tmp, "wb") as fh:
        for k in kept:
            fh.write(np.ascontiguousarray(arrays[k], dtype="<f4").tobytes())
        for k in new:
            fh.write(np.ascontiguousarray(new[k], dtype="<f4").tobytes())
    tmp.replace(root / "cells.bin")
    for r in routes:
        r["stops"] = [[sid, x, y] for sid, x, y in r["stops"]]
    length = sum(LineString(line).length for r in routes for line in r["lines"])
    by_mode: dict[str, int] = {}
    for r in routes:
        by_mode[r["mode"]] = by_mode.get(r["mode"], 0) + 1
    routes.sort(key=lambda r: (r["midday"], r["id"]))
    (root / FILE).write_text(json.dumps({"formatVersion": FORMAT, "headwayMax": FREQUENT_MIN, "routes": routes,
                                         "stopNames": names_by_stop}, separators=(",", ":")))
    summary = {
        "source": source, "file": FILE, "headwayMax": FREQUENT_MIN, "middayHours": [MIDDAY[0] // 3600, MIDDAY[1] // 3600],
        "amHours": [AM_PEAK[0] // 3600, AM_PEAK[1] // 3600], "feeds": infos, "skipped": skipped,
        "routes": len(routes), "lengthKm": round(length / 1000.0, 1), "stops": len(stop_pos), "byMode": by_mode,
        "attribution": "; ".join(dict.fromkeys(i["attribution"] for i in infos)),
        "note": ("Routes with a median midday (10:00-15:00) headway of 20 minutes or less on a representative weekday, from agency GTFS "
                 "schedules; a frequent stop is one such a route serves at that headway. Headways are scheduled, not observed."),
    }
    manifest["fields"] = kept + list(new)
    manifest["transit"] = summary
    mf_path.write_text(json.dumps(manifest, indent=1))
    inside = int((new["d_freq"] <= 400).sum())
    print(f"[transit] {slug}: {source}, {len(routes)} frequent routes, {summary['lengthKm']} km, {len(stop_pos)} stops; "
          f"{inside} cells within 400 m" + (f"; skipped {skipped}" if skipped else ""))
    return summary


def main() -> None:
    from .cli import PRESETS

    ap = argparse.ArgumentParser(description="Add today's frequent transit (frequent.json, d_freq, freq_stops) to existing city bundles")
    ap.add_argument("--city", choices=sorted(PRESETS), help="One preset city")
    ap.add_argument("--all", action="store_true", help="Every preset city")
    ap.add_argument("--osm", action="store_true", help="Use the OpenStreetMap fallback instead of GTFS (for --city)")
    ap.add_argument("--out", default="web/public/data", type=Path)
    ap.add_argument("--cache", default=".cache", type=Path)
    a = ap.parse_args()
    slugs = list(PRESETS) if a.all else [a.city or "boulder"]
    failed = []
    for slug in slugs:
        try:
            add_transit(slug, a.out, a.cache, osm=a.osm)
        except Exception as e:  # noqa: BLE001 - report every city, leave a failed one untouched
            failed.append(slug)
            print(f"[transit] {slug} FAILED: {type(e).__name__}: {e}")
    if failed:
        raise SystemExit(f"transit failed for: {', '.join(failed)}")


if __name__ == "__main__":
    main()
