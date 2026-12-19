"""Tests for the data release packer (run from the repo root: PYTHONPATH=pipeline pytest pipeline)."""

import hashlib
import json
import tarfile

from civicmorph_pipeline import release


def make_bundle(root, slug, fields=("elev", "slope")):
    d = root / slug
    d.mkdir(parents=True)
    (d / "cells.bin").write_bytes(b"\x01\x02\x03" * 10)
    (d / "layers.json").write_text("{}")
    manifest = {
        "name": slug.title(), "place": f"{slug}, USA", "slug": slug, "crs": "EPSG:32613",
        "cellSize": 100.0, "nx": 2, "ny": 3, "fields": list(fields), "built": "2026-12-19",
        "sources": ["OpenStreetMap contributors (ODbL) via OSMnx"],
        "hazards": {"fireNote": "relative", "noiseNote": "2020"},
    }
    (d / "manifest.json").write_text(json.dumps(manifest))


def make_data(tmp_path):
    data = tmp_path / "data"
    make_bundle(data, "alpha")
    make_bundle(data, "beta", fields=("elev",))
    (data / "cities.json").write_text(json.dumps({"default": "alpha", "cities": [{"slug": "alpha"}, {"slug": "beta"}]}))
    return data


def test_pack_writes_assets_and_checksums(tmp_path):
    data, out = make_data(tmp_path), tmp_path / "out"
    cities = release.pack(data, out, "data-2026-12-19")
    assert sorted(p.name for p in out.iterdir()) == [
        "SHA256SUMS", "alpha.tar.gz", "beta.tar.gz", "cities.json", "data.json",
    ]
    # SHA256SUMS matches the files in the sha256sum format.
    for line in (out / "SHA256SUMS").read_text().splitlines():
        digest, name = line.split("  ")
        assert hashlib.sha256((out / name).read_bytes()).hexdigest() == digest
    # The archive has a top-level slug folder.
    with tarfile.open(out / "alpha.tar.gz") as tar:
        names = tar.getnames()
    assert "alpha/manifest.json" in names and "alpha/cells.bin" in names
    # data.json describes each city.
    meta = json.loads((out / "data.json").read_text())
    assert meta["tag"] == "data-2026-12-19"
    alpha = meta["cities"][0]
    assert alpha["slug"] == "alpha" and alpha["built"] == "2026-12-19"
    assert alpha["fields"] == ["elev", "slope"] and meta["cities"][1]["fields"] == ["elev"]
    assert alpha["files"]["cells.bin"] == 30
    assert alpha["archive"]["sha256"] == cities[0]["archive"]["sha256"]
    assert alpha["sources"] and alpha["vintageNotes"]["noiseNote"] == "2020"


def test_archives_are_reproducible(tmp_path):
    data = make_data(tmp_path)
    release.pack(data, tmp_path / "a", "t")
    release.pack(data, tmp_path / "b", "t")
    assert (tmp_path / "a" / "alpha.tar.gz").read_bytes() == (tmp_path / "b" / "alpha.tar.gz").read_bytes()


def test_default_is_a_dry_run(tmp_path, capsys, monkeypatch):
    calls = []
    monkeypatch.setattr(release.subprocess, "call", lambda cmd: calls.append(cmd) or 0)
    out = tmp_path / "out"
    rc = release.main(["--data-dir", str(make_data(tmp_path)), "--out", str(out), "--date", "2026-12-19"])
    assert rc == 0 and calls == []
    text = capsys.readouterr().out
    assert "gh release create data-2026-12-19" in text and "Dry run" in text
    rc = release.main(["--data-dir", str(tmp_path / "data"), "--out", str(out), "--date", "2026-12-19", "--publish"])
    assert calls and calls[0][:4] == ["gh", "release", "create", "data-2026-12-19"]
