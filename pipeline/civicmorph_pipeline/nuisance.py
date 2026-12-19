"""Nuisance land uses: places that are bad neighbors for homes.

Each category becomes a pair of distance fields (``d_<cat>_min``/``d_<cat>_max``) so the app
can apply any buffer without a rebuild. The filters below decide what counts.
"""

from __future__ import annotations

import geopandas as gpd
import pandas as pd

CATEGORIES = ("industry", "airport", "port", "landfill", "wastewater", "power")
LABELS = {"industry": "Industrial land", "airport": "Airports", "port": "Seaports and river ports",
          "landfill": "Landfills", "wastewater": "Wastewater plants", "power": "Power plants"}
# Airfields with less runway than this (heliports, private strips) are not treated as airports.
MIN_RUNWAY_M = 600.0
# Power plants that are quiet, clean neighbors; plants with no source tag count when large.
CLEAN_SOURCES = {"solar", "wind", "hydro", "battery"}
MIN_UNKNOWN_PLANT_M2 = 10_000.0
# Sewer lift stations are sometimes tagged as treatment plants; real plants are larger.
MIN_WASTEWATER_M2 = 5_000.0
POLYS = ("Polygon", "MultiPolygon")
LINES = ("LineString", "MultiLineString")


def _col(gdf: gpd.GeoDataFrame, name: str) -> pd.Series:
    if name in gdf:
        return gdf[name].astype("string").str.lower()
    return pd.Series(pd.NA, index=gdf.index, dtype="string")


def _is(gdf: gpd.GeoDataFrame, name: str, values) -> pd.Series:
    return _col(gdf, name).isin(values).fillna(False).astype(bool)


def _runway_length(geom) -> float:
    """Length of a runway drawn as a line, or the long side of one drawn as a polygon."""
    if geom.geom_type in LINES:
        return float(geom.length)
    rect = geom.minimum_rotated_rectangle
    xs, ys = rect.exterior.coords.xy
    sides = [((xs[i + 1] - xs[i]) ** 2 + (ys[i + 1] - ys[i]) ** 2) ** 0.5 for i in range(2)]
    return float(max(sides))


def classify(nz: gpd.GeoDataFrame, landuse: gpd.GeoDataFrame) -> dict[str, gpd.GeoDataFrame]:
    """Polygons for each category in ``CATEGORIES`` (projected, meters)."""
    empty = gpd.GeoDataFrame(geometry=[], crs=nz.crs if nz.crs else landuse.crs)
    out = {c: empty for c in CATEGORIES}
    poly = nz.geometry.geom_type.isin(POLYS) if len(nz) else pd.Series(dtype=bool)

    def pick(mask: pd.Series) -> gpd.GeoDataFrame:
        return nz[mask & poly][["geometry"] + (["name"] if "name" in nz else [])].reset_index(drop=True)

    if len(nz):
        aerodromes = pick(_is(nz, "aeroway", ["aerodrome"]))
        runways = nz[_is(nz, "aeroway", ["runway"])]
        if len(aerodromes) and len(runways):
            lengths = runways.geometry.apply(_runway_length)
            joined = gpd.sjoin(gpd.GeoDataFrame({"len": lengths.to_numpy()}, geometry=runways.geometry.values,
                                                crs=nz.crs), aerodromes, predicate="intersects")
            total = joined.groupby("index_right")["len"].sum()
            aerodromes = aerodromes.loc[total[total >= MIN_RUNWAY_M].index].reset_index(drop=True)
        else:
            aerodromes = aerodromes.iloc[0:0]
        out["airport"] = aerodromes
        out["port"] = pick(_is(nz, "landuse", ["port"]) | _is(nz, "industrial", ["port"]))
        out["landfill"] = pick(_is(nz, "landuse", ["landfill"]))
        out["wastewater"] = pick(_is(nz, "man_made", ["wastewater_plant"]) & (nz.geometry.area >= MIN_WASTEWATER_M2))
        plant = _is(nz, "power", ["plant"])
        source = _col(nz, "plant:source").fillna("")
        clean = source.str.split(";").apply(lambda xs: bool(xs) and all(x.strip() in CLEAN_SOURCES for x in xs))
        clean = clean & source.ne("")
        clean |= _is(nz, "plant:method", ["photovoltaic", "wind_turbine"]) | _is(nz, "location", ["roof", "rooftop"])
        unknown_small = source.eq("") & (nz.geometry.area < MIN_UNKNOWN_PLANT_M2)
        out["power"] = pick(plant & ~clean & ~unknown_small)
        works = pick(_is(nz, "man_made", ["works"]))
    else:
        works = empty
    industrial = landuse[_is(landuse, "landuse", ["industrial"]) & landuse.geometry.geom_type.isin(POLYS)]
    out["industry"] = gpd.GeoDataFrame(
        pd.concat([industrial[["geometry"]], works[["geometry"]]], ignore_index=True),
        geometry="geometry", crs=landuse.crs)
    return out
