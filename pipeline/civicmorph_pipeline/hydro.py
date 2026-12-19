"""Terrain-derived flood screening where FEMA has not mapped (Zone D or no coverage).

The estimate is Height Above Nearest Drainage (HAND): each pixel's elevation minus the elevation
of the nearest stream pixel. Ground that sits within a couple of meters of a stream and close to
it is the natural floodplain of that stream. The "nearest" stream is the nearest by straight
distance (not along the flow path, which needs a hydrologically conditioned DEM), and the only
drainage used is the OSM rivers and streams; both make this a screening aid, not a flood model.
"""

from __future__ import annotations

import numpy as np
from scipy.ndimage import distance_transform_edt, minimum_filter

# A pixel is "estimated floodplain" when it lies within this height above the nearest stream ...
HAND_FLOOD_M = 2.5
# ... and within this distance of it (flat plains would otherwise flag everything).
HAND_REACH_M = 300.0
# HAND is stored capped here; ground further above its stream is not near it in any useful sense.
HAND_CAP_M = 60.0


def hand(dem: np.ndarray, drainage: np.ndarray, res: float,
         reach: float = HAND_REACH_M) -> tuple[np.ndarray, np.ndarray]:
    """Height above nearest drainage (m) and the distance to it (m) for every pixel.

    ``drainage`` is a boolean mask of stream pixels. Pixels beyond ``reach`` of any stream get the
    cap (and their true distance). With no drainage at all, HAND is the cap everywhere.
    """
    if not drainage.any():
        return (np.full(dem.shape, HAND_CAP_M, np.float32), np.full(dem.shape, 1e5, np.float32))
    dist, (iy, ix) = distance_transform_edt(~drainage, return_indices=True)
    # The channel bed is the lowest ground in a 3x3 window of the stream pixel (rasterized lines
    # wander off the thalweg by a pixel or two).
    bed = np.where(drainage, minimum_filter(dem, size=3), np.nan)
    h = dem - bed[iy, ix]
    h = np.where(dist * res <= reach, np.clip(h, -HAND_CAP_M, HAND_CAP_M), HAND_CAP_M)
    return h.astype(np.float32), (dist * res).astype(np.float32)


def flood_estimate(dem: np.ndarray, drainage: np.ndarray, res: float, unmapped: np.ndarray,
                   water: np.ndarray | None = None, threshold: float = HAND_FLOOD_M,
                   reach: float = HAND_REACH_M) -> tuple[np.ndarray, np.ndarray]:
    """``(hand, estimated floodplain mask)``: low ground near a stream, only where FEMA is unmapped
    and not over open water."""
    h, dist = hand(dem, drainage, res, reach)
    est = (h <= threshold) & (dist <= reach) & unmapped
    if water is not None:
        est &= ~water
    return h, est
