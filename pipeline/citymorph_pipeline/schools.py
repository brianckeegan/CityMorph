"""School grounds: land that is public, hard to replace and needed more as a city grows.

Sources: ``amenity=school``, ``amenity=kindergarten`` and ``amenity=college`` features (colleges
that are part of a university are left to the campus mask), and ``landuse=education`` polygons
that contain a school. A school mapped only as a point gets a typical site: about 2 ha for an
elementary school, 5 ha for a middle school and 10 ha for a high school, from ``isced:level`` or
the name when present.
"""

from __future__ import annotations

import geopandas as gpd
import numpy as np
import pandas as pd

POLYS = ("Polygon", "MultiPolygon")
SITE_HA = {"elementary": 2.0, "middle": 5.0, "high": 10.0, "kindergarten": 0.5, "other": 3.0}
_NAME_KINDS = (
    ("kindergarten", ("kindergarten", "preschool", "pre-school", "montessori", "early learning")),
    ("high", ("high school", "senior high", " high", "academy", "preparatory", "college prep")),
    ("middle", ("middle school", "junior high", "intermediate")),
    ("elementary", ("elementary", "primary", "grade school", "school")),
)


def site_kind(amenity: str | None, name: str | None, isced: str | None) -> str:
    """Typical-site class of a school from its tags."""
    amenity, name, isced = (None if pd.isna(v) else v for v in (amenity, name, isced))
    if amenity == "kindergarten":
        return "kindergarten"
    levels = [int(x) for x in str(isced or "").replace(",", ";").split(";") if x.strip().isdigit()]
    if levels:
        top = max(levels)
        return "elementary" if top <= 1 else "middle" if top == 2 else "high"
    nm = f" {str(name or '').lower()}"
    for kind, words in _NAME_KINDS:
        if any(w in nm for w in words):
            return kind
    return "other"


def site_radius(kind: str) -> float:
    """Radius (m) of a disk with the site's typical area."""
    return float(np.sqrt(SITE_HA[kind] * 10_000.0 / np.pi))


def _text(gdf: gpd.GeoDataFrame, name: str) -> pd.Series:
    return gdf[name].astype("string") if name in gdf else pd.Series(pd.NA, index=gdf.index, dtype="string")


def classify_schools(svc: gpd.GeoDataFrame, landuse: gpd.GeoDataFrame) -> tuple[gpd.GeoDataFrame, gpd.GeoDataFrame]:
    """(grounds, schools): the protected polygons, and one row per school with its name.

    Universities are not schools: a college inside or overlapping a university campus
    (``amenity=university``, or ``landuse=education`` holding a university) is dropped.
    """
    crs = svc.crs if svc.crs else landuse.crs
    empty = gpd.GeoDataFrame({"name": []}, geometry=[], crs=crs)
    if not len(svc):
        return empty, empty
    amenity = _text(svc, "amenity").str.lower()
    pick = svc[amenity.isin(["school", "kindergarten", "college"]).fillna(False)].copy()
    if not len(pick):
        return empty, empty
    lu_am = _text(landuse, "amenity").str.lower() if len(landuse) else pd.Series(dtype="string")
    unis = landuse[lu_am.eq("university").fillna(False)] if len(landuse) else landuse
    uni_union = unis.geometry.union_all() if len(unis) else None
    # Universities mapped as points in the services layer would not matter: only polygons count.
    if uni_union is not None:
        pt = pick.geometry.representative_point()
        pick = pick[~(pt.within(uni_union) | pick.geometry.intersects(uni_union) & pick.geometry.geom_type.isin(POLYS)
                      & (pick.geometry.intersection(uni_union).area > 0.5 * pick.geometry.area))]
    if not len(pick):
        return empty, empty
    kinds = [site_kind(a, n, i) for a, n, i in zip(_text(pick, "amenity").str.lower(), _text(pick, "name"),
                                                  _text(pick, "isced:level"), strict=True)]
    pick["name"] = _text(pick, "name").to_numpy()
    is_poly = pick.geometry.geom_type.isin(POLYS).to_numpy()
    geoms = [g if poly else g.buffer(site_radius(k))
             for g, poly, k in zip(pick.geometry, is_poly, kinds, strict=True)]
    # A point inside a mapped school polygon is the same school.
    schools = gpd.GeoDataFrame({"name": pick["name"].to_numpy()}, geometry=geoms, crs=crs)
    polys = schools[is_poly]
    if len(polys):
        dup = [(not poly) and bool(polys.geometry.intersects(g.centroid).any()) for g, poly in zip(schools.geometry, is_poly, strict=True)]
        schools = schools[~np.array(dup)]
    schools = schools.reset_index(drop=True)
    grounds = [schools[["geometry"]]]
    edu = landuse[_text(landuse, "landuse").str.lower().eq("education").fillna(False) &
                  landuse.geometry.geom_type.isin(POLYS)] if len(landuse) else landuse
    if len(edu):
        if uni_union is not None:
            edu = edu[~edu.geometry.representative_point().within(uni_union)]
        hit = gpd.sjoin(edu[["geometry"]], schools[["geometry"]], predicate="intersects").index.unique()
        grounds.append(edu.loc[hit][["geometry"]])
    return pd.concat(grounds, ignore_index=True).set_geometry("geometry", crs=crs), schools
