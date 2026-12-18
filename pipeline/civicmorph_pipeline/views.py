"""Mountain-view analysis: protected view corridors and per-cell view quality.

Two products, both derived from the 10 m DEM:

* ``view_cap`` - for every coarse cell, the tallest building (m above grade) that
  would stay below every protected sightline from a designated public viewpoint to
  the mountain backdrop. Modeled on mountain-view preservation ordinances (e.g.
  Denver's park view ordinances): a sightline from eye height to a target on the
  mountain face may not be interrupted.
* ``view_score`` - the share of backdrop targets visible from eye height on the
  cell, i.e. how good the view from that spot is. High-scoring prominent cells are
  candidates for public view parks.
"""

from __future__ import annotations

import geopandas as gpd
import numpy as np

from .raster import FineGrid

EYE = 1.7


def _sample(dem: np.ndarray, grid: FineGrid, x: np.ndarray, y: np.ndarray) -> np.ndarray:
    xmin, _, _, ymax = grid.extent
    c = np.clip(((x - xmin) / grid.res).astype(int), 0, grid.w - 1)
    r = np.clip(((ymax - y) / grid.res).astype(int), 0, grid.h - 1)
    return dem[r, c]


def backdrop_targets(
    dem: np.ndarray, grid: FineGrid, boundary: gpd.GeoDataFrame, z: float, step: float = 250.0,
    y_range: tuple[float, float] | None = None,
) -> np.ndarray:
    """Points on the mountain face at elevation ``z``, scanning westward from the city edge.

    Returns an (n, 3) array of x, y, elevation.
    """
    xmin, ymin, xmax, ymax = grid.extent
    bx0, by0, bx1, by1 = boundary.total_bounds
    y0, y1 = y_range or (by0, by1)
    pts = []
    for y in np.arange(y0, y1, step):
        xs = np.arange(bx1, xmin, -grid.res)
        zs = _sample(dem, grid, xs, np.full_like(xs, y))
        hit = np.nonzero(zs >= z)[0]
        if len(hit):
            pts.append((xs[hit[0]], y, zs[hit[0]]))
    return np.array(pts, dtype=np.float64).reshape(-1, 3)


def corridor_caps(
    dem: np.ndarray, grid: FineGrid, viewpoints: np.ndarray, targets: np.ndarray,
    max_dist: float = 15000.0,
) -> tuple[np.ndarray, list[tuple[int, int]]]:
    """Height caps (m above grade) on the coarse grid from protected sightlines.

    Only sightlines that are currently open (not blocked by terrain) are protected.
    Returns (caps[ny*nx] south-first, list of (viewpoint_idx, target_idx) open pairs).
    """
    nx, ny, cell = grid.nx, grid.ny, grid.cell
    xmin, ymin, *_ = grid.extent
    caps = np.full(nx * ny, np.inf, dtype=np.float64)
    open_pairs = []
    for vi, (vx, vy) in enumerate(viewpoints[:, :2]):
        vz = _sample(dem, grid, np.array([vx]), np.array([vy]))[0] + EYE
        for ti, (tx, ty, tz) in enumerate(targets):
            d = np.hypot(tx - vx, ty - vy)
            if d > max_dist or tx >= vx:
                continue
            n = int(d / grid.res)
            t = np.linspace(0, 1, n)[3:-20]  # skip the observer's feet and the target slope
            px, py = vx + (tx - vx) * t, vy + (ty - vy) * t
            clearance = vz + (tz - vz) * t - _sample(dem, grid, px, py)
            if clearance.min() < 0:
                continue  # terrain already blocks this sightline
            open_pairs.append((vi, ti))
            col = ((px - xmin) // cell).astype(int)
            row = ((py - ymin) // cell).astype(int)
            ok = (col >= 0) & (col < nx) & (row >= 0) & (row < ny)
            np.minimum.at(caps, row[ok] * nx + col[ok], clearance[ok])
    return caps.astype(np.float32), open_pairs


def view_scores(
    dem: np.ndarray, grid: FineGrid, xs: np.ndarray, ys: np.ndarray, targets: np.ndarray,
    step: float = 20.0,
) -> np.ndarray:
    """Fraction of backdrop targets visible from eye height at each (x, y)."""
    z0 = _sample(dem, grid, xs, ys) + EYE
    visible = np.zeros(len(xs), dtype=np.float32)
    usable = np.zeros(len(xs), dtype=np.float32)
    for tx, ty, tz in targets:
        d = np.hypot(tx - xs, ty - ys)
        ok = (tx < xs) & (d > 300)
        n = 256
        t = np.linspace(0.02, 0.97, n)[None, :]
        px = xs[:, None] + (tx - xs[:, None]) * t
        py = ys[:, None] + (ty - ys[:, None]) * t
        line = z0[:, None] + (tz - z0[:, None]) * t
        blocked = (_sample(dem, grid, px.ravel(), py.ravel()).reshape(px.shape) > line).any(axis=1)
        visible += (ok & ~blocked).astype(np.float32)
        usable += ok.astype(np.float32)
    return np.where(usable > 0, visible / np.maximum(usable, 1), 0).astype(np.float32)
