#!/usr/bin/env python3
"""Keep the app and pipeline versions in step.

    python3 scripts/bump-version.py 0.3.0     # set both, plus web/package-lock.json
    python3 scripts/bump-version.py --check   # exit 1 if the files disagree
    python3 scripts/bump-version.py --show    # print the current version

Only the standard library is used, so it runs anywhere Python does.
"""

import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
PACKAGE = ROOT / "web" / "package.json"
LOCK = ROOT / "web" / "package-lock.json"
PYPROJECT = ROOT / "pipeline" / "pyproject.toml"
SEMVER = re.compile(r"^\d+\.\d+\.\d+$")
PY_VERSION = re.compile(r'^(version\s*=\s*)"[^"]*"', re.MULTILINE)


def current() -> dict[str, str]:
    py = PY_VERSION.search(PYPROJECT.read_text())
    return {
        "web/package.json": json.loads(PACKAGE.read_text())["version"],
        "pipeline/pyproject.toml": py.group(0).split('"')[1] if py else "?",
    }


def set_json_version(path: Path, version: str, also_root_package: bool = False) -> None:
    text = path.read_text()
    data = json.loads(text)
    data["version"] = version
    if also_root_package and "" in data.get("packages", {}):
        data["packages"][""]["version"] = version
    # Match the indentation the file already uses (two spaces).
    path.write_text(json.dumps(data, indent=2, ensure_ascii=False) + "\n")


def main(argv: list[str]) -> int:
    if len(argv) != 1:
        print(__doc__)
        return 2
    arg = argv[0]
    if arg == "--show":
        print(current()["web/package.json"])
        return 0
    if arg == "--check":
        found = current()
        if len(set(found.values())) != 1:
            print(f"Versions disagree: {found}", file=sys.stderr)
            return 1
        print(f"Versions agree: {next(iter(found.values()))}")
        return 0
    version = arg.removeprefix("v")
    if not SEMVER.match(version):
        print(f"Not a semantic version (X.Y.Z): {arg}", file=sys.stderr)
        return 2
    set_json_version(PACKAGE, version)
    if LOCK.exists():
        set_json_version(LOCK, version, also_root_package=True)
    PYPROJECT.write_text(PY_VERSION.sub(lambda m: f'{m.group(1)}"{version}"', PYPROJECT.read_text(), count=1))
    print(f"Set version {version} in web/package.json, web/package-lock.json and pipeline/pyproject.toml.")
    print("Next: move the Unreleased notes in CHANGELOG.md under a new heading, commit, and tag.")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
