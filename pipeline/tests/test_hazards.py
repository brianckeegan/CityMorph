"""Tests for the hazard and nuisance inputs (run from the repo root: PYTHONPATH=pipeline pytest pipeline)."""

import geopandas as gpd
import numpy as np
from shapely.geometry import LineString, box

from civicmorph_pipeline import fetch, nuisance, raster

CRS = "EPSG:32613"


def frame(rows):
    """GeoDataFrame from dicts of OSM tags plus 'geometry', with every tag as a string column."""
    gdf = gpd.GeoDataFrame(rows, geometry="geometry", crs=CRS)
    for c in gdf.columns:
        if c != "geometry":
            gdf[c] = gdf[c].astype("string")
    return gdf


def test_noise_tiles_decode_to_band_lower_bounds():
    rgba = np.zeros((2, 5, 4), np.uint8)
    rgba[0, 0] = (255, 193, 7, 255)  # 45.0 - 49.9
    rgba[0, 1] = (255, 51, 153, 255)  # 60.0 - 69.9
    rgba[0, 2] = (0, 0, 255, 255)  # > 90
    rgba[0, 3] = (12, 34, 56, 255)  # not in the legend
    rgba[0, 4] = (255, 0, 0, 0)  # transparent: quiet
    bands, unknown = fetch.decode_noise(rgba)
    assert bands[0].tolist() == [45, 60, 90, 0, 0]
    assert bands[1].tolist() == [0] * 5
    assert unknown == 1
    assert sorted(fetch.NOISE_BANDS.values()) == [45, 50, 55, 60, 70, 80, 90]


def test_fire_zone_codes_match_the_service_legend():
    assert fetch.FIRE_ZONES[fetch.FIRE_DIRECT] == "Direct exposure"
    assert fetch.FIRE_ZONES[fetch.FIRE_TRANSMISSION] == "Wildfire transmission zone"
    assert fetch.FIRE_ZONES[0] == "Minimal exposure"


def test_median_band_never_falls_between_bands():
    g = raster.FineGrid((0, 0, 100, 100), 10.0, 100.0)
    a = np.zeros((10, 10), np.uint8)
    a[:, 5:] = 60  # half quiet, half 60 dB
    assert g.agg(a, "q", 50, method="lower").tolist() == [0.0]
    a[:, 4] = 60
    assert g.agg(a, "q", 50, method="lower").tolist() == [60.0]


def test_nuisance_filters():
    big = box(0, 0, 300, 300)  # 9 ha
    small = box(0, 0, 40, 40)  # 0.16 ha
    nz = frame([
        {"aeroway": "aerodrome", "name": "Regional", "geometry": box(0, 0, 2000, 400)},
        {"aeroway": "runway", "geometry": LineString([(100, 200), (1600, 200)])},
        {"aeroway": "aerodrome", "name": "Heliport", "geometry": box(5000, 0, 5100, 100)},
        {"aeroway": "runway", "geometry": box(5010, 40, 5090, 60)},  # 80 m pad
        {"power": "plant", "plant:source": "gas", "name": "Gas", "geometry": big},
        {"power": "plant", "plant:source": "solar", "name": "Solar", "geometry": big},
        {"power": "plant", "plant:source": "solar;battery", "name": "Solar+", "geometry": big},
        {"power": "plant", "plant:source": "gas;solar", "name": "Hybrid", "geometry": big},
        {"power": "plant", "location": "roof", "name": "Roof", "geometry": big},
        {"power": "plant", "name": "Unknown big", "geometry": big},
        {"power": "plant", "name": "Unknown small", "geometry": small},
        {"man_made": "wastewater_plant", "name": "Plant", "geometry": big},
        {"man_made": "wastewater_plant", "name": "Lift station", "geometry": small},
        {"industrial": "port", "name": "Port", "geometry": big},
        {"landuse": "landfill", "name": "Dump", "geometry": big},
        {"man_made": "works", "name": "Mill", "geometry": big},
    ])
    landuse = frame([{"landuse": "industrial", "geometry": big}, {"landuse": "residential", "geometry": big}])
    out = nuisance.classify(nz, landuse)
    names = {c: sorted(out[c]["name"].dropna()) if "name" in out[c] else [] for c in nuisance.CATEGORIES}
    assert names["airport"] == ["Regional"]
    assert names["power"] == ["Gas", "Hybrid", "Unknown big"]
    assert names["wastewater"] == ["Plant"]
    assert names["port"] == ["Port"]
    assert names["landfill"] == ["Dump"]
    assert len(out["industry"]) == 2  # industrial land use + man_made=works


def test_no_nuisances_gives_empty_layers():
    empty = gpd.GeoDataFrame(geometry=[], crs=CRS)
    out = nuisance.classify(empty, frame([{"landuse": "residential", "geometry": box(0, 0, 10, 10)}]))
    assert set(out) == set(nuisance.CATEGORIES)
    assert all(len(g) == 0 for g in out.values())
