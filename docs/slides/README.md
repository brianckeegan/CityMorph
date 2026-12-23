# Slide decks

Three PDF decks about City Morph, written in Markdown here and built by one command. Boulder is the example.

| Source | Audience |
|---|---|
| `policymakers.md` | Elected officials, boards, senior staff |
| `planners-researchers.md` | Urban planners and researchers (with backup slides) |
| `general.md` | Residents, students, community groups |

`shared/` holds the slides decks share: what it is, limits, data and credits, how to try it (all three), and the six-step picture of how
repair works (policymakers and general).

## Build

Needs Python 3.12 or later, [pandoc](https://pandoc.org) 3.1.3 and the Inter font (`apt-get install fonts-inter`).
From the repository root:

```bash
pip install -r docs/slides/requirements.txt && python docs/slides/build.py
```

PDFs land in `docs/_build/slides/` (`--out DIR` changes that), each with a `-notes.pdf` of speaker notes. They are not
committed. CI builds them on every pull request, and the Pages deploy serves them beside the documentation.

The build stops on an unknown number, a missing image or missing alt text, a slide that overflows, a page count that
differs from the slide count, or a missing font.

## Why pandoc and Typst

A short trial built a slide with a screenshot, a table and an equation through pandoc to Typst. It gave full control of
the layout, tagged PDF/UA-1 output and an install of two small packages (pandoc and the `typst` wheel), so Beamer (a
LaTeX install) and Marp (not pandoc, needs Chromium) were not needed. One catch: pandoc's Typst math converter does not
know `\bigl` or `\Bigl`; write `\left` and `\right`.

## Writing slides

- The front matter gives `title`, `subtitle`, `footer` and the title slide's `note`.
- Each `## Sentence that states the point` starts a slide. `{.divider}` after a title makes a section slide.
- `::: notes` holds speaker notes. `::: source` is the small source line at the foot of a slide.
- `::::: columns` with `::: {.column width="40%"}` inside lays out side by side.
- `::: {.equation alt="..."}` wraps display math; the alt text is required.
- A `chart` fence draws bars; each line is `label | number key` (add `| today` to gray a bar) and `title="..."` is its
  alt text. A `stats` fence shows large figures: `number key | caption`.
- `graph`, `tree` and `flow` fences draw diagrams (`diagrams.py`). `graph` draws the dependency graph from `docs/reference/model/index.md`;
  `tree` draws a decision tree of `spec/decisions.json` by its `id`. Neither is typed here, so a slide cannot drift from the specification. `flow`
  draws numbered cards, one line each: `Title | what happens`. All three take `title="..."` as alt text.
- `{{include shared/limits.md}}` on its own line pulls in a shared slide.
- Images come from `../_static/shots/`. The `slides-*` shots are defined in `docs/shots/shots.cjs`.

## Numbers

Never type a figure into a slide. Write `{{key}}` (or `{{a - b}}`) and take the key from `numbers.json`, which
`docs/shots/slides-numbers.cjs` writes by driving the app. After a change to the model or the data:

```bash
cd web && npm ci
NUMBERS_PORT=5197 node ../docs/shots/slides-numbers.cjs
npm run docs:shots -- slides-before slides-after slides-repair slides-clean slides-growth
```

Both scripts need Playwright with Chromium. Then reread every sentence: a title can stop being true when a number moves.
