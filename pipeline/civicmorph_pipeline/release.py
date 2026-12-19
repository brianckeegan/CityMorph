"""Pack the city data bundles for a data release (``data-YYYY-MM-DD``).

Writes, to ``--out``:

* ``<slug>.tar.gz`` for each city, holding that city's bundle folder
* ``cities.json``, the city picker's index
* ``data.json``, one record per city: build date, field list, file sizes, sources
* ``SHA256SUMS``, in the format ``sha256sum -c`` reads

By default this only prints the ``gh release create`` command. Pass ``--publish`` to run it.
Archives are reproducible: the same bundles always give the same bytes and checksums.

    python -m civicmorph_pipeline.release                 # pack and print the command
    python -m civicmorph_pipeline.release --publish       # pack and create the release
"""

from __future__ import annotations

import argparse
import datetime as dt
import gzip
import hashlib
import json
import shlex
import shutil
import subprocess
import sys
import tarfile
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[2]
DEFAULT_DATA = REPO_ROOT / "web" / "public" / "data"
DEFAULT_OUT = REPO_ROOT / "release-data"


def sha256_of(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def city_slugs(data_dir: Path) -> list[str]:
    """Slugs from cities.json (in its order), keeping only those with a bundle folder."""
    index = json.loads((data_dir / "cities.json").read_text())
    slugs = [c["slug"] for c in index["cities"]]
    missing = [s for s in slugs if not (data_dir / s / "manifest.json").is_file()]
    if missing:
        raise SystemExit(f"cities.json lists cities with no bundle in {data_dir}: {', '.join(missing)}")
    return slugs


def pack_city(data_dir: Path, slug: str, out: Path) -> Path:
    """Write ``<slug>.tar.gz`` with a top-level ``<slug>/`` folder, byte for byte reproducible."""
    archive = out / f"{slug}.tar.gz"
    with archive.open("wb") as raw, gzip.GzipFile(fileobj=raw, mode="wb", mtime=0, compresslevel=9) as gz:
        with tarfile.open(fileobj=gz, mode="w", format=tarfile.PAX_FORMAT) as tar:
            for path in sorted((data_dir / slug).rglob("*")):
                info = tar.gettarinfo(str(path), arcname=path.relative_to(data_dir).as_posix())
                info.mtime, info.uid, info.gid, info.uname, info.gname = 0, 0, 0, "", ""
                info.mode = 0o755 if path.is_dir() else 0o644
                if path.is_file():
                    with path.open("rb") as f:
                        tar.addfile(info, f)
                else:
                    tar.addfile(info)
    return archive


def describe_city(data_dir: Path, slug: str, archive: Path) -> dict:
    manifest = json.loads((data_dir / slug / "manifest.json").read_text())
    files = {p.name: p.stat().st_size for p in sorted((data_dir / slug).iterdir()) if p.is_file()}
    record = {
        "slug": slug,
        "name": manifest.get("name"),
        "place": manifest.get("place"),
        "built": manifest.get("built"),
        "crs": manifest.get("crs"),
        "cellSize": manifest.get("cellSize"),
        "grid": [manifest.get("nx"), manifest.get("ny")],
        "fields": manifest.get("fields", []),
        "files": files,
        "bytes": sum(files.values()),
        "archive": {"name": archive.name, "bytes": archive.stat().st_size, "sha256": sha256_of(archive)},
        "sources": manifest.get("sources", []),
    }
    # Vintages: the pipeline records what it can in the manifest; carry it over as is.
    hazards = manifest.get("hazards", {})
    notes = {k: hazards[k] for k in ("fireNote", "noiseNote") if k in hazards}
    if notes:
        record["vintageNotes"] = notes
    return record


def pack(data_dir: Path, out: Path, tag: str) -> list[dict]:
    out.mkdir(parents=True, exist_ok=True)
    for old in out.glob("*.tar.gz"):
        old.unlink()
    slugs = city_slugs(data_dir)
    cities = [describe_city(data_dir, s, pack_city(data_dir, s, out)) for s in slugs]
    shutil.copyfile(data_dir / "cities.json", out / "cities.json")
    data = {
        "tag": tag,
        "generated": dt.date.today().isoformat(),
        "note": "Source vintages are listed per city in 'sources' and 'vintageNotes'; 'built' is the "
        "date the bundle was built, which is also when the OpenStreetMap data was fetched.",
        "cities": cities,
    }
    (out / "data.json").write_text(json.dumps(data, indent=1, ensure_ascii=False) + "\n")
    names = sorted([f"{s}.tar.gz" for s in slugs] + ["cities.json", "data.json"])
    (out / "SHA256SUMS").write_text("".join(f"{sha256_of(out / n)}  {n}\n" for n in names))
    return cities


def release_command(tag: str, out: Path, repo: str | None, title: str | None) -> list[str]:
    assets = sorted(p for p in out.iterdir() if p.is_file())
    cmd = ["gh", "release", "create", tag, *map(str, assets)]
    cmd += ["--title", title or f"City data {tag.removeprefix('data-')}"]
    cmd += ["--notes", "City data bundles for CivicMorph. Verify with `sha256sum -c SHA256SUMS`. See data.json for contents."]
    if repo:
        cmd += ["--repo", repo]
    return cmd


def human(n: float) -> str:
    for unit in ("B", "KB", "MB", "GB"):
        if n < 1024 or unit == "GB":
            return f"{n:.0f} {unit}" if unit == "B" else f"{n:.1f} {unit}"
        n /= 1024
    return str(n)


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--data-dir", type=Path, default=DEFAULT_DATA, help="bundles folder (default web/public/data)")
    ap.add_argument("--out", type=Path, default=DEFAULT_OUT, help="where to write the assets (default release-data/)")
    ap.add_argument("--date", default=None, help="release date YYYY-MM-DD (default today)")
    ap.add_argument("--repo", default=None, help="OWNER/NAME to pass to gh (default: gh's own choice)")
    ap.add_argument("--title", default=None)
    ap.add_argument("--publish", action="store_true", help="run gh release create (default: print it)")
    args = ap.parse_args(argv)

    date = args.date or dt.date.today().isoformat()
    try:
        dt.date.fromisoformat(date)
    except ValueError:
        ap.error(f"--date must be YYYY-MM-DD, got {date!r}")
    tag = f"data-{date}"

    cities = pack(args.data_dir, args.out, tag)
    print(f"Packed {len(cities)} cities into {args.out} for release {tag}:")
    total = 0
    for c in cities:
        total += c["archive"]["bytes"]
        print(f"  {c['slug']:<14} {human(c['bytes']):>9} raw  {human(c['archive']['bytes']):>9} tar.gz")
    print(f"  {'total':<14} {'':>9}      {human(total):>9} tar.gz")

    cmd = release_command(tag, args.out, args.repo, args.title)
    if not args.publish:
        print("\nDry run. To publish, rerun with --publish, or run:\n")
        print(" ".join(shlex.quote(c) for c in cmd))
        return 0
    print("\nRunning:", " ".join(shlex.quote(c) for c in cmd[:5]), "...")
    return subprocess.call(cmd)


if __name__ == "__main__":
    sys.exit(main())
