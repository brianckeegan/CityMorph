"""Sphinx configuration for the City Morph documentation.

Build from the repository root:

    pip install -r docs/requirements.txt
    sphinx-build -W --keep-going -b html docs docs/_build/html

Warnings are errors (-W), and that includes unresolved internal links and anchors.
"""

import tomllib
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent

# The app and the pipeline share one version number (pipeline/pyproject.toml).
release = tomllib.loads((ROOT / "pipeline" / "pyproject.toml").read_text())["project"]["version"]
version = ".".join(release.split(".")[:2])

project = "City Morph"
author = "Brian C. Keegan"
copyright = "2026, Brian C. Keegan and City Morph contributors"

extensions = [
    "myst_parser",
    "sphinx_copybutton",
    "sphinx_design",
    "sphinxcontrib.mermaid",
]

source_suffix = {".md": "markdown"}
root_doc = "index"

# Not pages: the validation scripts (docs/validation/*.py, *.json), the screenshot script, the slide sources
# (built to PDF by docs/slides/build.py), build output.
exclude_patterns = ["_build", "validation", "shots", "slides", "reference/model/parts", "requirements.txt", "Thumbs.db", ".DS_Store"]

# --- MyST ----------------------------------------------------------------------------------
myst_enable_extensions = ["colon_fence", "deflist", "dollarmath", "amsmath", "attrs_inline", "tasklist"]
myst_heading_anchors = 3  # so [text](page.md#heading) links are checked
suppress_warnings: list[str] = []
nitpicky = True

# --- Mermaid (rendered in the browser) -------------------------------------------------------
mermaid_params = ["--theme", "neutral"]

# --- HTML (Furo: the Read the Docs look, with a sidebar, search and light/dark) ----------------
html_theme = "furo"
html_title = f"City Morph {release}"
html_static_path = ["_static", "../spec/graph.json"]  # graph.json: the model lookup (docs/reference/model/)
html_css_files = ["custom.css"]
html_theme_options = {
    "source_repository": "https://github.com/brianckeegan/CityMorph/",
    "source_branch": "main",
    "source_directory": "docs/",
    "top_of_page_buttons": ["view", "edit"],
    "footer_icons": [
        {
            "name": "GitHub",
            "url": "https://github.com/brianckeegan/CityMorph",
            "html": "GitHub",
            "class": "",
        },
    ],
}
