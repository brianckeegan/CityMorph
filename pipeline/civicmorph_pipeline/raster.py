"""Fine-raster helpers (10 m) and aggregation to the coarse model grid (100 m)."""

from __future__ import annotations

import geopandas as gpd
import numpy as np
from rasterio import features
from rasterio.transform import from_origin
from scipy.ndimage import distance_transform_edt, uniform_filter


class FineGrid:
    """A north-up raster aligned to the study extent. Row 0 is the northern edge."""

    def __init__(self, extent: tuple[float, float, float, float], res: float, cell: float):
        self.extent, self.res, self.cell = extent, res, cell
        xmin, ymin, xmax, ymax = extent
        self.w = int(round((xmax - xmin) / res))
        self.h = int(round((ymax - ymin) / res))
        self.k = int(round(cell / res))  # fine pixels per coarse cell edge
        self.nx, self.ny = self.w // self.k, self.h // self.k
        self.transform = from_origin(xmin, ymax, res, res)

    # --- rasterization -------------------------------------------------------------
    def mask(self, gdf: gpd.GeoDataFrame | gpd.GeoSeries, all_touched=False, buffer=0.0) -> np.ndarray:
        geoms = gdf.geometry if hasattr(gdf, "geometry") else gdf
        geoms = [g.buffer(buffer) if buffer else g for g in geoms if g is not None and not g.is_empty]
        if not geoms:
            return np.zeros((self.h, self.w), dtype=bool)
        return features.rasterize(
            geoms, out_shape=(self.h, self.w), transform=self.transform, fill=0,
            default_value=1, all_touched=all_touched, dtype="uint8",
        ).astype(bool)

    def values(self, gdf: gpd.GeoDataFrame, col: str, merge="replace") -> np.ndarray:
        shapes = [(g, v) for g, v in zip(gdf.geometry, gdf[col], strict=True) if g is not None]
        if not shapes:
            return np.zeros((self.h, self.w), dtype=np.float32)
        return features.rasterize(
            shapes, out_shape=(self.h, self.w), transform=self.transform, fill=0,
            merge_alg=features.MergeAlg.add if merge == "add" else features.MergeAlg.replace,
            dtype="float32",
        )

    def distance(self, mask: np.ndarray) -> np.ndarray:
        """Euclidean distance (m) from each pixel to the nearest True pixel."""
        if not mask.any():
            return np.full(mask.shape, 1e5, dtype=np.float32)
        return (distance_transform_edt(~mask) * self.res).astype(np.float32)

    # --- aggregation to coarse cells (south-first row order) -------------------------
    def _blocks(self, a: np.ndarray) -> np.ndarray:
        a = a[: self.ny * self.k, : self.nx * self.k]
        return a.reshape(self.ny, self.k, self.nx, self.k).swapaxes(1, 2).reshape(self.ny, self.nx, -1)

    def agg(self, a: np.ndarray, how: str = "mean", q: float | None = None, method: str = "linear") -> np.ndarray:
        b = self._blocks(a.astype(np.float32))
        if how == "mean":
            out = b.mean(axis=2)
        elif how == "min":
            out = b.min(axis=2)
        elif how == "max":
            out = b.max(axis=2)
        elif how == "sum":
            out = b.sum(axis=2)
        elif how == "q":
            out = np.percentile(b, q, axis=2, method=method)
        else:
            raise ValueError(how)
        return np.flipud(out).astype(np.float32).ravel()  # row 0 = south, row-major

    def cell_centers(self) -> tuple[np.ndarray, np.ndarray]:
        xmin, ymin, *_ = self.extent
        cx = xmin + (np.arange(self.nx) + 0.5) * self.cell
        cy = ymin + (np.arange(self.ny) + 0.5) * self.cell
        X, Y = np.meshgrid(cx, cy)
        return X.ravel(), Y.ravel()


def slope_degrees(dem: np.ndarray, res: float) -> np.ndarray:
    gy, gx = np.gradient(dem, res)
    return np.degrees(np.arctan(np.hypot(gx, gy))).astype(np.float32)


def topographic_position(dem: np.ndarray, res: float, radius: float) -> np.ndarray:
    """Elevation minus the mean elevation of the surrounding square window (m).

    Positive values mark knolls, ridges and bluffs - the 'prominences' that
    command views; negative values mark draws and valley floors.
    """
    size = int(2 * radius / res) | 1
    return (dem - uniform_filter(dem, size=size, mode="nearest")).astype(np.float32)


def hillshade(dem: np.ndarray, res: float, az=315.0, alt=45.0, z=1.5) -> np.ndarray:
    gy, gx = np.gradient(dem * z, res)
    slope = np.pi / 2 - np.arctan(np.hypot(gx, gy))
    aspect = np.arctan2(-gx, gy)
    az, alt = np.radians(az), np.radians(alt)
    hs = np.sin(alt) * np.sin(slope) + np.cos(alt) * np.cos(slope) * np.cos(az - aspect)
    return np.clip(hs, 0, 1).astype(np.float32)
