"""Regional "gateways": the places beyond the study area that transit should connect to.

The modeling extent is the city plus a margin, too small to hold the neighboring towns, the
airport or the big university across the county line. Each such destination is reduced to a point
on the extent's edge (where the straight line from the city's center to the destination leaves
the extent) with a gravity weight: the people and jobs it holds, discounted by distance. A place
that is inside the extent but outside the city (a suburb, an airport just past the limits) is
used where it is. The transit generators treat gateways as external zones, attractors and sinks.
"""

from __future__ import annotations

import geopandas as gpd
import numpy as np
import pandas as pd
from shapely.geometry import box

RADIUS_M = 40_000.0  # destinations within this distance of the city's center
DECAY_M = 10_000.0  # gravity: weight / (1 + distance / DECAY_M) ** 2
MAX_GATEWAYS = 24
MERGE_M = 800.0  # same-kind destinations closer than this are one gateway
JOBS_PER_RESIDENT = 0.5  # a place's attraction is its residents plus the jobs they imply
# Residents-equivalents for destinations that have no population tag.
DEFAULT_POP = {"city": 60_000.0, "town": 8_000.0, "village": 1_500.0}
KIND_WEIGHT = {"airport": 15_000.0, "university": 6_000.0, "station": 2_500.0, "park_ride": 1_200.0}
KIND_LABEL = {"place": "Place", "airport": "Airport", "university": "University",
              "station": "Rail station", "park_ride": "Park-and-ride"}
# OSM tags to download; the downloader keeps only these columns.
TAGS = {"place": ["city", "town", "village"], "aeroway": ["aerodrome"], "amenity": ["university"],
        "railway": ["station"], "park_ride": True}


def classify_sources(feats: gpd.GeoDataFrame) -> gpd.GeoDataFrame:
    """Reduce raw OSM features to points with ``kind`` ("place", "airport", "university", "station",
    "park_ride"), ``name`` and ``population`` (residents-equivalent for non-places: ``attraction``).

    Airports need an IATA code (general aviation fields carry no regional traffic), places are
    towns and cities (villages only with a population tag of 2,000 or more), stations are railway
    stations (not subway or tram stops) and park-and-rides are ``park_ride`` other than "no".
    """
    def col(name: str) -> pd.Series:
        return feats[name].astype("string") if name in feats else pd.Series(pd.NA, index=feats.index, dtype="string")

    place, aeroway, amenity, railway, ride = (col(c) for c in ("place", "aeroway", "amenity", "railway", "park_ride"))
    iata, pop_tag, station = col("iata"), col("population"), col("station")
    pop = pd.to_numeric(pop_tag.str.replace(r"[ ,]", "", regex=True), errors="coerce")
    kind = pd.Series(pd.NA, index=feats.index, dtype="object")
    kind[place.isin(["city", "town"]).fillna(False)] = "place"
    kind[(place.eq("village") & (pop >= 2000)).fillna(False)] = "place"
    kind[(aeroway.eq("aerodrome") & iata.notna()).fillna(False)] = "airport"
    kind[amenity.eq("university").fillna(False)] = "university"
    kind[(railway.eq("station") & ~station.isin(["subway", "light_rail", "tram"])).fillna(False)] = "station"
    kind[(ride.notna() & ~ride.eq("no")).fillna(False)] = "park_ride"
    out = feats.copy()
    out["kind"] = kind
    out = out[out["kind"].notna()].copy()
    out["geometry"] = out.geometry.representative_point()
    p = pop.reindex(out.index)
    default = col("place").reindex(out.index).map(DEFAULT_POP).astype(float)
    out["population"] = np.where(out["kind"].eq("place"), p.fillna(default), np.nan).astype(float)
    out["attraction"] = np.where(out["kind"].eq("place"), out["population"] * (1 + JOBS_PER_RESIDENT),
                                 out["kind"].map(KIND_WEIGHT).astype(float))
    names = col("name").reindex(out.index)
    out["name"] = names.fillna(out["kind"].map(KIND_LABEL))
    return out[["kind", "name", "population", "attraction", "geometry"]].reset_index(drop=True)


def edge_point(extent: tuple[float, float, float, float], center: tuple[float, float],
               target: tuple[float, float]) -> tuple[float, float]:
    """Where the straight line from ``center`` toward ``target`` leaves the extent."""
    xmin, ymin, xmax, ymax = extent
    dx, dy = target[0] - center[0], target[1] - center[1]
    ts = []
    if dx > 0:
        ts.append((xmax - center[0]) / dx)
    elif dx < 0:
        ts.append((xmin - center[0]) / dx)
    if dy > 0:
        ts.append((ymax - center[1]) / dy)
    elif dy < 0:
        ts.append((ymin - center[1]) / dy)
    t = min(ts) if ts else 0.0
    return center[0] + dx * t, center[1] + dy * t


def compute_gateways(sources: gpd.GeoDataFrame, extent: tuple[float, float, float, float],
                     center: tuple[float, float], city, radius: float = RADIUS_M,
                     max_n: int = MAX_GATEWAYS) -> list[dict]:
    """Gateways from classified sources: ``{name, x, y, weight, kind, distanceKm, inside}`` with
    x, y in meters east/north of the extent's south-west corner.

    A source is dropped when it is inside the city (it is the city's own destination), farther than
    ``radius`` from ``center``, or a duplicate of a nearer one of the same kind and name.
    """
    xmin, ymin, xmax, ymax = extent
    ext = box(*extent)
    rows = []
    for kind, name, attraction, geom in zip(sources["kind"], sources["name"], sources["attraction"],
                                            sources.geometry, strict=True):
        d = float(np.hypot(geom.x - center[0], geom.y - center[1]))
        if d > radius or city.contains(geom) or not np.isfinite(attraction):
            continue
        inside = bool(ext.contains(geom))
        x, y = (geom.x, geom.y) if inside else edge_point(extent, center, (geom.x, geom.y))
        rows.append({"name": str(name), "kind": kind, "d": d, "inside": inside, "x": x, "y": y,
                     "weight": float(attraction) / (1 + d / DECAY_M) ** 2})
    rows.sort(key=lambda r: -r["weight"])
    kept: list[dict] = []
    for r in rows:  # the strongest first; later near-duplicates (several buildings of one campus) fold in
        dup = next((k for k in kept if k["kind"] == r["kind"] and
                    (k["name"] == r["name"] or np.hypot(k["x"] - r["x"], k["y"] - r["y"]) < MERGE_M)), None)
        if dup is None:
            kept.append(r)
    kept = kept[:max_n]
    return [{"name": r["name"], "x": round(r["x"] - xmin, 1), "y": round(r["y"] - ymin, 1),
             "weight": round(r["weight"], 1), "kind": r["kind"], "distanceKm": round(r["d"] / 1000, 1),
             "inside": r["inside"]} for r in kept]


def search_polygon(extent: tuple[float, float, float, float], crs: str, radius: float = RADIUS_M):
    """The extent grown by ``radius`` on every side, in lon/lat."""
    return gpd.GeoDataFrame(geometry=[box(*extent).buffer(radius, join_style=2)], crs=crs).to_crs(4326).geometry.iloc[0]


def center_of(boundary: gpd.GeoDataFrame) -> tuple[float, float]:
    c = boundary.geometry.union_all().centroid
    return float(c.x), float(c.y)
