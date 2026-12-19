"""Street-network analysis with OSMnx graphs and city2graph.

* Candidate centers (Sprawl Repair Manual, regional Step Three) are detected from
  clusters of shops, offices, and services.
* Walking distances from each candidate center to every grid cell are computed with
  ``city2graph.network_cost_matrix`` so the browser can redraw pedestrian sheds
  (the 5- and 10-minute walk) instantly for any combination of chosen centers.
* Street connectivity (intersection density, dead-end share) separates walkable
  fabric from cul-de-sac sprawl (regional Step One, repair domains).
* City blocks come from street enclosures (momepy, a city2graph dependency) and seed
  the block-massing renderer.
"""

from __future__ import annotations

from collections import Counter

import city2graph as c2g
import geopandas as gpd
import momepy
import networkx as nx
import numpy as np
import osmnx as ox
import pandas as pd
from scipy.ndimage import gaussian_filter, maximum_filter, uniform_filter
from shapely.geometry import Point

UNREACHABLE = 65535


def walk_edges(G: nx.MultiDiGraph) -> gpd.GeoDataFrame:
    """Undirected walk-network edges as a LineString GeoDataFrame for city2graph."""
    Gu = ox.convert.to_undirected(G)
    edges = ox.graph_to_gdfs(Gu, nodes=False)[["length", "geometry"]].reset_index(drop=True)
    return edges


def cost_matrix(edges: gpd.GeoDataFrame, origins: gpd.GeoSeries, dests: gpd.GeoSeries,
                threshold: float, k: int | None = None) -> np.ndarray:
    """Dense uint16 walking-distance matrix (m) using city2graph; UNREACHABLE where > threshold."""
    m = c2g.network_cost_matrix(
        gpd.GeoDataFrame(geometry=origins.reset_index(drop=True)),
        gpd.GeoDataFrame(geometry=dests.reset_index(drop=True)),
        graph=edges, weight="length", threshold=threshold, k=k,
        connect_to="edge", max_connection_distance=250.0,
    ).tocoo()
    out = np.full((len(origins), len(dests)), UNREACHABLE, dtype=np.uint16)
    out[m.row, m.col] = np.clip(np.round(m.data), 0, UNREACHABLE - 1).astype(np.uint16)
    return out


