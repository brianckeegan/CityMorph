"""Everyday amenities by function, for the 15-minute city overlay (issue #129).

The pipeline already downloads shops, offices and a list of amenities (``fetch_osm``'s ``pois`` layer) and collapses them to one
``poi`` count per cell. This module sorts the same features by what a resident uses them for, and counts each kind per
cell, so the app can measure travel time to a grocery store or a pharmacy rather than to "something commercial":

==========  ===================================================================================  ============
field       OpenStreetMap tags                                                                   app function
==========  ===================================================================================  ============
am_grocery  ``shop`` supermarket, convenience, greengrocer, grocery, bakery, butcher, deli,       commerce
            general, farm; ``amenity=marketplace``
am_pharmacy ``amenity=pharmacy``; ``shop=chemist``                                                health care
am_clinic   ``amenity`` clinic, doctors, dentist; ``healthcare`` clinic, doctor, dentist,         health care
            centre
am_library  ``amenity=library``                                                                   education
am_food     ``amenity`` cafe, restaurant, fast_food, bar, pub, ice_cream, food_court             recreation
am_culture  ``amenity`` cinema, theatre, arts_centre, community_centre                            recreation
==========  ===================================================================================  ============

Schools, hospitals and parks keep their own fields (``school``, ``d_hospital_*``, ``park``, ``open``). A feature counts once, in
the first kind it matches, and is placed by its representative point. Reading no new data from OpenStreetMap keeps the
existing ``poi`` field, the activity centers and every other field exactly as they were.
"""

from __future__ import annotations

import geopandas as gpd
import numpy as np
import pandas as pd

#: Field name -> {OSM key: values}. Order matters: a feature counts in the first kind that matches.
KINDS: dict[str, dict[str, frozenset[str]]] = {
    "am_grocery": {
        "shop": frozenset({"supermarket", "convenience", "greengrocer", "grocery", "bakery", "butcher", "deli",
                           "general", "farm"}),
        "amenity": frozenset({"marketplace"}),
    },
    "am_pharmacy": {"amenity": frozenset({"pharmacy"}), "shop": frozenset({"chemist"})},
    "am_clinic": {
        "amenity": frozenset({"clinic", "doctors", "dentist"}),
        "healthcare": frozenset({"clinic", "doctor", "dentist", "centre"}),
    },
    "am_library": {"amenity": frozenset({"library"})},
    "am_food": {"amenity": frozenset({"cafe", "restaurant", "fast_food", "bar", "pub", "ice_cream", "food_court"})},
    "am_culture": {"amenity": frozenset({"cinema", "theatre", "arts_centre", "community_centre"})},
}

#: The app function each field feeds (web/src/sim/overlays/access.ts reads the fields by name).
FUNCTION = {
    "am_grocery": "commerce", "am_pharmacy": "health", "am_clinic": "health",
    "am_library": "education", "am_food": "recreation", "am_culture": "recreation",
}


def _tag(gdf: gpd.GeoDataFrame, key: str) -> pd.Series:
    if key not in gdf:
        return pd.Series(pd.NA, index=gdf.index, dtype="string")
    return gdf[key].astype("string").str.lower()


def classify(pois: gpd.GeoDataFrame) -> pd.Series:
    """The field each feature counts in (``<NA>`` for the rest), by the first kind it matches."""
    kind = pd.Series(pd.NA, index=pois.index, dtype="string")
    for name, tags in KINDS.items():
        hit = pd.Series(False, index=pois.index)
        for key, values in tags.items():
            hit |= _tag(pois, key).isin(values).fillna(False)
        kind = kind.mask(hit & kind.isna(), name)
    return kind


def cell_counts(pois: gpd.GeoDataFrame, origin: tuple[float, float], cell: float, nx: int, ny: int) -> dict[str, np.ndarray]:
    """Per-cell counts of each kind, ``nx * ny`` float32 arrays (row-major, south first, as every other field).

    ``origin`` is the south-west corner of the extent; features outside it are ignored.
    """
    n = nx * ny
    out = {name: np.zeros(n, np.float32) for name in KINDS}
    if not len(pois):
        return out
    kind = classify(pois)
    pts = pois.geometry.representative_point()
    col = ((pts.x - origin[0]) // cell).astype(int).to_numpy()
    row = ((pts.y - origin[1]) // cell).astype(int).to_numpy()
    inside = (col >= 0) & (col < nx) & (row >= 0) & (row < ny)
    for name in KINDS:
        pick = inside & (kind == name).fillna(False).to_numpy()
        np.add.at(out[name], row[pick] * nx + col[pick], 1)
    return out
