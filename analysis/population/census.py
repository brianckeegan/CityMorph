"""2020 Census place counts from the keyless PL 94-171 redistricting files (#167).

Each state's `<st>2020.pl.zip` holds a geographic header file (`<st>geo2020.pl`) whose rows carry POP100, the 2020
Census resident count, for every summary level, including places (SUMLEV 160). Nothing here uses a key or the
`api.census.gov` service.

    https://www2.census.gov/programs-surveys/decennial/2020/data/01-Redistricting_File--PL_94-171/<State>/<st>2020.pl.zip

`place_counts(state_fips)` returns a dict of 7-digit place FIPS to (name, count). Run the file to download the
states in `STATES` and print the counts for the cities in `CITIES` (see REPORT.md).
"""

from __future__ import annotations

import subprocess
import sys
import time
from pathlib import Path

import requests

HERE = Path(__file__).resolve().parent
DL = HERE.parents[1] / ".cache" / "population"
BASE = "https://www2.census.gov/programs-surveys/decennial/2020/data/01-Redistricting_File--PL_94-171"

# state FIPS -> (folder name, postal code)
STATES = {
    "04": ("Arizona", "az"), "06": ("California", "ca"), "08": ("Colorado", "co"), "09": ("Connecticut", "ct"),
    "17": ("Illinois", "il"), "18": ("Indiana", "in"), "19": ("Iowa", "ia"), "22": ("Louisiana", "la"),
    "25": ("Massachusetts", "ma"), "26": ("Michigan", "mi"), "37": ("North_Carolina", "nc"), "39": ("Ohio", "oh"),
    "41": ("Oregon", "or"), "44": ("Rhode_Island", "ri"), "47": ("Tennessee", "tn"), "48": ("Texas", "tx"),
    "55": ("Wisconsin", "wi"),
}


def url(state_fips: str) -> str:
    name, st = STATES[state_fips]
    return f"{BASE}/{name}/{st}2020.pl.zip"


def download(state_fips: str) -> Path:
    name, st = STATES[state_fips]
    dest = DL / f"{st}2020.pl.zip"
    if dest.exists() and dest.stat().st_size > 0:
        return dest
    DL.mkdir(parents=True, exist_ok=True)
    for attempt in range(5):
        try:
            with requests.get(url(state_fips), stream=True, timeout=300) as r:
                r.raise_for_status()
                with open(dest, "wb") as fh:
                    fh.writelines(r.iter_content(1 << 20))
            return dest
        except requests.RequestException as e:
            wait = 20 * 2 ** attempt
            print(f"  {st}: {e}; retrying in {wait}s", file=sys.stderr)
            time.sleep(wait)
    raise RuntimeError(f"could not download {url(state_fips)}")


def place_counts(state_fips: str) -> dict[str, tuple[str, int]]:
    """Every place (incorporated and CDP) in the state: 7-digit FIPS -> (NAMELSAD, 2020 Census count)."""
    _, st = STATES[state_fips]
    z = download(state_fips)
    out: dict[str, tuple[str, int]] = {}
    proc = subprocess.Popen(["unzip", "-p", str(z), f"{st}geo2020.pl"], stdout=subprocess.PIPE, text=True,
                            encoding="latin-1")
    assert proc.stdout is not None
    for line in proc.stdout:
        f = line.rstrip("\n").split("|")
        # SUMLEV 160 = state-place; the header's last fields are ... NAMELSAD, FUNCSTAT, ., POP100, HU100, lat, lon, LSADC, ...
        if f[2] == "160" and f[4] == "00":
            out[f[8][-7:]] = (f[-10], int(f[-7]))
    proc.wait()
    return out


if __name__ == "__main__":
    for sf in (sys.argv[1:] or STATES):
        t = time.time()
        pc = place_counts(sf)
        print(f"{sf} {STATES[sf][0]}: {len(pc)} places ({time.time() - t:.0f}s)")