def detect_centers(pois: gpd.GeoDataFrame, grid, boundary: gpd.GeoDataFrame,
                   max_centers: int = 32, min_pois: float = 6.0) -> gpd.GeoDataFrame:
    """Find activity clusters: local maxima of smoothed POI density on the coarse grid."""
    pts = pois.geometry.representative_point()
    xmin, ymin, *_ = grid.extent
    col = ((pts.x - xmin) // grid.cell).astype(int).to_numpy()
    row = ((pts.y - ymin) // grid.cell).astype(int).to_numpy()
    ok = (col >= 0) & (col < grid.nx) & (row >= 0) & (row < grid.ny)
    counts = np.zeros((grid.ny, grid.nx), dtype=np.float32)
    np.add.at(counts, (row[ok], col[ok]), 1)
    # Sum of POIs within roughly a 300 m radius.
    smooth = gaussian_filter(counts, sigma=1.5) * (2 * np.pi * 1.5**2)
    peaks = (smooth == maximum_filter(smooth, size=7)) & (smooth >= min_pois)
    rr, cc = np.nonzero(peaks)
    cand = gpd.GeoDataFrame(
        {"activity": smooth[rr, cc]},
        geometry=[Point(xmin + (c + 0.5) * grid.cell, ymin + (r + 0.5) * grid.cell) for r, c in zip(rr, cc, strict=True)],
        crs=pois.crs,
    )
    city = boundary.geometry.union_all().buffer(400)
    cand = cand[cand.within(city)].sort_values("activity", ascending=False).head(max_centers)
    # Name each center after the streets its shops and offices front: "Baseline & 30th".
    names = []
    for geom in cand.geometry:
        near = pois[pts.distance(geom) < 250]
        vals = [v for v in near.get("addr:street", pd.Series(dtype="string")).dropna().tolist() if v]
        top = Counter(vals).most_common(2)
        if len(top) == 2 and top[1][1] >= 0.25 * top[0][1]:
            label = f"{_short(top[0][0])} & {_short(top[1][0])}"
        elif top:
            label = _short(top[0][0])
        else:
            named = near["name"].dropna().tolist() if "name" in near else []
            label = named[0] if named else "Activity node"
        names.append(label)
    cand["name"] = _dedupe(names)
    return cand.reset_index(drop=True)


_ABBR = {"Street": "St", "Avenue": "Ave", "Road": "Rd", "Boulevard": "Blvd", "Drive": "Dr",
         "Parkway": "Pkwy", "Lane": "Ln", "Court": "Ct", "Place": "Pl", "Circle": "Cir"}


def _short(street: str) -> str:
    words = street.split()
    if words and words[-1] in _ABBR:
        words[-1] = _ABBR[words[-1]]
    return " ".join(words)


def _dedupe(names: list[str]) -> list[str]:
    seen: Counter = Counter()
    out = []
    for n in names:
        seen[n] += 1
        out.append(n if seen[n] == 1 else f"{n} ({seen[n]})")
    return out


def connectivity(G_drive: nx.MultiDiGraph, grid, radius: float = 400.0) -> tuple[np.ndarray, np.ndarray]:
    """Intersections per km2 and dead-end share within ~radius of each cell (south-first)."""
    nodes = ox.graph_to_gdfs(G_drive, edges=False)
    xmin, ymin, *_ = grid.extent
    col = ((nodes.x - xmin) // grid.cell).astype(int).to_numpy()
    row = ((nodes.y - ymin) // grid.cell).astype(int).to_numpy()
    ok = (col >= 0) & (col < grid.nx) & (row >= 0) & (row < grid.ny)
    sc = nodes["street_count"].to_numpy()
    inter = np.zeros((grid.ny, grid.nx), np.float32)
    dead = np.zeros((grid.ny, grid.nx), np.float32)
    np.add.at(inter, (row[ok], col[ok]), (sc[ok] >= 3).astype(np.float32))
    np.add.at(dead, (row[ok], col[ok]), (sc[ok] == 1).astype(np.float32))
    size = int(2 * radius / grid.cell) | 1
    area_km2 = (size * grid.cell / 1000.0) ** 2
    inter_s = uniform_filter(inter, size) * size * size
    dead_s = uniform_filter(dead, size) * size * size
    density = inter_s / area_km2
    dead_share = np.where(inter_s + dead_s > 0, dead_s / np.maximum(inter_s + dead_s, 1e-6), 0)
    return density.ravel().astype(np.float32), dead_share.ravel().astype(np.float32)


ROAD_CLASS = {
    "motorway": "arterial", "trunk": "arterial", "primary": "arterial",
    "motorway_link": "arterial", "trunk_link": "arterial", "primary_link": "arterial",
    "secondary": "collector", "tertiary": "collector", "secondary_link": "collector",
    "tertiary_link": "collector", "residential": "local", "unclassified": "local",
    "living_street": "local",
}


def road_layers(G_drive: nx.MultiDiGraph, G_walk: nx.MultiDiGraph) -> gpd.GeoDataFrame:
    """Classified street centerlines: arterial / collector / local / path."""
    e = ox.graph_to_gdfs(ox.convert.to_undirected(G_drive), nodes=False).reset_index(drop=True)
    hw = e["highway"].apply(lambda v: v[0] if isinstance(v, list) else v)
    e["cls"] = hw.map(ROAD_CLASS)
    e["lanes_n"] = pd.to_numeric(
        e.get("lanes", pd.Series(index=e.index)).apply(lambda v: v[0] if isinstance(v, list) else v),
        errors="coerce",
    )
    for tag in ("name", "ref"):  # kept for the street labels (see road_names)
        if tag not in e:
            e[tag] = None
    roads = e[e["cls"].notna()][["cls", "lanes_n", "name", "ref", "geometry"]]
    w = ox.graph_to_gdfs(ox.convert.to_undirected(G_walk), nodes=False).reset_index(drop=True)
    whw = w["highway"].apply(lambda v: v[0] if isinstance(v, list) else v)
    paths = w[whw.isin(["cycleway", "path", "bridleway"])].copy()
    paths["cls"] = "path"
    paths["lanes_n"] = np.nan
    return pd.concat([roads, paths[["cls", "lanes_n", "geometry"]]], ignore_index=True)


def blocks(roads: gpd.GeoDataFrame, boundary: gpd.GeoDataFrame) -> gpd.GeoDataFrame:
    """Urban blocks as street enclosures inside the city limits."""
    barriers = roads[roads["cls"] != "path"]
    enc = momepy.enclosures(barriers, limit=boundary.geometry.buffer(50))
    enc = enc[["geometry"]].copy()
    enc["area"] = enc.area
    enc = enc[(enc["area"] > 1500) & (enc["area"] < 400_000)]
    enc["geometry"] = enc.geometry.simplify(2.0)
    return enc.reset_index(drop=True)


# Edge class codes in the walk graph bundle (``cls``): paths are footpaths, service roads and the like.
EDGE_CLASS = {"path": 0, "local": 1, "collector": 2, "arterial": 3}


def edge_class(highway) -> int:
    """Walk-graph class code from an OSM ``highway`` value (or list of values; the highest class wins)."""
    vals = highway if isinstance(highway, list) else [highway]
    return max((EDGE_CLASS[ROAD_CLASS.get(v, "path")] for v in vals if isinstance(v, str)), default=0)


def walk_graph_csr(G: nx.MultiDiGraph, origin: tuple[float, float]) -> dict[str, np.ndarray]:
    """Compact undirected walking network for in-browser shortest paths.

    Returns node coordinates (local meters, float32), CSR ``offsets`` (uint32), neighbor
    ``targets`` (uint32), edge ``lengths`` (float32, meters) and edge classes ``cls`` (uint8, one
    per arc: 0 path, 1 local, 2 collector, 3 arterial, from the OSM ``highway`` tag through
    ``ROAD_CLASS``). Parallel edges keep the shortest length (and its class).
    """
    Gu = ox.convert.to_undirected(G)
    nodes = list(Gu.nodes)
    index = {nid: k for k, nid in enumerate(nodes)}
    xy = np.array([[Gu.nodes[v]["x"] - origin[0], Gu.nodes[v]["y"] - origin[1]] for v in nodes], np.float32)
    best: dict[tuple[int, int], float] = {}
    klass: dict[tuple[int, int], int] = {}
    for u, v, data in Gu.edges(data=True):
        a, b = index[u], index[v]
        if a == b:
            continue
        key = (min(a, b), max(a, b))
        length = float(data.get("length", 0.0))
        if key not in best or length < best[key]:
            best[key] = length
            klass[key] = edge_class(data.get("highway"))
    pairs = np.array(list(best.keys()), dtype=np.int64).reshape(-1, 2)
    lens = np.array(list(best.values()), dtype=np.float32)
    src = np.concatenate([pairs[:, 0], pairs[:, 1]])
    dst = np.concatenate([pairs[:, 1], pairs[:, 0]])
    ln = np.concatenate([lens, lens])
    kc = np.array(list(klass.values()), dtype=np.uint8)
    kc = np.concatenate([kc, kc])
    order = np.argsort(src, kind="stable")
    src, dst, ln, kc = src[order], dst[order], ln[order], kc[order]
    offsets = np.zeros(len(nodes) + 1, np.uint32)
    np.add.at(offsets, src + 1, 1)
    offsets = np.cumsum(offsets).astype(np.uint32)
    return {"xy": xy.ravel(), "offsets": offsets, "targets": dst.astype(np.uint32), "lengths": ln,
            "cls": kc}


# Vehicle-layer class codes (``roadgraph.bin`` ``cls``): the walk-graph codes 2 and 3, plus 4 for motorways.
VEHICLE_CLASS = {
    "secondary": 2, "tertiary": 2, "secondary_link": 2, "tertiary_link": 2,
    "primary": 3, "trunk": 3, "primary_link": 3, "trunk_link": 3,
    "motorway": 4, "motorway_link": 4,
}
MOTORWAY = 4
ROAD_SIMPLIFY = 8.0  # meters: tolerance for the vertices kept on each road's shape
ROAD_JOIN = 15.0  # meters: a road node this close to a walk-graph node is joined to it


def vehicle_class(highway) -> int:
    """Vehicle-layer class code from an OSM ``highway`` value (or list); 0 when it is not a thoroughfare."""
    vals = highway if isinstance(highway, list) else [highway]
    return max((VEHICLE_CLASS.get(v, 0) for v in vals if isinstance(v, str)), default=0)


def road_graph_csr(G_drive: nx.MultiDiGraph, G_walk: nx.MultiDiGraph,
                   origin: tuple[float, float]) -> dict[str, np.ndarray]:
    """The vehicle layer (issue #85): arterials and collectors of the drive graph, for routing transit.

    The walk graph leaves out motorways, trunk roads and ``foot=no`` / ``access=private`` ways, so
    the thoroughfares in it fall into pieces; the drive graph keeps them whole. Returns node
    coordinates (``xy``, local meters), CSR ``offsets`` and ``targets``, one class per arc
    (``cls``: 2 collector, 3 arterial, 4 motorway) and ``walk_node``: for each node, the index of
    the walk-graph node it meets (``walk_graph_csr`` numbering) or -1. Roads are simplified to
    ``ROAD_SIMPLIFY`` m, so a curved road keeps its shape. A node joins a walk node by shared OSM
    id, else by lying within ``ROAD_JOIN`` m of one. Nodes that only motorways reach never join:
    stops sit on walkable streets, so a motorway carries lines but has no stops except where it
    meets a thoroughfare (an interchange).
    """
    from scipy.spatial import cKDTree

    Gu = ox.convert.to_undirected(G_drive)
    walk_ids = list(ox.convert.to_undirected(G_walk).nodes)
    walk_xy = np.array([[G_walk.nodes[v]["x"] - origin[0], G_walk.nodes[v]["y"] - origin[1]] for v in walk_ids],
                       np.float64).reshape(-1, 2)
    walk_index = {nid: k for k, nid in enumerate(walk_ids)}
    xy: list[tuple[float, float]] = []
    osm_id: list = []
    index: dict = {}

    def node(nid, x: float, y: float) -> int:
        if nid is not None and nid in index:
            return index[nid]
        if nid is not None:
            index[nid] = len(xy)
        xy.append((x - origin[0], y - origin[1]))
        osm_id.append(nid)
        return len(xy) - 1

    best: dict[tuple[int, int], tuple[float, int]] = {}
    for u, v, data in Gu.edges(data=True):
        code = vehicle_class(data.get("highway"))
        if code < 2:
            continue
        geom = data.get("geometry")
        if geom is None:
            pts = [(Gu.nodes[u]["x"], Gu.nodes[u]["y"]), (Gu.nodes[v]["x"], Gu.nodes[v]["y"])]
        else:
            pts = list(geom.simplify(ROAD_SIMPLIFY).coords)
            # The stored geometry may run v -> u; orient it from u.
            if np.hypot(pts[0][0] - Gu.nodes[u]["x"], pts[0][1] - Gu.nodes[u]["y"]) > np.hypot(
                    pts[-1][0] - Gu.nodes[u]["x"], pts[-1][1] - Gu.nodes[u]["y"]):
                pts.reverse()
        ids = [u] + [None] * (len(pts) - 2) + [v]
        prev = node(ids[0], *pts[0][:2])
        for k in range(1, len(pts)):
            cur = node(ids[k], *pts[k][:2])
            if cur == prev:
                continue
            length = float(np.hypot(xy[cur][0] - xy[prev][0], xy[cur][1] - xy[prev][1]))
            key = (min(prev, cur), max(prev, cur))
            if key not in best or length < best[key][0]:
                best[key] = (length, code)
            prev = cur
    n = len(xy)
    xy_arr = np.array(xy, np.float32).reshape(-1, 2)
    pairs = np.array(list(best.keys()), dtype=np.int64).reshape(-1, 2)
    codes = np.array([c for _, c in best.values()], dtype=np.uint8)
    src = np.concatenate([pairs[:, 0], pairs[:, 1]])
    dst = np.concatenate([pairs[:, 1], pairs[:, 0]])
    kc = np.concatenate([codes, codes])
    order = np.argsort(src, kind="stable")
    src, dst, kc = src[order], dst[order], kc[order]
    offsets = np.zeros(n + 1, np.uint32)
    np.add.at(offsets, src + 1, 1)
    offsets = np.cumsum(offsets).astype(np.uint32)
    # Join to the walk graph: shared OSM id first, else the nearest walk node within ROAD_JOIN m.
    walk_node = np.full(n, -1, np.int32)
    if len(walk_xy):
        near_d, near_k = cKDTree(walk_xy).query(xy_arr.astype(np.float64))
    else:
        near_d, near_k = np.full(n, np.inf), np.zeros(n, np.int64)
    best_cls = np.zeros(n, np.uint8)
    np.maximum.at(best_cls, src, np.where(kc == MOTORWAY, 0, kc))  # best non-motorway class at the node
    for k in range(n):
        if best_cls[k] == 0:  # only motorways reach this node: no stops, no join
            continue
        j = walk_index.get(osm_id[k]) if osm_id[k] is not None else None
        if j is not None:
            walk_node[k] = j
        elif near_d[k] <= ROAD_JOIN:
            walk_node[k] = int(near_k[k])
    return {"xy": xy_arr.ravel(), "offsets": offsets, "targets": dst.astype(np.uint32), "cls": kc,
            "walk_node": walk_node}


def snap_cells(xy_nodes: np.ndarray, X: np.ndarray, Y: np.ndarray, idx: np.ndarray,
               origin: tuple[float, float], max_dist: float = 250.0) -> tuple[np.ndarray, np.ndarray]:
    """Nearest walk-network node (or -1) and snap distance for each grid cell."""
    from scipy.spatial import cKDTree

    tree = cKDTree(xy_nodes.reshape(-1, 2))
    node = np.full(len(X), -1, np.int32)
    dist = np.full(len(X), 9999.0, np.float32)
    d, k = tree.query(np.c_[X[idx] - origin[0], Y[idx] - origin[1]])
    ok = d <= max_dist
    node[idx[ok]] = k[ok]
    dist[idx[ok]] = d[ok]
    return node, dist


def nearest_street(G_drive: nx.MultiDiGraph, pts: gpd.GeoSeries) -> tuple[list[str], np.ndarray]:
    """Name of the nearest named street to each point: (names, index per point; -1 = none)."""
    e = ox.graph_to_gdfs(ox.convert.to_undirected(G_drive), nodes=False).reset_index(drop=True)
    e["nm"] = e["name"].apply(lambda v: v[0] if isinstance(v, list) else v)
    e = e[e["nm"].notna()][["nm", "geometry"]]
    joined = gpd.sjoin_nearest(gpd.GeoDataFrame(geometry=pts.reset_index(drop=True)), e, how="left")
    joined = joined[~joined.index.duplicated()]
    names = sorted({_short(s) for s in joined["nm"].dropna()})
    lookup = {s: k for k, s in enumerate(names)}
    ids = np.array([lookup[_short(s)] if isinstance(s, str) else -1 for s in joined["nm"]], np.int32)
    return names, ids


def cell_points(grid, idx: np.ndarray, crs) -> gpd.GeoSeries:
    X, Y = grid.cell_centers()
    return gpd.GeoSeries([Point(x, y) for x, y in zip(X[idx], Y[idx], strict=True)], crs=crs)


MIN_NAME_RUN = 300.0  # meters: shorter named runs are not worth a label
NAME_SIMPLIFY = 20.0  # meters


def _first_tag(v) -> str | None:
    """First value of an OSM tag that OSMnx may hold as a string, a list or a stringified list."""
    if isinstance(v, str) and v.startswith("[") and v.endswith("]"):
        try:
            import ast

            v = ast.literal_eval(v)
        except (ValueError, SyntaxError):
            pass
    if isinstance(v, (list, tuple)):
        v = next((x for x in v if isinstance(x, str) and x.strip()), None)
    if not isinstance(v, str) or not v.strip():
        return None
    return v.split(";")[0].strip()


def road_names(roads: gpd.GeoDataFrame, min_length: float = MIN_NAME_RUN,
               simplify: float = NAME_SIMPLIFY, origin: tuple[float, float] = (0.0, 0.0)) -> list[dict]:
    """Named arterials and collectors as merged polylines for map labels.

    ``roads`` has ``cls``, ``name``, ``ref`` and ``geometry`` (``road_layers`` output). Segments
    are grouped by street name (or, for unnamed roads, route number) and class, merged end to end,
    simplified to ``simplify`` m and kept when at least ``min_length`` m long. Each entry is
    ``{"name": str | None, "ref": str | None, "cls": "arterial" | "collector", "xy": [...]}``
    with ``xy`` the polyline ``[x0, y0, x1, y1, ...]`` (meters east/north of ``origin``, rounded to
    0.1 m); the same name comes back as several entries when the street is cut into disconnected
    runs. ``ref`` is the route number most often seen on the street.
    """
    from collections import Counter

    from shapely.geometry import LineString, MultiLineString
    from shapely.ops import linemerge

    r = roads[roads["cls"].isin(["arterial", "collector"])].copy()
    r["nm"] = r["name"].apply(_first_tag) if "name" in r else None
    r["rf"] = r["ref"].apply(_first_tag) if "ref" in r else None
    r = r[r["nm"].notna() | r["rf"].notna()]
    out: list[dict] = []
    for (cls, key), grp in r.assign(key=r["nm"].fillna(r["rf"]).map(_short)).groupby(["cls", "key"]):
        refs = Counter(grp["rf"].dropna())
        merged = linemerge(list(grp.geometry))
        lines = list(merged.geoms) if isinstance(merged, MultiLineString) else [merged]
        for ln in lines:
            if not isinstance(ln, LineString) or ln.length < min_length:
                continue
            s = ln.simplify(simplify)
            if s.length < min_length * 0.9:
                continue
            xy = np.round(np.asarray(s.coords)[:, :2] - origin, 1)
            has_name = bool(grp["nm"].notna().any())
            out.append({"name": key if has_name else None, "ref": refs.most_common(1)[0][0] if refs else None,
                        "cls": cls, "xy": xy.ravel().tolist()})
    return out
