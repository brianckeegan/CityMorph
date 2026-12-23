#!/usr/bin/env python3
"""Build the slide decks to PDF: Markdown -> pandoc -> Typst.

    python docs/slides/build.py                 # all decks into docs/_build/slides/
    python docs/slides/build.py general         # one deck
    python docs/slides/build.py --out DIR       # somewhere else

Each deck gives <name>.pdf (tagged, PDF/UA-1) and <name>-notes.pdf (the speaker notes, with sources).
The build stops on: an unknown number placeholder, a missing image or one without alt text, a slide
that overflows, a page count that differs from the slide count, or any Typst warning (a missing font).
"""

from __future__ import annotations

import argparse
import json
import re
import shutil
import subprocess
import sys
from dataclasses import dataclass, field
from pathlib import Path

import pypdf
import typst
from diagrams import DiagramError, flow_block, graph_block, tree_block

SLIDES = Path(__file__).resolve().parent
DOCS = SLIDES.parent
DECKS = ["policymakers", "planners-researchers", "general"]
PANDOC_MIN = (3, 1, 3)
ACRES_PER_HA = 2.471053814671653
KM_PER_MILE = 1.609344


class DeckError(Exception):
    pass


# --- numbers ------------------------------------------------------------------------------------

NUMBERS: dict[str, list] = json.loads((SLIDES / "numbers.json").read_text())["values"]


def lookup(key: str) -> tuple[float | str, str]:
    if key not in NUMBERS:
        raise DeckError(f"unknown number {{{{{key}}}}}: not in numbers.json")
    return NUMBERS[key][0], NUMBERS[key][1]


def show(value: float | str, fmt: str) -> str:
    if fmt == "text":
        return str(value)
    v = float(value)
    if fmt == "int":
        return f"{round(v):,}"
    if fmt == "about":  # rounded, for counts that are soft to begin with
        step = 100 if abs(v) >= 1000 else 10
        return f"{round(v / step) * step:,}"
    if fmt == "pct":
        return f"{round(v * 100)}%"
    if fmt == "acres":
        return f"{round(v * ACRES_PER_HA / 10) * 10:,}"
    if fmt == "miles":
        return f"{v / KM_PER_MILE:.0f}"
    if fmt == "dec1":
        return f"{v:.1f}"
    if fmt == "dec2":
        return f"{v:.2f}"
    raise DeckError(f"unknown number format {fmt!r}")


def fill(text: str) -> str:
    """{{key}} is a number; {{a - b}} is a difference, formatted like `a`."""

    def one(m: re.Match) -> str:
        parts = m.group(1).split(" - ")
        value, fmt = lookup(parts[0].strip())
        for other in parts[1:]:
            value = float(value) - float(lookup(other.strip())[0])
        return show(value, fmt)

    return re.sub(r"\{\{([^{}]+)\}\}", one, text)


# --- Markdown -----------------------------------------------------------------------------------


def typst_string(s: str) -> str:
    return '"' + s.replace("\\", "\\\\").replace('"', '\\"') + '"'


def chart_block(kind: str, attrs: str, body: str) -> str:
    """```chart and ```stats fences: each line is `label | key` (a chart may add `| today` to gray a bar)."""
    opts = dict(re.findall(r'([\w-]+)="([^"]*)"', attrs))
    if kind in ("graph", "tree", "flow"):
        if "title" not in opts:
            raise DeckError(f"a {kind} needs title=\"...\" (it starts the alt text)")
        try:
            return flow_block(opts, body) if kind == "flow" else (graph_block if kind == "graph" else tree_block)(opts)
        except DiagramError as e:
            raise DeckError(str(e)) from e
    rows = [[c.strip() for c in line.split("|")] for line in body.strip().splitlines()]
    if kind == "stats":
        items = ", ".join(
            f"({typst_string(show(*lookup(key)) + opts.get('suffix', ''))}, {typst_string(fill(caption))})"
            for key, caption, *_ in rows
        )
        return f"#stats(({items},))"
    out, spoken = [], []
    for label, key, *flags in rows:
        value, fmt = lookup(key)
        label = fill(label)
        text = show(value, fmt) + opts.get("suffix", "")
        shown = float(value)
        muted = "true" if "today" in flags else "false"
        out.append(f"({typst_string(label)}, {shown}, {typst_string(text)}, {muted})")
        spoken.append(f"{label}: {text}")
    if "title" not in opts:
        raise DeckError("a chart needs title=\"...\" (its alt text)")
    alt = f"Bar chart. {fill(opts['title'])}. " + "; ".join(spoken)
    top = f", max-value: {opts['max']}" if "max" in opts else ""
    return f"#bars({typst_string(alt)}, ({', '.join(out)},){top})"


def include(text: str) -> str:
    """A line `{{include shared/x.md}}` is replaced by that file."""

    def one(m: re.Match) -> str:
        path = SLIDES / m.group(1)
        if not path.is_file():
            raise DeckError(f"missing include {m.group(1)}")
        return path.read_text().rstrip() + "\n"

    return re.sub(r"(?m)^\{\{include ([\w./-]+)\}\}$", one, text)


@dataclass
class Slide:
    title: str
    classes: list[str]
    body: str
    source: str = ""
    notes: list[str] = field(default_factory=list)


