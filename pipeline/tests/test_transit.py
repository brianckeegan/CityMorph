"""Tests for today's frequent transit (run from the repo root: PYTHONPATH=pipeline pytest pipeline)."""

import json
import zipfile
from datetime import date

import numpy as np
import pandas as pd
import pytest
from pyproj import Transformer

from citymorph_pipeline import transit

CRS = "EPSG:32613"
ORIGIN = (475000.0, 4425000.0)
SIZE = (2000.0, 2000.0)
TO_LL = Transformer.from_crs(CRS, 4326, always_xy=True)


def ll(x, y):
    """Local meters (from ORIGIN) as lon, lat."""
    return TO_LL.transform(ORIGIN[0] + x, ORIGIN[1] + y)


def hhmm(sec):
    return f"{int(sec // 3600):02d}:{int(sec % 3600 // 60):02d}:{int(sec % 60):02d}"


def table(rows, cols):
    return "\n".join([",".join(cols)] + [",".join(str(v) for v in r) for r in rows]) + "\n"


def make_feed(path, with_shapes=True):
    """A week of service on a street running west to east. Route A: every 15 minutes all day. Route B: every 30. Route C: a
    single trip repeated every 10 minutes by frequencies.txt. Stops s1..s3 are inside the extent; s4 is far outside."""
    stops = {"s1": (200, 1000), "s2": (1000, 1000), "s3": (1800, 1000)}
    lon4, lat4 = ll(0, 0)
    far = (lon4 + 2.0, lat4)
    st_rows = [[k, k, f"{ll(*v)[1]:.6f}", f"{ll(*v)[0]:.6f}"] for k, v in stops.items()] + [["s4", "s4", f"{far[1]:.6f}", f"{far[0]:.6f}"]]
    trips, times = [], []
    for route, step in (("A", 15 * 60), ("B", 30 * 60)):
        for k, dep in enumerate(range(6 * 3600, 20 * 3600, step)):
            tid = f"{route}{k}"
            trips.append([route, "wk", tid, "0", "shp" if with_shapes else ""])
            for j, s in enumerate(("s4", "s1", "s2", "s3")):
                times.append([tid, hhmm(dep + 120 * j), hhmm(dep + 120 * j), s, j + 1])
    trips.append(["C", "wk", "C0", "0", ""])
    for j, s in enumerate(("s1", "s2", "s3")):
        times.append(["C0", hhmm(8 * 3600 + 60 * j), hhmm(8 * 3600 + 60 * j), s, j + 1])
    shape = [(-1000, 1000), (3000, 1000)]  # runs past the extent on both sides
    shp_rows = [["shp", f"{ll(*p)[1]:.6f}", f"{ll(*p)[0]:.6f}", i] for i, p in enumerate(shape)]
    with zipfile.ZipFile(path, "w") as z:
        z.writestr("agency.txt", table([["1", "Test Transit"]], ["agency_id", "agency_name"]))
        z.writestr("stops.txt", table(st_rows, ["stop_id", "stop_name", "stop_lat", "stop_lon"]))
        z.writestr("routes.txt", table([["A", "1", "Alpha", "3", "00AA55"], ["B", "2", "Beta", "3", ""], ["C", "3", "Gamma", "0", "FF0000"]],
                                       ["route_id", "agency_id", "route_long_name", "route_type", "route_color"]).replace(",1,", ",1,"))
        z.writestr("trips.txt", table(trips, ["route_id", "service_id", "trip_id", "direction_id", "shape_id"]))
        z.writestr("stop_times.txt", table(times, ["trip_id", "arrival_time", "departure_time", "stop_id", "stop_sequence"]))
        z.writestr("frequencies.txt", table([["C0", hhmm(8 * 3600), hhmm(18 * 3600), 600]], ["trip_id", "start_time", "end_time", "headway_secs"]))
        z.writestr("calendar.txt", table([["wk", 1, 1, 1, 1, 1, 0, 0, "20261201", "20261231"]],
                                         ["service_id", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday", "start_date", "end_date"]))
        z.writestr("calendar_dates.txt", table([["wk", "20261201", 2]], ["service_id", "date", "exception_type"]))
        if with_shapes:
            z.writestr("shapes.txt", table(shp_rows, ["shape_id", "shape_pt_lat", "shape_pt_lon", "shape_pt_sequence"]))


FEED = transit.Feed("test-1", "Test Transit", "CC0", "Schedule data: Test Transit", "https://example.invalid/gtfs.zip")


def lonlat_box():
    xs, ys = zip(*[ll(x, y) for x in (0, SIZE[0]) for y in (0, SIZE[1])], strict=True)
    return min(xs), min(ys), max(xs), max(ys)


def test_headway_is_the_median_gap_inside_the_period():
    t = np.arange(10 * 3600, 15 * 3600, 600.0)
    assert transit.headway(t, transit.MIDDAY) == 10.0
    # A gap is not the median: three 10-minute gaps and one hour leave 10.
    gappy = np.array([10, 10.1667, 10.3333, 10.5, 11.5]) * 3600
    assert transit.headway(gappy, transit.MIDDAY) == pytest.approx(10.0, abs=0.01)
    assert transit.headway(t[:2], transit.MIDDAY) is None  # two departures are one gap: not enough
    assert transit.headway(np.arange(16 * 3600, 20 * 3600, 600.0), transit.MIDDAY) is None  # nothing in the period


def test_departures_within_a_minute_count_once():
    t = np.array([10.0, 10.0, 10.5, 10.5, 11.0, 11.0]) * 3600
    assert transit.headway(t, transit.MIDDAY) == 30.0
    assert len(transit.dedupe(np.array([0.0, 30.0, 61.0, 100.0]))) == 2


def test_the_threshold_is_twenty_minutes_inclusive():
    assert transit.is_frequent(20.0) and transit.is_frequent(7.5)
    assert not transit.is_frequent(20.5) and not transit.is_frequent(None)


def test_representative_day_skips_a_holiday_and_is_a_midweek_day():
    cal = pd.DataFrame([["wk", "1", "1", "1", "1", "1", "0", "0", "20261201", "20261231"]],
                       columns=["service_id", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday", "start_date", "end_date"])
    ex = pd.DataFrame([["wk", "20261201", "2"], ["hol", "20261202", "1"]], columns=["service_id", "date", "exception_type"])
    by_day = transit.services_by_day(cal, ex)
    assert date(2026, 12, 1) not in by_day  # removed
    assert by_day[date(2026, 12, 2)] == frozenset({"wk", "hol"})  # a one-off schedule
    day, services = transit.representative_day(by_day)
    assert day.weekday() in (1, 2, 3) and services == frozenset({"wk"}) and day == date(2026, 12, 3)


def test_frequencies_expand_a_trip_into_departures():
    times = pd.DataFrame({"trip_id": ["t"] * 3, "stop_id": ["a", "b", "c"], "t": [28800.0, 28860.0, 28920.0]})
    freq = pd.DataFrame({"trip_id": ["t"], "start": [28800.0], "end": [30600.0], "step": [600.0]})
    out = transit.expand_frequencies(times, freq)
    at_b = np.sort(out[out["stop_id"] == "b"]["t"].to_numpy())
    assert len(at_b) == 3 and list(np.diff(at_b)) == [600.0, 600.0] and at_b[0] == 28860.0


@pytest.mark.parametrize("with_shapes", [True, False])
def test_frequent_routes_from_a_synthetic_feed(tmp_path, with_shapes):
    z = tmp_path / "f.zip"
    make_feed(z, with_shapes)
    res = transit.analyze_feed(z, FEED, lonlat_box(), CRS, ORIGIN, SIZE)
    assert res is not None
    by = {r["id"]: r for r in res.routes}
    assert set(by) == {"test-1:A", "test-1:C"}  # B runs every 30 minutes
    a, c = by["test-1:A"], by["test-1:C"]
    assert a["midday"] == 15.0 and a["am"] == 15.0 and a["mode"] == "bus" and a["color"] == "#00aa55"
    assert a["short"] == "" and a["long"] == "Alpha" and a["agency"] == "Test Transit"
    assert c["midday"] == 10.0 and c["mode"] == "tram" and c["color"] == "#ff0000"  # repeated by frequencies.txt
    assert [s[0] for s in a["stops"]] == ["test-1:s1", "test-1:s2", "test-1:s3"]  # s4 is outside the extent
    assert res.info["serviceDay"] == "2026-12-02" and res.info["frequentRoutes"] == 2
    # Everything is in local meters inside the extent, whether it came from a shape or from the stops.
    for r in res.routes:
        pts = np.array([p for line in r["lines"] for p in line], float)
        assert pts.min() >= 0 and pts[:, 0].max() <= SIZE[0] and pts[:, 1].max() <= SIZE[1]
        assert abs(pts[:, 1] - 1000).max() <= 2  # the street is y = 1000 m
    if with_shapes:  # the shape ran from x = -1000 to 3000: clipped to the extent's edges
        xs = np.array([p[0] for line in a["lines"] for p in line])
        assert xs.min() == 0 and xs.max() == SIZE[0]


def test_clipping_converts_to_local_meters_and_drops_what_is_outside():
    inside = transit.clip_local(transit.LineString([ll(100, 100), ll(500, 100)]), CRS, ORIGIN, SIZE)
    assert inside.length == pytest.approx(400, abs=0.5) and inside.bounds[0] == pytest.approx(100, abs=0.5)
    assert transit.clip_local(transit.LineString([ll(3000, 100), ll(3500, 100)]), CRS, ORIGIN, SIZE).is_empty


def test_a_return_direction_on_the_same_street_adds_nothing():
    a = transit.LineString([(0, 0), (1000, 0)])
    back = transit.LineString([(1000, 5), (0, 5)])
    branch = transit.LineString([(500, 0), (500, 800)])
    kept = transit.merge_shapes([a, back, branch])
    assert sum(p.length for p in kept) == pytest.approx(1800, abs=30)


def test_osm_interval_tag_and_fallback_routes():
    assert transit.parse_interval("15") == 15 and transit.parse_interval("00:20") == 20 and transit.parse_interval("00:10:30") == 10.5
    assert transit.parse_interval("20 min") == 20 and transit.parse_interval("rush hours") is None
    lon0, lat0 = ll(100, 1000)
    lon1, lat1 = ll(1900, 1000)
    geom = [{"lat": lat0, "lon": lon0}, {"lat": lat1, "lon": lon1}]

    def rel(i, interval):
        return {"type": "relation", "id": i, "tags": {"route": "tram", "interval": interval, "ref": "T", "colour": "#2255cc"},
                "members": [{"type": "way", "ref": 1, "role": "", "geometry": geom},
                            {"type": "node", "ref": 9, "role": "stop", "lat": lat0, "lon": lon0}]}

    res = transit.analyze_osm({"elements": [rel(1, "10"), rel(2, "30")]}, CRS, ORIGIN, SIZE)
    assert [r["id"] for r in res.routes] == ["osm:r1"]
    r = res.routes[0]
    assert r["mode"] == "tram" and r["midday"] == 10.0 and r["am"] is None and r["color"] == "#2255cc"
    assert r["stops"][0][0] == "osm:n9" and r["stops"][0][1] == pytest.approx(100, abs=1)


def test_mode_names():
    assert [transit.mode_name(t) for t in (0, 1, 2, 3, 11, 700, 109, 900)] == ["tram", "metro", "rail", "bus", "trolleybus", "bus", "rail", "tram"]


def test_cell_fields_count_frequent_stops_and_mark_unreachable_cells():
    f = transit.cell_fields([(50, 50), (60, 70), (150, 50)], np.array([120.0], np.float32), np.array([5]), 3, 2, 100.0)
    assert f["freq_stops"].tolist() == [2, 1, 0, 0, 0, 0]
    assert f["d_freq"][5] == 120 and (np.delete(f["d_freq"], 5) == 65535).all()


def test_add_transit_is_idempotent_and_keeps_the_other_fields(tmp_path, monkeypatch):
    from citymorph_pipeline import fetch, network

    nx = ny = 20
    root = tmp_path / "out" / "toy"
    root.mkdir(parents=True)
    city = np.ones(nx * ny, np.float32)
    elev = np.arange(nx * ny, dtype=np.float32)
    np.concatenate([city, elev]).astype("<f4").tofile(root / "cells.bin")
    manifest = {"name": "Toy", "place": "Toy, Colorado, USA", "slug": "toy", "crs": CRS,
                "extent": [ORIGIN[0], ORIGIN[1], ORIGIN[0] + SIZE[0], ORIGIN[1] + SIZE[1]],
                "cellSize": 100.0, "nx": nx, "ny": ny, "fields": ["city", "elev"]}
    (root / "manifest.json").write_text(json.dumps(manifest))
    cache = tmp_path / "cache"
    (cache / "gtfs").mkdir(parents=True)
    make_feed(cache / "gtfs" / f"{FEED.id}.zip")
    monkeypatch.setattr(fetch, "fetch_graph", lambda *a, **k: None)
    monkeypatch.setattr(fetch, "configure_osmnx", lambda *a, **k: None)
    monkeypatch.setattr(network, "walk_edges", lambda G: None)
    # A stand-in for the walk network: straight-line distance to the nearest stop.
    monkeypatch.setattr(network, "cost_matrix", lambda edges, o, d, threshold, k=None: np.minimum(
        np.hypot(o.x.to_numpy()[:, None] - d.x.to_numpy()[None, :], o.y.to_numpy()[:, None] - d.y.to_numpy()[None, :]), 65535).astype(np.uint16))

    def run():
        s = transit.add_transit("toy", tmp_path / "out", cache, feeds=[FEED])
        return s, (root / "cells.bin").read_bytes(), (root / "frequent.json").read_bytes(), (root / "manifest.json").read_bytes()

    first = run()
    second = run()
    assert first[1:] == second[1:] and first[0] == second[0]
    m = json.loads((root / "manifest.json").read_text())
    assert m["fields"] == ["city", "elev", "d_freq", "freq_stops"]
    cells = np.fromfile(root / "cells.bin", dtype="<f4").reshape(4, nx * ny)
    assert (cells[1] == elev).all()  # the other fields are untouched
    assert cells[3].sum() == 3  # three frequent stops (s1 to s3), one per cell
    assert m["transit"]["routes"] == 2 and m["transit"]["source"] == "gtfs" and m["transit"]["feeds"][0]["serviceDay"] == "2026-12-02"
    out = json.loads((root / "frequent.json").read_text())
    assert out["headwayMax"] == 20 and {r["id"] for r in out["routes"]} == {"test-1:A", "test-1:C"}


def test_the_service_span_comes_from_whatever_calendar_the_feed_has():
    cal = pd.DataFrame({"start_date": ["20261001", "20261105"], "end_date": ["20261201", "20270101"]})
    ex = pd.DataFrame({"date": ["20260901", "20260905"]})
    info = pd.DataFrame({"feed_start_date": ["20250911"], "feed_end_date": ["20260131"]})
    assert transit.service_span(cal, ex, info) == ("20261001", "20270101")
    assert transit.service_span(None, ex, info) == ("20260901", "20260905")
    assert transit.service_span(None, None, info) == ("20250911", "20260131")
    assert transit.service_span(None, None, None) == ("", "")
