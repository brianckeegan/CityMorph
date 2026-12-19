#!/usr/bin/env python3
"""Print the CHANGELOG.md section for a version (e.g. 0.3.0 or v0.3.0); exit 1 if it is missing or empty."""

import re
import sys
from pathlib import Path


def section(text: str, version: str) -> str:
    version = version.removeprefix("v")
    lines = text.splitlines()
    out, inside = [], False
    for line in lines:
        m = re.match(r"^## \[?([^\]\s]+)\]?", line)
        if m:
            if inside:
                break
            inside = m.group(1) == version
            continue
        if inside:
            out.append(line)
    return "\n".join(out).strip()


if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    body = section((Path(__file__).resolve().parent.parent / "CHANGELOG.md").read_text(), sys.argv[1])
    if not body:
        sys.exit(1)
    print(body)