def parse(path: Path) -> tuple[dict[str, str], list[Slide]]:
    text = path.read_text()
    m = re.match(r"---\n(.*?)\n---\n", text, re.DOTALL)
    if not m:
        raise DeckError(f"{path.name}: no front matter")
    meta = {}
    for line in m.group(1).splitlines():
        k, _, v = line.partition(":")
        meta[k.strip()] = v.strip().strip('"')
    body = include(text[m.end():])
    slides: list[Slide] = []
    for chunk in re.split(r"(?m)^(?=## )", body):
        if not chunk.strip():
            continue
        head, _, rest = chunk.partition("\n")
        h = re.match(r"## (.*?)\s*(?:\{([^}]*)\})?\s*$", head)
        if not h:
            raise DeckError(f"{path.name}: text before the first slide title")
        classes = re.findall(r"\.([\w-]+)", h.group(2) or "")
        notes: list[str] = []

        def take(n: re.Match, notes: list[str] = notes) -> str:
            notes.append(fill(n.group(1).strip()))
            return ""

        rest = re.sub(r"(?ms)^::: notes\n(.*?)^:::\s*$", take, rest)
        source = re.search(r"(?ms)^::: source\n(.*?)^:::\s*$", rest)
        if source:
            rest = rest[:source.start()] + rest[source.end():]
        rest = re.sub(
            r"(?ms)^```(chart|stats|graph|tree|flow)([^\n]*)\n(.*?)^```\s*$",
            lambda c: "```{=typst}\n" + chart_block(c.group(1), c.group(2), c.group(3)) + "\n```",
            rest,
        )
        slides.append(Slide(fill(h.group(1)), classes, fill(rest), fill(source.group(1)) if source else "", notes))
    return meta, slides


def pandoc(markdown: str) -> str:
    cmd = ["pandoc", "-f", "markdown-implicit_figures-auto_identifiers", "-t", "typst",
           "--wrap=preserve", f"--lua-filter={SLIDES / 'filter.lua'}", "--fail-if-warnings"]
    r = subprocess.run(cmd, input=markdown, capture_output=True, text=True, check=False)
    if r.returncode:
        raise DeckError(f"pandoc: {r.stderr.strip()}")
    return r.stdout


def check_pandoc() -> None:
    if not shutil.which("pandoc"):
        raise DeckError("pandoc is not installed (see docs/slides/README.md)")
    version = subprocess.run(["pandoc", "--version"], capture_output=True, text=True, check=False).stdout.split()[1]
    if tuple(int(x) for x in version.split(".")[:3]) < PANDOC_MIN:
        raise DeckError(f"pandoc {version} is too old; 3.1.3 is the pinned version")


# --- Typst and PDF ------------------------------------------------------------------------------


def inline(s: str) -> str:
    """A title as Typst content."""
    return pandoc(s).strip()


def compile_pdf(source: str, typ: Path, pdf: Path) -> None:
    typ.write_text(source)
    try:
        _, warnings = typst.compile_with_warnings(
            str(typ), output=str(pdf), root=str(DOCS), pdf_standards="ua-1")
    except typst.TypstError as e:
        raise DeckError(f"typst: {e}") from e
    if warnings:
        raise DeckError("typst warned: " + "; ".join(str(w.message) for w in warnings))


def build(name: str, out: Path) -> None:
    meta, slides = parse(SLIDES / f"{name}.md")
    header = '#import "theme.typ": *\n'
    title = fill(meta["title"])
    deck = f"#show: deck.with(title: {typst_string(title)}, footer-text: {typst_string(fill(meta['footer']))})\n"
    front = ", ".join(f"[{inline(fill(meta[k]))}]" for k in ("title", "subtitle", "note"))
    doc = [header, deck, f"#title-slide({front})\n"]
    notes = [
        header,
        f"#set document(title: {typst_string('Speaker notes: ' + title)}, date: none)\n",
        '#set page(paper: "us-letter", margin: 2cm, numbering: "1")\n',
        '#set text(font: "Inter", size: 11pt, lang: "en", region: "US")\n',
        f"#heading(level: 1)[{inline('Speaker notes: ' + title)}]\n",
    ]
    for number, s in enumerate(slides, start=2):
        if "divider" in s.classes:
            doc.append(f"#divider({number}, [{inline(s.title)}])[\n{pandoc(s.body)}]\n")
        else:
            # The largest body size (pt): a table, a chart or text beside a picture needs the width.
            wide = "::: columns" in s.body or "\n|" in s.body or any(f"#{k}(" in s.body for k in ("bars", "graph", "tree"))
            foot = f"[{pandoc(s.source)}]" if s.source else "none"
            doc.append(f"#slide({number}, [{inline(s.title)}], {24 if wide else 28}, [\n{pandoc(s.body)}], {foot})\n")
        if s.notes:
            notes.append(f"#heading(level: 2)[{number}. {inline(s.title)}]\n" + pandoc("\n\n".join(s.notes)))
    # The .typ files live beside theme.typ's copy inside docs/, the Typst root.
    work = DOCS / "_build" / "slides-work"
    work.mkdir(parents=True, exist_ok=True)
    shutil.copy(SLIDES / "theme.typ", work / "theme.typ")
    pdf = out / f"{name}.pdf"
    compile_pdf("".join(doc), work / f"{name}.typ", pdf)
    compile_pdf("".join(notes), work / f"{name}-notes.typ", out / f"{name}-notes.pdf")
    pages = len(pypdf.PdfReader(pdf).pages)
    if pages != len(slides) + 1:
        pdf.unlink()
        raise DeckError(f"{pages} pages for {len(slides) + 1} slides: something overflows")
    print(f"{name}: {pages} slides -> {pdf}")


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("decks", nargs="*", help=f"deck names (default: {', '.join(DECKS)})")
    ap.add_argument("--out", type=Path, default=DOCS / "_build" / "slides")
    args = ap.parse_args()
    args.out.mkdir(parents=True, exist_ok=True)
    try:
        check_pandoc()
        for name in args.decks or DECKS:
            try:
                build(name, args.out.resolve())
            except DeckError as e:
                raise DeckError(f"{name}: {e}") from e
    except DeckError as e:
        print(f"error: {e}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
