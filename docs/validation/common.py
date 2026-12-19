"""Shared helpers for the validation scripts: read a city bundle, cache raw downloads."""
import json
import os
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parents[2]
DATA = ROOT / "web" / "public" / "data"
RAW = Path(os.environ.get("VALIDATION_RAW", "/tmp/claude-0/s/837932175234/scratchpad/agent19"))
RAW.mkdir(parents=True, exist_ok=True)
OUT = Path(__file__).resolve().parent


def cities() -> list[str]:
    return [c["slug"] for c in json.loads((DATA / "cities.json").read_text())["cities"]]


def load(slug: str):
    """Return (manifest, fields) with each field as an (ny, nx) array, row 0 = south."""
    m = json.loads((DATA / slug / "manifest.json").read_text())
    n = m["nx"] * m["ny"]
    buf = np.fromfile(DATA / slug / "cells.bin", dtype="<f4")
    assert buf.size == n * len(m["fields"]), (slug, buf.size, n, len(m["fields"]))
    f = {k: buf[i * n:(i + 1) * n].reshape(m["ny"], m["nx"]) for i, k in enumerate(m["fields"])}
    return m, f
